import { Icon, type IconName } from '../ui/icon.tsx';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { channelPath, mediaChannels } from '../features/media/components/channel-navigation.tsx';
import { useAuthStore } from '../shared/stores/auth.store.ts';
import { useSyncStore } from '../shared/stores/sync.store.ts';
import type { SyncStatus } from '../core/sync.ts';
import { useRuntime } from './providers/runtime-context.tsx';
import { useMediaEnabled } from '../shared/stores/features.ts';
import { t, useI18n, type MessageKey } from '../shared/i18n/index.ts';

/**
 * hidden: the book and the player own the whole screen.
 * top:    a top-level destination; the bar shows everywhere.
 * push:   a page reached from a top-level one (detail, settings, library files):
 *         on a phone it replaces the bar with its own back arrow, on desktop the
 *         sidebar stays.
 */
export type NavMode = 'hidden' | 'top' | 'push';

const mediaTop = /^\/media\/(video|music|audiobook)(?:\/([^/]+))?$/;
// 演播者 (audiobook/narrators) is not here: it is the channel's second catalog tab, a
// sibling of 有声书, so it keeps the bar. A narrator's own page is deeper and pushes.
const pushed = new Set(['favorites', 'queue', 'settings', 'history', 'folders', 'player']);

export function navMode(pathname: string): NavMode {
  if (pathname.startsWith('/book/') || /^\/media\/[^/]+\/player(\/|$)/.test(pathname)) return 'hidden';
  if (pathname === '/' || pathname === '/shelf' || pathname === '/me') return 'top';
  const media = mediaTop.exec(pathname);
  if (media) return media[2] && pushed.has(media[2]) ? 'push' : 'top';
  return 'push';
}

interface Destination {
  to: string;
  label: Extract<MessageKey, `nav.title.${string}`>;
  icon: IconName;
  current(path: string): boolean;
}
const CHANNEL_TITLES = {
  video: 'nav.title.video',
  music: 'nav.title.music',
  audiobook: 'nav.title.audiobook',
} as const satisfies Record<(typeof mediaChannels)[number]['id'], MessageKey>;
const destinations: Destination[] = [
  { to: '/', label: 'nav.title.home', icon: 'home', current: (path) => path === '/' },
  {
    to: '/shelf',
    label: 'nav.title.shelf',
    icon: 'book',
    current: (path) => /^\/(shelf|library|sources)(\/|$)/.test(path),
  },
  { to: '/media/video', label: 'nav.title.media', icon: 'video', current: (path) => path.startsWith('/media') },
  { to: '/me', label: 'nav.title.me', icon: 'account', current: (path) => path === '/me' || path.startsWith('/me/') },
];

/** The one navigation: a tab bar on a phone, a sidebar from 701px up. */
export function AppNav({ mode }: { mode: Exclude<NavMode, 'hidden'> }) {
  const { pathname } = useLocation();
  const runtime = useRuntime();
  const media = useMediaEnabled();
  const user = useAuthStore((state) => state.verifiedUser ?? state.session?.user ?? null);
  const channel = /^\/media\/(video|music|audiobook)/.exec(pathname)?.[1];
  const name = user?.displayName || user?.username || '';
  const sync = useSyncStore((state) => state.status.state);
  const navigate = useNavigate();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const search = (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  };
  const connection = connectionLabel(sync);
  return (
    <nav className="app-nav" aria-label={t('nav.aria.main')} data-mode={mode}>
      <Link className="app-nav-brand" to="/" aria-label={t('nav.aria.brand')}>
        reader.
      </Link>
      {/* Desktop only: one search across books and media (the page is /search). */}
      <form className="app-nav-search" role="search" onSubmit={search} hidden={pathname === '/search'}>
        <Icon name="search" size={16} />
        <input
          type="search"
          aria-label={t(media ? 'nav.search.all' : 'nav.search.books')}
          placeholder={t(media ? 'nav.search.all' : 'nav.search.books')}
          value={query}
          maxLength={200}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </form>
      <ul className="app-nav-list">
        {destinations
          .filter((item) => media || item.to !== '/media/video')
          .map(({ to, label, icon, current }) => {
            const active = current(pathname);
            return (
              <li key={to}>
                <Link className="app-nav-item" to={to} aria-current={active ? 'page' : undefined}>
                  <span className="app-nav-icon" aria-hidden="true">
                    <Icon name={icon} size={24} strong={active} />
                  </span>
                  <span className="app-nav-label">{t(label)}</span>
                </Link>
                {to === '/media/video' && (
                  <ul className="app-nav-sub" aria-label={t('nav.aria.mediaChannels')}>
                    {mediaChannels.map((item) => (
                      <li key={item.id}>
                        <Link
                          className="app-nav-subitem"
                          data-channel={item.id}
                          to={channelPath(item.id)}
                          aria-current={channel === item.id ? 'page' : undefined}
                        >
                          <i aria-hidden="true" />
                          {t(CHANNEL_TITLES[item.id])}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
      </ul>
      {user && (
        <Link
          className="app-nav-user"
          to={connection.state === 'online' ? '/me' : '/me/account'}
          aria-label={t('nav.aria.account', { name, status: connection.label })}
        >
          <span className="app-nav-avatar" aria-hidden="true">
            {Array.from(name)[0]}
          </span>
          <span className="app-nav-user-text">
            <strong>{name}</strong>
            <small title={host(runtime.api.baseUrl)}>
              <i className="app-nav-status" data-state={connection.state} aria-hidden="true" />
              {connection.label}
            </small>
          </span>
        </Link>
      )}
    </nav>
  );
}

function host(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

/** The sync engine's view of the server, in the sidebar's words. */
export function connectionLabel(state: SyncStatus['state']): { state: 'online' | 'offline' | 'error'; label: string } {
  if (state === 'offline') return { state: 'offline', label: t('nav.connection.offline') };
  if (state === 'error') return { state: 'error', label: t('nav.connection.error') };
  if (state === 'syncing') return { state: 'online', label: t('nav.connection.syncing') };
  return { state: 'online', label: t('nav.connection.online') };
}
