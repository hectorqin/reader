import { Icon, type IconName } from '../../../ui/icon.tsx';
import { Link } from 'react-router-dom';
import { LIBRARY_PATH } from '../../../shared/library-link.ts';
import { useState, type ReactNode } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import type { ThemePreference } from '../../../shared/theme/theme.ts';
import { useThemeState } from '../../../shared/theme/use-theme.ts';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { useSyncStore } from '../../../shared/stores/sync.store.ts';
import type { SyncState } from '../../../core/sync.ts';
import '../../home/styles/home.css';
import '../styles/mine.css';
import { useMediaEnabled } from '../../../shared/stores/features.ts';
import { t, useI18n } from '../../../shared/i18n/index.ts';

/** The theme row's summary: "跟随系统", or "雾蓝 · 深色", in the interface language. */
function themeSummary(preference: ThemePreference): string {
  if (preference.mode === 'system') return t('settings.theme.system');
  return `${t(`settings.theme.${preference.theme}`)} · ${t(`settings.theme.${preference.mode}`)}`;
}

/** The sync engine's verdict as the sidebar shows it: a dot state and its word. */
function connectionLabel(state: SyncState): { state: 'online' | 'offline' | 'error'; label: string } {
  if (state === 'offline') return { state: 'offline', label: t('settings.sync.offline') };
  if (state === 'error') return { state: 'error', label: t('settings.sync.error') };
  if (state === 'syncing') return { state: 'online', label: t('settings.sync.syncing') };
  return { state: 'online', label: t('settings.sync.idle') };
}

function Row({
  icon,
  label,
  value,
  to,
  state,
  onClick,
  danger = false,
}: {
  icon: IconName;
  label: string;
  value?: string;
  to?: string;
  state?: unknown;
  onClick?: () => void;
  danger?: boolean;
}) {
  const body = (
    <>
      <span className="mine-row-icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <span className="mine-row-label">{label}</span>
      {value && <span className="mine-row-value">{value}</span>}
      {!danger && <Icon name="chevron-right" size={16} className="mine-row-chevron" />}
    </>
  );
  const className = danger ? 'mine-row is-danger' : 'mine-row';
  return to ? (
    <Link className={className} to={to} state={state}>
      {body}
    </Link>
  ) : (
    <button type="button" className={className} onClick={onClick}>
      {body}
    </button>
  );
}

function Group({ title, order, children }: { title: string; order: number; children: ReactNode }) {
  return (
    <section className="mine-group" aria-label={title} style={{ order }}>
      <h2>{title}</h2>
      <div className="mine-card">{children}</div>
    </section>
  );
}

function serverHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

/**
 * 我的: the hub. Every row opens a page under /me (or the page it names), never a
 * sheet, so the whole screen behaves one way:
 * - 内容: where your things are (书库, 书源, statistics, media libraries);
 * - 偏好: one row, 偏好设置 — theme, the shelf, media browsing and playback are
 *   sections of a single page, so there is one place to look for any of them;
 * - 管理: what an administrator changes for everyone, one page per job;
 * - 账号: who you are on this server and which outside readers may see your shelf.
 * Signing out is the one exception: a confirmation, not a place.
 */
export function MinePage() {
  const { t } = useI18n();
  const media = useMediaEnabled();
  const runtime = useRuntime();
  const user = useAuthStore((state) => state.verifiedUser ?? state.session?.user ?? null);
  const admin = user?.role === 'admin';
  const scope = runtime.mediaApi.preferenceScope();
  const themeName = themeSummary(useThemeState(scope).preference);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const name = user?.displayName || user?.username || '';
  // The same sync-engine verdict the sidebar shows; on a phone this page is the only place it appears.
  const connection = connectionLabel(useSyncStore((state) => state.status.state));
  return (
    <>
      <div className="media-screen media-page mine-page">
        <header className="home-header">
          <h1>{t('nav.title.me')}</h1>
        </header>
        {user && (
          <section className="mine-profile" aria-label={t('settings.mine.profile')}>
            <div className="mine-avatar" aria-hidden="true">
              {Array.from(name)[0]}
            </div>
            <div className="mine-profile-text">
              <strong>
                {name}
                <span className="mine-role">{admin ? t('settings.mine.admin') : t('settings.mine.member')}</span>
              </strong>
              <small>
                <span className="mine-dot" data-state={connection.state} aria-hidden="true" />
                {connection.label} {serverHost(runtime.api.baseUrl)}
                {connection.state !== 'online' && (
                  <Link className="mine-status-link" to="/me/account">
                    {t('settings.mine.why')}
                  </Link>
                )}
              </small>
            </div>
          </section>
        )}
        {/* Two columns on a wide window, each filled top to bottom so uneven groups don't
         * leave holes; on a narrow one the columns dissolve and `order` restores reading order. */}
        <div className="mine-groups">
          <div className="mine-column">
            <Group title={t('settings.mine.group.content')} order={1}>
              <Row icon="library" label={t('nav.title.library')} to={LIBRARY_PATH} />
              <Row icon="feed" label={t('nav.title.sources')} to="/sources" />
              <Row icon="notes" label={t('notes.pageTitle')} value={t('settings.mine.notesValue')} to="/me/notes" />
              <Row
                icon="clock"
                label={t('nav.title.stats')}
                value={media ? t('settings.mine.statsValueMedia') : t('settings.mine.statsValue')}
                to="/me/stats"
              />
              {admin && media && (
                <Row
                  icon="video"
                  label={t('nav.title.mediaLibraries')}
                  to="/media/video/settings/libraries"
                  state={{ returnTo: '/me' }}
                />
              )}
            </Group>
            {admin && (
              <Group title={t('settings.mine.group.admin')} order={3}>
                <Row icon="users" label={t('nav.title.adminUsers')} to="/me/admin/users" />
                <Row icon="invite" label={t('nav.title.adminRegistration')} to="/me/admin/registration" />
                <Row
                  icon="server"
                  label={t('nav.title.adminServices')}
                  value={media ? t('settings.mine.servicesValueMedia') : t('settings.mine.servicesValue')}
                  to="/me/admin/services"
                />
                {media && (
                  <Row
                    icon="refresh"
                    label={t('nav.title.mediaTasks')}
                    to="/media/video/settings/tasks"
                    state={{ returnTo: '/me' }}
                  />
                )}
              </Group>
            )}
          </div>
          <div className="mine-column">
            <Group title={t('settings.mine.group.preferences')} order={2}>
              <Row icon="sliders" label={t('nav.title.settings')} value={themeName} to="/me/settings" />
            </Group>
            <Group title={t('settings.mine.group.account')} order={4}>
              <Row icon="account" label={t('nav.title.account')} to="/me/account" />
              <Row icon="connect" label={t('nav.title.opds')} value="OPDS" to="/me/opds" />
              <Row icon="server" label={t('settings.mcp.row')} value="MCP" to="/me/mcp" />
              <Row icon="logout" label={t('settings.signOut')} danger onClick={() => setSignOutOpen(true)} />
            </Group>
          </div>
        </div>
      </div>
      {signOutOpen && (
        <ConfirmSheet
          danger
          title={t('settings.signOut')}
          busy={signingOut}
          confirmText={signingOut ? t('settings.signOut.busy') : t('settings.signOut')}
          text={t('settings.signOut.text', { server: serverHost(runtime.api.baseUrl), name })}
          onCancel={() => setSignOutOpen(false)}
          onConfirm={() => {
            setSigningOut(true);
            void runtime.api.signOut().finally(() => setSigningOut(false));
          }}
        />
      )}
    </>
  );
}
