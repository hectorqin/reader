import { Select } from './select.tsx';
import { useEffect, useState } from 'react';
import type { ReaderApi } from '../api/client.ts';
import type { ManagedUser, RegistrationSettings } from '../api/types.ts';
import { ConfirmSheet } from './sheet.tsx';
import { FloatingNotice } from './floating-notice.tsx';
import { formatApiError, formatDateTime, t, useI18n } from '../shared/i18n/index.ts';

/**
 * Administration of the server's accounts, split by job: 用户管理 and 注册与邀请
 * are each a page of 我的 › 管理 (服务配置 is BusinessSettings). Each panel loads
 * what it shows, runs one write at a time, re-fetches after it, and only then
 * reports — never a guess at what the server now holds.
 */
function useAdminWork<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [confirmation, setConfirmation] = useState<{ text: string; run: () => Promise<unknown> } | null>(null);
  /** `success` is what to report once it is done; `''` reports nothing, and leaving it out says it was saved. */
  async function work(action: () => Promise<unknown>, success?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
      setData(await load());
      setConfirmation(null);
      setMessage(success ?? t('admin.saved'));
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void work(async () => {}, '');
  }, []);
  const notice = (
    <>
      <FloatingNotice message={error || message} error={!!error} kind="success" />
      {confirmation && (
        <ConfirmSheet
          text={confirmation.text}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            const run = confirmation.run;
            setConfirmation(null);
            void work(run);
          }}
        />
      )}
    </>
  );
  return { data, busy, work, confirm: setConfirmation, notice };
}

