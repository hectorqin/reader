import { Icon } from '../../../ui/icon.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Library, LibraryConfiguration, MediaApi } from '../api/media-api.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';

type Configuration = LibraryConfiguration;
const kinds = { video: '影视', music: '音乐', audiobook: '有声书' };

export function MediaLibraryEditor({
  api,
  library,
  onSaved,
  onCancel,
  onDeleted,
}: {
  api: MediaApi;
  library: Library;
  /** `rootChanged`: the server started a rescan of the new directory. */
  onSaved: (library: Library, rootChanged: boolean) => void;
  onCancel: () => void;
  /** Called after the server removed the library; the caller re-fetches and leaves. */
  onDeleted?: () => Promise<void> | void;
}) {
  const [configuration, setConfiguration] = useState<Configuration | null>(null);
  const [name, setName] = useState(library.name);
  const [root, setRoot] = useState('');
  const [confirmRoot, setConfirmRoot] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [token, setToken] = useState(''),
    [password, setPassword] = useState('');
  const [clearToken, setClearToken] = useState(false),
    [clearPassword, setClearPassword] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const rootChanged = Boolean(configuration && root.trim() && root.trim() !== configuration.root);
  const busy = saving || removing;
  const close = () => {
    if (busy) return;
    if (
      configuration &&
      (name !== configuration.name || rootChanged || token || password || clearToken || clearPassword)
    ) {
      setLeaving(true);
      return;
    }
    onCancel();
  };
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setConfiguration(null);
    setError('');
    setToken('');
    setPassword('');
    setClearToken(false);
    setClearPassword(false);
    void api
      .request<Configuration>(`libraries/${library.id}/configuration`, 'GET', undefined, controller.signal)
      .then((config) => {
        if (!controller.signal.aborted) {
          setConfiguration(config);
          setName(config.name);
          setRoot(config.root);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '媒体库配置读取失败');
      });
    return () => {
      controller.abort();
      pending.current?.abort();
    };
    // The runtime owns one MediaApi instance for the lifetime of the app. Keeping
    // it out of this dependency list also prevents a parent render that creates a
    // thin adapter object from resetting an in-progress edit.
  }, [library.id, attempt]);

  const submit = () => {
    if (!configuration || busy || !name.trim() || !root.trim()) return;
    if (rootChanged) setConfirmRoot(true);
    else void save();
  };
  const save = async () => {
    if (!configuration || pending.current || !name.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setError('');
    try {
      const credentials = {
        ...(clearToken ? { token: '' } : token.trim() ? { token: token.trim() } : {}),
        ...(clearPassword ? { password: '' } : password ? { password } : {}),
      };
      const updated = await api.request<Library>(
        `libraries/${library.id}`,
        'PATCH',
        {
          name: name.trim(),
          ...(rootChanged ? { root: root.trim() } : {}),
          ...(configuration.storage === 'openlist' && Object.keys(credentials).length ? { openlist: credentials } : {}),
        },
        controller.signal,
      );
      if (!controller.signal.aborted) onSaved(updated, rootChanged);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '保存失败，请重试');
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  };

  const remove = async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setRemoving(true);
    setError('');
    try {
      await api.request<void>(`libraries/${library.id}`, 'DELETE', undefined, controller.signal);
      if (controller.signal.aborted) return;
      setDeleting(false);
      await onDeleted?.();
    } catch (reason) {
      if (!controller.signal.aborted) {
        setDeleting(false);
        setError(reason instanceof Error ? reason.message : '删除失败，请重试');
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setRemoving(false);
    }
  };

  return (
    <section className="media-library-workspace">
      <header className="media-settings-heading">
        <button
          className="media-back-button"
          data-media-back
          aria-label="返回媒体库管理"
          title="返回媒体库管理"
          disabled={busy}
          onClick={close}
        >
          <Icon name="chevron-left" size={20} />
        </button>
        <h1>编辑媒体库</h1>
      </header>
      {leaving && (
        <ConfirmSheet
          danger
          title="放弃媒体库修改？"
          text="媒体库修改尚未保存，离开后将丢弃本次修改。"
          confirmText="放弃修改"
          cancelText="继续编辑"
          onCancel={() => setLeaving(false)}
          onConfirm={() => {
            setLeaving(false);
            onCancel();
          }}
        />
      )}
      {confirmRoot && configuration && (
        <ConfirmSheet
          title="更换媒体库目录？"
          text={`保存后将重新扫描“${root.trim()}”。新目录中相对路径相同的文件保留原有作品、整理和播放进度；旧目录独有的文件会标记为缺失，可之后在目录中清理。磁盘上的文件不会被移动或删除。`}
          confirmText="保存并重新扫描"
          cancelText="继续编辑"
          onCancel={() => setConfirmRoot(false)}
          onConfirm={() => {
            setConfirmRoot(false);
            void save();
          }}
        />
      )}
      {deleting && (
        <ConfirmSheet
          danger
          busy={removing}
          title={`删除媒体库“${library.name}”？`}
          text="将从影音中移除此库的作品、整理结果、扫描记录、访问权限，以及所有用户在此库的播放进度、队列和收藏。不会删除磁盘或 OpenList 上的任何文件，之后可用同一目录重新建库。"
          confirmText={removing ? '正在删除…' : '删除媒体库'}
          cancelText="取消"
          onCancel={() => {
            if (!removing) setDeleting(false);
          }}
          onConfirm={() => void remove()}
        />
      )}
      <form
        className="media-form media-library-editor"
        aria-label="媒体库配置"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {error && (
          <div role="alert" className="media-error">
            {error}
            {!configuration && (
              <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                重试读取配置
              </button>
            )}
          </div>
        )}
        {!configuration && !error && <FloatingNotice message="正在读取媒体库配置…" busy />}
        <label>
          媒体库名称
          <input
            name="name"
            required
            maxLength={200}
            value={name}
            disabled={!configuration || busy}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </label>
        {configuration && (
          <>
            <div className="media-library-fields">
              <div>
                <span>内容类型</span>
                <p className="media-readonly-field">{kinds[configuration.kind]}</p>
              </div>
              <div>
                <span>接入方式</span>
                <p className="media-readonly-field">
                  {configuration.storage === 'openlist' ? 'OpenList' : '服务器目录'}
                </p>
              </div>
            </div>
            {configuration.storage === 'openlist' && (
              <div className="media-library-field">
                <span>OpenList 服务地址</span>
                <p className="media-readonly-field media-library-path">{configuration.openlist?.baseUrl}</p>
              </div>
            )}
            <label className="media-library-field">
              <span>{configuration.storage === 'openlist' ? '远端目录' : '服务器目录'}</span>
              <input
                name="root"
                required
                maxLength={4000}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                value={root}
                disabled={busy}
                placeholder={configuration.storage === 'openlist' ? '/影视' : '/media/videos'}
                onInput={(event) => setRoot(event.currentTarget.value)}
              />
            </label>
            {configuration.storage === 'openlist' && (
              <fieldset disabled={busy} className="media-permission-fields media-openlist-credentials">
                <legend>访问凭据</legend>
                <label>
                  访问令牌
                  <input
                    name="token"
                    type="password"
                    autoComplete="new-password"
                    value={token}
                    disabled={clearToken}
                    placeholder={configuration.openlist?.hasToken ? '已配置，留空保留原令牌' : '未配置，可选填'}
                    onInput={(event) => setToken(event.currentTarget.value)}
                  />
                </label>
                {configuration.openlist?.hasToken && (
                  <label className="media-credential-clear">
                    <input
                      type="checkbox"
                      checked={clearToken}
                      onChange={(event) => setClearToken(event.currentTarget.checked)}
                    />
                    清除已保存的令牌
                  </label>
                )}
                <label>
                  目录密码
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    disabled={clearPassword}
                    placeholder={configuration.openlist?.hasPassword ? '已配置，留空保留原密码' : '未配置，可选填'}
                    onInput={(event) => setPassword(event.currentTarget.value)}
                  />
                </label>
                {configuration.openlist?.hasPassword && (
                  <label className="media-credential-clear">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(event) => setClearPassword(event.currentTarget.checked)}
                    />
                    清除已保存的目录密码
                  </label>
                )}
              </fieldset>
            )}
            <p className="media-manager-note">
              {configuration.storage === 'openlist'
                ? '可更新远端目录和访问凭据；服务地址和内容类型保持建库时的配置。更换目录后会重新扫描。'
                : '填写服务端可访问的目录，不能位于数据目录内，也不能与其他媒体库目录重叠。更换目录后会重新扫描，扫描只读取文件。'}
            </p>
            <div className="media-library-field">
              <span>访问范围</span>
              <p className="media-readonly-field">
                {configuration.access === 'all' ? '所有用户' : '指定用户（管理员始终可访问）'}
              </p>
              <small>可返回媒体库管理，通过“权限”调整访问范围。</small>
            </div>
          </>
        )}
        <div className="media-toolbar media-form-footer">
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            className="media-primary"
            disabled={!configuration || busy || !name.trim() || !root.trim()}
            type="submit"
            onClick={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {saving ? '正在保存…' : '保存修改'}
          </button>
        </div>
      </form>
      {configuration && onDeleted && (
        <section className="media-library-danger" aria-labelledby="media-library-danger-title">
          <div>
            <h2 id="media-library-danger-title">删除媒体库</h2>
            <p>移除此库及其作品、进度和收藏记录，磁盘上的文件不会被删除。</p>
          </div>
          <button type="button" className="media-danger-button" disabled={busy} onClick={() => setDeleting(true)}>
            <Icon name="trash" size={16} />
            删除媒体库
          </button>
        </section>
      )}
    </section>
  );
}
