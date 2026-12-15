// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { AppShell, MediaLayout } from '../src/app/App.tsx';
import { connectionLabel } from '../src/app/AppNav.tsx';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { HomePage, greeting } from '../src/features/home/pages/HomePage.tsx';
import { ApiError, describeError, readerFacing } from '../src/api/errors.ts';
import { formatDate } from '../src/lib/format.ts';
import { readerPapers, themeName, themes, themeSummary } from '../src/shared/theme/theme.ts';
import { READOUT_FIELDS, READOUT_OPTIONS } from '../src/store/settings.ts';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';

/** Batch 1 (docs/i18n.md §5): the shell, home, shelf and search speak English when asked to. */
const root = document.createElement('div');
document.body.append(root);
const user = { id: 'u', username: 'lin', displayName: 'Lin', role: 'member', createdAt: 0 };

beforeEach(() => useAuthStore.setState({ session: { user } as never, verifiedUser: user as never }));
afterEach(async () => {
  act(() => render(null, root));
  useAuthStore.setState({ session: null, verifiedUser: null });
  delete document.body.dataset.appNav;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.mode;
  localStorage.clear();
  vi.useRealTimers();
  await initI18n();
});

describe('the shell in English', () => {
  const listeners = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const runtime = {
    api: { baseUrl: 'https://reader.example.com' },
    mediaApi: { preferenceScope: () => 'i18n-shell' },
    player: { ...listeners, setVisible: () => undefined },
    playback: { snapshot: () => ({}) },
  } as never;
  const paint = (path: string) =>
    act(() =>
      render(
        <RuntimeContext.Provider value={runtime}>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path="*" element={<main />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </RuntimeContext.Provider>,
        root,
      ),
    );

  it('names the destinations, the search and the connection, and switches in place', async () => {
    paint('/shelf');
    const items = () => [...root.querySelectorAll('.app-nav-item')].map((a) => a.textContent);
    expect(items()).toEqual(['首页', '书架', '影音', '我的']);
    await act(() => setLocalePreference('en'));
    expect(items()).toEqual(['Home', 'Shelf', 'Media', 'Me']);
    expect([...root.querySelectorAll('.app-nav-subitem')].map((a) => a.textContent)).toEqual([
      'Video',
      'Music',
      'Audiobooks',
    ]);
    const nav = root.querySelector('nav.app-nav')!;
    expect(nav.getAttribute('aria-label')).toBe('Main navigation');
    expect(root.querySelector<HTMLInputElement>('.app-nav-search input')?.placeholder).toBe('Search books and media');
    expect(root.querySelector('.app-nav-user')?.getAttribute('aria-label')).toBe('My account: Lin, Connected');
    expect(['idle', 'syncing', 'offline', 'error'].map((state) => connectionLabel(state as never).label)).toEqual([
      'Connected',
      'Syncing',
      'Offline',
      'Sync error',
    ]);
  });

  it('explains a disabled media module in English', async () => {
    await setLocalePreference('en');
    useAuthStore.setState({ verifiedUser: { ...user, features: { media: false } } as never });
    act(() =>
      render(
        <MemoryRouter initialEntries={['/media/video']}>
          <MediaLayout />
        </MemoryRouter>,
        root,
      ),
    );
    expect(root.querySelector('h1')?.textContent).toBe('Media is not enabled');
    expect(root.querySelector('a')?.textContent).toBe('Back to Home');
    expect(root.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

describe('the home page in English', () => {
  it('greets, offers the shelf and the empty state without Chinese', async () => {
    await setLocalePreference('en');
    useAuthStore.setState({ verifiedUser: { ...user, features: { media: false } } as never });
    const runtime = {
      api: {
        baseUrl: 'https://reader.example.com',
        currentSession: () => ({ user }),
        continueReading: vi.fn().mockResolvedValue([]),
        listBooks: vi.fn(async () => ({
          items: [{ id: 'b1', title: 'Night Ferry', author: 'A', format: 'epub', coverUrl: null }],
          total: 1,
        })),
        coverBytes: vi.fn().mockRejectedValue(new Error('none')),
      },
      mediaApi: { preferenceScope: () => 'i18n-home', request: vi.fn() },
    } as never;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() =>
      render(
        <RuntimeContext.Provider value={runtime}>
          <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/']}>
              <Routes>
                <Route path="/" element={<HomePage />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </RuntimeContext.Provider>,
        root,
      ),
    );
    for (let i = 0; i < 50 && !(root.querySelector('.home-shelf') && root.textContent?.includes('Nothing')); i++)
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(root.textContent).toContain('Nothing in progress yet');
    expect(root.querySelector('h1')?.textContent).toMatch(/^(Up late|Good (morning|afternoon|evening)), Lin$/);
    expect(root.querySelector('.home-shelf h2')?.textContent).toBe('My shelf');
    expect(root.querySelector('.home-search')?.getAttribute('aria-label')).toBe('Search books');
    expect(root.textContent).not.toMatch(/[一-鿿]/);
    expect([2, 8, 14, 21].map(greeting)).toEqual(['Up late', 'Good morning', 'Good afternoon', 'Good evening']);
  });
});

describe('formatting in English', () => {
  it('words recent times and dates naturally, with plurals', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));
    const now = Date.now();
    expect(formatDate(now - 5 * 60_000)).toBe('5 分钟前');
    expect(formatDate(now - 30 * 86_400_000)).toBe('2026-11-15');
    await setLocalePreference('en');
    expect(formatDate(now - 10_000)).toBe('just now');
    expect(formatDate(now - 60_000)).toBe('1 minute ago');
    expect(formatDate(now - 5 * 60_000)).toBe('5 minutes ago');
    expect(formatDate(now - 3_600_000)).toBe('1 hour ago');
    expect(formatDate(now - 2 * 86_400_000)).toBe('2 days ago');
    expect(formatDate(now - 30 * 86_400_000)).toBe('Nov 15, 2026');
  });
});

describe('themes and reader settings in English', () => {
  it('names themes, papers and readouts in the interface language', async () => {
    expect(themes.warm.name).toBe('暖陶');
    expect(themeSummary({ theme: 'blue', mode: 'dark', system: { light: 'warm', dark: 'blue' }, reading: 'app' })).toBe(
      '雾蓝 · 深色',
    );
    await setLocalePreference('en');
    expect(themeName('glass')).toBe('Liquid Glass');
    expect(readerPapers.night.name).toBe('Night');
    expect(themeSummary({ theme: 'blue', mode: 'dark', system: { light: 'warm', dark: 'blue' }, reading: 'app' })).toBe(
      'Mist Blue · Dark',
    );
    expect(
      themeSummary({ theme: 'warm', mode: 'system', system: { light: 'warm', dark: 'blue' }, reading: 'app' }),
    ).toBe('System');
    expect(READOUT_FIELDS.map((field) => field.label)).toEqual([
      'Top left',
      'Top right',
      'Bottom left',
      'Bottom right',
    ]);
    expect(READOUT_OPTIONS.map((option) => option.label)).toContain('Chapter progress');
  });
});

describe('describeError() in English', () => {
  it("words a known code instead of the server's Chinese, and keeps the client's own wording", async () => {
    await setLocalePreference('en');
    expect(describeError(new ApiError('forbidden', '影音模块已关闭', 'MEDIA_DISABLED', 403))).toBe(
      'Media features are turned off',
    );
    expect(describeError(new ApiError('server', '服务端原话', 'SOMETHING_NEW', 500))).toBe(
      'Server error. Try again later',
    );
    expect(describeError(new ApiError('offline', 'Failed to fetch'))).toBe(
      'Cannot reach the server. Check your network and server address, then try again',
    );
    expect(describeError(new ApiError('offline', 'request timed out', 'TIMEOUT'))).toBe(
      'The request timed out. Check your network and try again',
    );
    expect(describeError(readerFacing(new Error('The PDF needs ranges')))).toBe('The PDF needs ranges');
    expect(describeError(new TypeError('x is undefined'))).toBe('Something went wrong. Try again');
  });
});