export function UserManagement({ api, onSaved }: { api: ReaderApi; onSaved?: () => void }) {
  const { t } = useI18n();
  const { data, busy, work, confirm, notice } = useAdminWork(async () => (await api.adminUsers()).users);
  const users: ManagedUser[] = data ?? [];
  const [form, setForm] = useState(false),
    [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [displayName, setDisplayName] = useState(''),
    [role, setRole] = useState<'admin' | 'member'>('member');
  const [reset, setReset] = useState<ManagedUser | null>(null),
    [query, setQuery] = useState('');
  const self = api.currentSession()?.user.id;
  const [globalMedia, setGlobalMedia] = useState(true),
    [defaultMedia, setDefaultMedia] = useState(true),
    [mediaEnabled, setMediaEnabled] = useState<boolean | undefined>();
  useEffect(() => {
    let active = true;
    if (api.businessSettingsRequest)
      void api
        .businessSettingsRequest<{ groups: Array<{ group: string; values: Record<string, boolean> }> }>()
        .then((result) => {
          const modules = result.groups.find((group) => group.group === 'modules');
          if (active && modules) {
            setGlobalMedia(modules.values.mediaEnabled !== false);
            setDefaultMedia(modules.values.newUserMediaEnabled !== false);
          }
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [api]);
  return (
    <div className="user-management">
      {notice}
      {!globalMedia && <p role="status">{t('admin.users.mediaOffGlobal')}</p>}
      <div className="user-manager-actions">
        <input
          aria-label={t('admin.users.filter')}
          placeholder={t('admin.users.filterPlaceholder')}
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <button
          className="button primary"
          disabled={busy}
          onClick={() => {
            setForm(!form);
            setReset(null);
            setPassword('');
          }}
        >
          {t('admin.users.add')}
        </button>
      </div>
      {form && (
        <form
          className="user-manager-form"
          onSubmit={(e) => {
            e.preventDefault();
            void work(async () => {
              await api.adminCreateUser({
                username: username.trim(),
                password,
                displayName: displayName.trim(),
                role,
                ...(mediaEnabled === undefined ? {} : { mediaEnabled }),
              });
              setForm(false);
              setUsername('');
              setPassword('');
              setDisplayName('');
              setRole('member');
              setMediaEnabled(undefined);
            }, t('admin.users.created'));
          }}
        >
          <label>
            {t('admin.users.username')}
            <input
              required
              minLength={3}
              maxLength={100}
              value={username}
              onInput={(e) => setUsername(e.currentTarget.value)}
            />
          </label>
          <label>
            {t('admin.users.initialPassword')}
            <input
              required
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={1024}
              value={password}
              onInput={(e) => setPassword(e.currentTarget.value)}
            />
          </label>
          <label>
            {t('admin.users.displayName')}
            <input maxLength={100} value={displayName} onInput={(e) => setDisplayName(e.currentTarget.value)} />
          </label>
          <label>
            {t('admin.users.role')}
            <Select value={role} onChange={(e) => setRole(e.currentTarget.value as 'admin' | 'member')}>
              <option value="member">{t('admin.users.roleMember')}</option>
              <option value="admin">{t('admin.users.roleAdmin')}</option>
            </Select>
          </label>
          <label className="business-setting-toggle">
            {t('admin.users.allowMedia')}
            <input
              type="checkbox"
              checked={mediaEnabled ?? defaultMedia}
              onChange={(event) => setMediaEnabled(event.currentTarget.checked)}
            />
          </label>
          <button className="button primary" disabled={busy}>
            {t('admin.users.create')}
          </button>
        </form>
      )}
      {reset && (
        <form
          className="user-manager-form"
          onSubmit={(e) => {
            e.preventDefault();
            void work(async () => {
              await api.adminResetPassword(reset.id, password);
              setReset(null);
              setPassword('');
            }, t('admin.users.passwordReset'));
          }}
        >
          <p>{t('admin.users.resetText', { username: reset.username })}</p>
          <label>
            {t('admin.users.newPassword')}
            <input
              type="password"
              required
              minLength={8}
              maxLength={1024}
              autoComplete="new-password"
              value={password}
              onInput={(e) => setPassword(e.currentTarget.value)}
            />
          </label>
          <button className="button primary" disabled={busy}>
            {t('admin.users.confirmReset')}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => {
              setReset(null);
              setPassword('');
            }}
          >
            {t('admin.users.cancelReset')}
          </button>
        </form>
      )}
      <p className="muted">{t('admin.users.count', { count: users.length })}</p>
      <ul className="user-manager-list">
        {users
          .filter((user) => (user.username + ' ' + user.displayName).toLowerCase().includes(query.toLowerCase()))
          .map((user) => (
            <li key={user.id}>
              <div>
                <strong>{user.displayName}</strong>
                <span className="muted">
                  {' '}
                  @{user.username}
                  {user.id === self ? t('admin.users.self') : ''}
                </span>
              </div>
              <p>
                {t('admin.users.statusLine', {
                  role: t(user.role === 'admin' ? 'admin.users.roleAdmin' : 'admin.users.roleMember'),
                  status: t(user.disabled ? 'admin.users.disabled' : 'admin.users.active'),
                })}
              </p>
              <p>
                {t('admin.users.media', {
                  state: t(user.mediaEnabled === false ? 'admin.users.mediaOff' : 'admin.users.mediaOn'),
                })}
                {!globalMedia ? t('admin.users.mediaGlobalOff') : ''}
              </p>
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  confirm({
                    text: t(
                      user.mediaEnabled === false ? 'admin.users.allowMediaConfirm' : 'admin.users.denyMediaConfirm',
                      { username: user.username },
                    ),
                    run: async () => {
                      await api.adminUpdateUser(user.id, { mediaEnabled: user.mediaEnabled === false });
                      onSaved?.();
                    },
                  })
                }
              >
                {t(user.mediaEnabled === false ? 'admin.users.enableMedia' : 'admin.users.disableMedia')}
              </button>
              {user.id !== self && (
                <div className="user-manager-actions">
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      confirm({
                        text: t(user.disabled ? 'admin.users.enableConfirm' : 'admin.users.disableConfirm', {
                          username: user.username,
                        }),
                        run: () => api.adminUpdateUser(user.id, { disabled: !user.disabled }),
                      })
                    }
                  >
                    {t(user.disabled ? 'admin.users.enable' : 'admin.users.disable')}
                  </button>
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      confirm({
                        text: t(user.role === 'admin' ? 'admin.users.demoteConfirm' : 'admin.users.promoteConfirm', {
                          username: user.username,
                        }),
                        run: () => api.adminUpdateUser(user.id, { role: user.role === 'admin' ? 'member' : 'admin' }),
                      })
                    }
                  >
                    {t(user.role === 'admin' ? 'admin.users.removeAdmin' : 'admin.users.makeAdmin')}
                  </button>
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      setReset(user);
                      setForm(false);
                      setPassword('');
                    }}
                  >
                    {t('admin.users.resetPassword')}
                  </button>
                </div>
              )}
            </li>
          ))}
      </ul>
    </div>
  );
}

