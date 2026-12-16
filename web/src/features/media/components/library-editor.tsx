import { Icon } from '../../../ui/icon.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Library, LibraryConfiguration, MediaApi } from '../api/media-api.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

type Configuration = LibraryConfiguration;
const kinds = {
  video: 'common.channel.video',
  music: 'common.channel.music',
  audiobook: 'common.channel.audiobook',
} as const;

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
  const { t } = useI18n();
  const [configuration, setConfiguration] = useState<Configuration | null>(null);
  const [name, setName] = useState(library.name);
  const [root, setRoot] = useState('');
  const [confirmRoot, setConfirmRoot] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<{
    cause: unknown;
    fallback:
      | 'mediaAdmin.libraryEditor.loadFailed'
      | 'mediaAdmin.libraryEditor.saveFailed'
      | 'mediaAdmin.libraryEditor.deleteFailed';
  } | null>(null);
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
    setError(null);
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
        if (!controller.signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.libraryEditor.loadFailed' });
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
    setError(null);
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
      if (!controller.signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.libraryEditor.saveFailed' });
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
    setError(null);
    try {
      await api.request<void>(`libraries/${library.id}`, 'DELETE', undefined, controller.signal);
      if (controller.signal.aborted) return;
      setDeleting(false);
      await onDeleted?.();
    } catch (reason) {
      if (!controller.signal.aborted) {
        setDeleting(false);
        setError({ cause: reason, fallback: 'mediaAdmin.libraryEditor.deleteFailed' });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setRemoving(false);
    }
  };
  const errorText = !error ? '' : error.cause instanceof Error ? formatApiError(error.cause) : t(error.fallback);

  return (
    <section className="media-library-workspace">
      <header className="media-settings-heading">
        <button
          className="media-back-button"
          data-media-back
          aria-label={t('mediaAdmin.pages.backToLibraries')}
          title={t('mediaAdmin.pages.backToLibraries')}
          disabled={busy}
          onClick={close}
        >
          <Icon name="chevron-left" size={20} />
        </button>
        <h1>{t('mediaAdmin.pages.editLibrary')}</h1>
      </header>
      {leaving && (
        <ConfirmSheet
          danger
          title={t('mediaAdmin.libraryEditor.discardTitle')}
          text={t('mediaAdmin.libraryEditor.discardText')}
          confirmText={t('mediaAdmin.create.discard')}
          cancelText={t('mediaAdmin.metadataPage.keepEditing')}
          onCancel={() => setLeaving(false)}
          onConfirm={() => {
            setLeaving(false);
            onCancel();
          }}
        />
      )}
      {confirmRoot && configuration && (
        <ConfirmSheet
          title={t('mediaAdmin.libraryEditor.changeRootTitle')}
          text={t('mediaAdmin.libraryEditor.changeRootText', { root: root.trim() })}
          confirmText={t('mediaAdmin.libraryEditor.changeRootConfirm')}
          cancelText={t('mediaAdmin.metadataPage.keepEditing')}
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
          title={t('mediaAdmin.libraryEditor.deleteTitle', { name: library.name })}
          text={t('mediaAdmin.libraryEditor.deleteText')}
          confirmText={removing ? t('mediaAdmin.libraryEditor.deleting') : t('mediaAdmin.libraryEditor.deleteConfirm')}
          cancelText={t('common.action.cancel')}
          onCancel={() => {
            if (!removing) setDeleting(false);
          }}
          onConfirm={() => void remove()}
        />
      )}
      <form
        className="media-form media-library-editor"
        aria-label={t('mediaAdmin.libraryEditor.formLabel')}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {errorText && (
          <div role="alert" className="media-error">
            {errorText}
            {!configuration && (
              <button type="button" onClick={() => setAttempt((value) => value + 1)}>
                {t('mediaAdmin.libraryEditor.retryLoad')}
              </button>
            )}
          </div>
        )}
        {!configuration && !errorText && <FloatingNotice message={t('mediaAdmin.libraryEditor.loading')} busy />}
        <label>
          {t('mediaAdmin.libraryEditor.name')}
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
                <span>{t('mediaAdmin.create.kind')}</span>
                <p className="media-readonly-field">{t(kinds[configuration.kind])}</p>
              </div>
              <div>
                <span>{t('mediaAdmin.create.storage')}</span>
                <p className="media-readonly-field">
                  {configuration.storage === 'openlist' ? 'OpenList' : t('mediaAdmin.create.serverFolder')}
                </p>
              </div>
            </div>
            {configuration.storage === 'openlist' && (
              <div className="media-library-field">
                <span>{t('mediaAdmin.create.openlistUrl')}</span>
                <p className="media-readonly-field media-library-path">{configuration.openlist?.baseUrl}</p>
              </div>
            )}
            <label className="media-library-field">
              <span>
                {configuration.storage === 'openlist'
                  ? t('mediaAdmin.create.remoteFolder')
                  : t('mediaAdmin.create.serverFolder')}
              </span>
              <input
                name="root"
                required
                maxLength={4000}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                value={root}
                disabled={busy}
                placeholder={
                  configuration.storage === 'openlist' ? t('mediaAdmin.create.remotePlaceholder') : '/media/videos'
                }
                onInput={(event) => setRoot(event.currentTarget.value)}
              />
            </label>
            {configuration.storage === 'openlist' && (
              <fieldset disabled={busy} className="media-permission-fields media-openlist-credentials">
                <legend>{t('mediaAdmin.libraryEditor.credentials')}</legend>
                <label>
                  {t('mediaAdmin.create.token')}
                  <input
                    name="token"
                    type="password"
                    autoComplete="new-password"
                    value={token}
                    disabled={clearToken}
                    placeholder={
                      configuration.openlist?.hasToken
                        ? t('mediaAdmin.libraryEditor.tokenConfigured')
                        : t('mediaAdmin.libraryEditor.credentialOptional')
                    }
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
                    {t('mediaAdmin.libraryEditor.clearToken')}
                  </label>
                )}
                <label>
                  {t('mediaAdmin.create.password')}
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    disabled={clearPassword}
                    placeholder={
                      configuration.openlist?.hasPassword
                        ? t('mediaAdmin.libraryEditor.passwordConfigured')
                        : t('mediaAdmin.libraryEditor.credentialOptional')
                    }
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
                    {t('mediaAdmin.libraryEditor.clearPassword')}
                  </label>
                )}
              </fieldset>
            )}
            <p className="media-manager-note">
              {configuration.storage === 'openlist'
                ? t('mediaAdmin.libraryEditor.openlistNote')
                : t('mediaAdmin.libraryEditor.localNote')}
            </p>
            <div className="media-library-field">
              <span>{t('mediaAdmin.create.access')}</span>
              <p className="media-readonly-field">
                {configuration.access === 'all'
                  ? t('mediaAdmin.create.accessAll')
                  : t('mediaAdmin.libraryEditor.accessRestricted')}
              </p>
              <small>{t('mediaAdmin.libraryEditor.accessHint')}</small>
            </div>
          </>
        )}
        <div className="media-toolbar media-form-footer">
          <button type="button" disabled={busy} onClick={close}>
            {t('common.action.cancel')}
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
            {saving ? t('mediaAdmin.libraryEditor.saving') : t('mediaAdmin.libraryEditor.save')}
          </button>
        </div>
      </form>
      {configuration && onDeleted && (
        <section className="media-library-danger" aria-labelledby="media-library-danger-title">
          <div>
            <h2 id="media-library-danger-title">{t('mediaAdmin.libraryEditor.deleteConfirm')}</h2>
            <p>{t('mediaAdmin.libraryEditor.dangerNote')}</p>
          </div>
          <button type="button" className="media-danger-button" disabled={busy} onClick={() => setDeleting(true)}>
            <Icon name="trash" size={16} />
            {t('mediaAdmin.libraryEditor.deleteConfirm')}
          </button>
        </section>
      )}
    </section>
  );
}