export function RegistrationManagement({ api }: { api: ReaderApi }) {
  const { t } = useI18n();
  const {
    data: settings,
    busy,
    work,
    confirm,
    notice,
  } = useAdminWork<RegistrationSettings>(() => api.registrationSettings());
  const [label, setLabel] = useState(''),
    [maxUses, setMaxUses] = useState(1),
    [days, setDays] = useState(7),
    [code, setCode] = useState('');
  return (
    <div className="user-management">
      {notice}
      {settings && (
        <>
          <label className="user-manager-mode">
            {t('admin.registration.mode')}
            <Select
              aria-label={t('admin.registration.mode')}
              value={settings.mode}
              disabled={busy}
              onChange={(e) => {
                const mode = e.currentTarget.value as RegistrationSettings['mode'];
                confirm({
                  text: t('admin.registration.confirm', {
                    mode: t(
                      mode === 'closed'
                        ? 'admin.registration.closedDetail'
                        : mode === 'open'
                          ? 'admin.registration.openDetail'
                          : 'admin.registration.inviteDetail',
                    ),
                  }),
                  run: () => api.setRegistrationMode(mode),
                });
              }}
            >
              <option value="closed">{t('admin.registration.closed')}</option>
              <option value="open">{t('admin.registration.open')}</option>
              <option value="invite">{t('admin.registration.invite')}</option>
            </Select>
          </label>
          <p className="muted">{t('admin.registration.note')}</p>
          <details>
            <summary>{t('admin.registration.createInvite')}</summary>
            <form
              className="user-manager-form"
              onSubmit={(e) => {
                e.preventDefault();
                void work(async () => {
                  setCode((await api.createInvite({ label, maxUses, days })).code);
                }, t('admin.registration.inviteCreated'));
              }}
            >
              <label>
                {t('admin.registration.label')}
                <input maxLength={80} value={label} onInput={(e) => setLabel(e.currentTarget.value)} />
              </label>
              <label>
                {t('admin.registration.maxUses')}
                <input
                  type="number"
                  required
                  min={1}
                  max={1000}
                  value={maxUses}
                  onInput={(e) => setMaxUses(Number(e.currentTarget.value))}
                />
              </label>
              <label>
                {t('admin.registration.days')}
                <input
                  type="number"
                  required
                  min={1}
                  max={365}
                  value={days}
                  onInput={(e) => setDays(Number(e.currentTarget.value))}
                />
              </label>
              <button className="button primary" disabled={busy}>
                {t('admin.registration.generate')}
              </button>
            </form>
          </details>
          {code && (
            <label className="user-manager-mode">
              {t('admin.registration.newCode')}
              <input
                aria-label={t('admin.registration.newCodeLabel')}
                readOnly
                value={code}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
          )}
          <ul className="user-manager-list">
            {settings.invites.map((invite) => (
              <li key={invite.id}>
                <strong>{invite.label || t('admin.registration.unnamed')}</strong>
                <p>
                  {t('admin.registration.usage', {
                    used: invite.usedCount,
                    max: invite.maxUses,
                    state: t(
                      invite.disabled
                        ? 'admin.registration.state.disabled'
                        : invite.expiresAt <= Date.now()
                          ? 'admin.registration.state.expired'
                          : invite.usedCount >= invite.maxUses
                            ? 'admin.registration.state.exhausted'
                            : 'admin.registration.state.available',
                    ),
                  })}
                </p>
                <p className="muted">{t('admin.registration.expires', { time: formatDateTime(invite.expiresAt) })}</p>
                {!invite.disabled && (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      confirm({ text: t('admin.registration.disableConfirm'), run: () => api.disableInvite(invite.id) })
                    }
                  >
                    {t('admin.registration.disable')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
