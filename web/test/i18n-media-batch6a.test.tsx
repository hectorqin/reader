// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';
import { CJK } from './helpers/cjk-scan.ts';
import { ApiError } from '../src/api/errors.ts';
import { MediaThemeSettings } from '../src/features/media/components/theme-settings.tsx';
import { MediaBrowseSettings, MediaAccountPanel } from '../src/features/media/components/settings.tsx';
import { PlaybackSettings } from '../src/features/media/components/playback-settings.tsx';
import { SleepTimerOptions } from '../src/features/media/components/sleep-timer.tsx';
import { MediaDetailHeading, mediaDetailLabel } from '../src/features/media/components/detail-heading.tsx';
import { MediaFavorites } from '../src/features/media/components/favorites.tsx';
import { MediaSearch } from '../src/features/media/components/search.tsx';
import { MediaScreenError } from '../src/features/media/components/screen-error.tsx';
import { SavedQueue } from '../src/features/media/components/saved-queue.tsx';
import { SavePlaylist } from '../src/features/media/components/save-playlist.tsx';
import { SubtitleControls } from '../src/features/media/components/subtitles.ts';
import { albumQueue } from '../src/features/media/components/album-playback.tsx';
import { episodeDisplayTitle, seasonQueue } from '../src/features/media/components/season-playback.tsx';
import { MediaCatalogPage } from '../src/features/media/pages/MediaCatalogPage.tsx';
import { MediaDetailPage } from '../src/features/media/pages/MediaDetailPage.tsx';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { usePlaybackStore } from '../src/features/media/stores/playback.store.ts';
import { saveThemePreference } from '../src/shared/theme/theme.ts';
import type { Detail, Item, MediaApi } from '../src/features/media/api/media-api.ts';
import type { MediaPlayer } from '../src/features/media/services/player.ts';

/** Batch 6a of the i18n migration (docs/i18n.md §5): media front-end screens in English and on language switches. */
const root = document.createElement('div');
document.body.append(root);

beforeAll(() => {
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
});

afterEach(async () => {
  await act(async () => render(null, root));
  useAuthStore.setState({ session: null, verifiedUser: null });
  usePlaybackStore.setState({ active: false });
  localStorage.clear();
  await initI18n();
});

const stubApi = (): MediaApi =>
  ({
    preferenceScope: () => 'http://example|u1',
    cover: vi.fn(async () => new Uint8Array()),
    request: vi.fn(async () => ({})),
    search: vi.fn(async () => ({ items: [], total: 0 })),
    detail: vi.fn(async () => null),
  }) as unknown as MediaApi;

describe('MediaThemeSettings themeOptions and live language switch', () => {
  it('recomputes themeOptions and mode labels on a language switch without stale Chinese', async () => {
    saveThemePreference('s1', { mode: 'system', theme: 'warm', system: { light: 'warm', dark: 'blue' } });
    await act(async () => render(<MediaThemeSettings scope="s1" onReaderSettings={() => {}} />, root));
    expect(root.textContent).toContain('跟随系统');
    expect(root.textContent).toContain('浅色时使用');
    expect(root.textContent).toContain('暖陶');
    expect(root.textContent).toContain('雾蓝');

    await act(async () => setLocalePreference('en'));
    expect(root.textContent).toContain('System');
    expect(root.textContent).toContain('In light mode');
    expect(root.textContent).toContain('Terracotta');
    expect(root.textContent).toContain('Mist Blue');
    expect(root.textContent).toContain('App theme');
    expect(root.textContent).toContain('Reading paper');
    expect(root.querySelector('[aria-label="In light mode Terracotta"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="In dark mode Mist Blue"]')).not.toBeNull();
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    // Switch back to zh-CN and verify render-time options follow back.
    await act(async () => setLocalePreference('zh-CN'));
    expect(root.textContent).toContain('浅色时使用');
    expect(root.textContent).toContain('暖陶');
    expect(root.querySelector('[aria-label="浅色时使用 暖陶"]')).not.toBeNull();
  });
});

describe('media settings and playback settings in English', () => {
  it('renders browse settings, account panel, playback settings and sleep timer in English and switches live', async () => {
    await setLocalePreference('en');
    const player = {
      active: true,
      title: 'Dune',
      playbackRate: 1.25,
      sleepAt: Date.now() + 10 * 60_000,
      sleepRemainingMinutes: 10,
      sleepAfterPart: false,
      canSleepAfterPart: true,
      speed: vi.fn(),
      sleep: vi.fn(),
      setSleepAfterPart: vi.fn(),
    } as unknown as MediaPlayer;

    await act(async () =>
      render(
        <div>
          <MediaBrowseSettings scope="s1" />
          <MediaAccountPanel
            account={{ username: 'alice', displayName: 'Alice', role: 'admin', server: 'https://srv' }}
          />
          <PlaybackSettings scope="s1" player={player} onPlayback={() => {}} />
          <SleepTimerOptions player={player} partLabel="this chapter" />
        </div>,
        root,
      ),
    );
    expect(root.textContent).toContain('Cover density');
    expect(root.textContent).toContain('Default sort');
    expect(root.textContent).toContain('Current server');
    expect(root.textContent).toContain('Default speed');
    expect(root.textContent).toContain('Open player');
    expect(root.textContent).toContain('Will pause in 10 minutes');
    expect(root.textContent).toContain('End of this chapter');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => setLocalePreference('zh-CN'));
    expect(root.textContent).toContain('封面密度');
    expect(root.textContent).toContain('默认倍速');
    expect(root.textContent).toContain('将在 10 分钟后暂停播放');
  });
});

describe('media browsing, detail, search, queue and error components in English', () => {
  it('renders detail heading, favorites, search, saved queue, save playlist and screen error in English', async () => {
    await setLocalePreference('en');
    const api = stubApi();
    const book: Item = {
      id: 'b1',
      libraryId: 'lib1',
      libraryName: 'Books',
      kind: 'audiobook',
      title: 'Foundation',
      parentId: null,
      metadata: { author: 'Isaac Asimov', narrator: 'Scott Brick', year: 1951 },
      overrides: {},
    };
    const player = {
      playlistPartIds: ['p1', 'p2'],
    } as unknown as MediaPlayer;

    await act(async () =>
      render(
        <MemoryRouter>
          <MediaDetailHeading
            item={book}
            edition={{
              id: 'e1',
              label: 'Unabridged',
              parts: [{ id: 'p1', assetId: 'a1', title: 'Ch 1', start: 0, end: 3660, available: true }],
            }}
          />
          <MediaFavorites
            api={api}
            items={[book]}
            total={1}
            offset={0}
            scope="all"
            busy={false}
            onScope={() => {}}
            onPage={() => {}}
            onOpen={() => {}}
          />
          <MediaSearch api={api} channel="video" navigate={() => {}} />
          <SavedQueue
            entries={[
              {
                id: 'q1',
                itemId: 'b1',
                title: 'Foundation',
                partTitle: 'Chapter 1',
                start: 0,
                end: 120,
                available: 1,
              },
            ]}
            busy={false}
            onPlay={() => {}}
            onDetail={() => {}}
            onMove={() => {}}
            onRemove={() => {}}
            onClear={() => {}}
          />
          <SavePlaylist api={api} player={player} />
          <MediaScreenError
            fullPage
            error={new ApiError('offline', 'offline')}
            message="offline"
            busy={false}
            onRetry={() => {}}
          />
        </MemoryRouter>,
        root,
      ),
    );

    expect(mediaDetailLabel('audiobook')).toBe('Audiobook details');
    expect(root.textContent).toContain('Audiobook');
    expect(root.textContent).toContain('By Isaac Asimov');
    expect(root.textContent).toContain('Narrated by Scott Brick');
    expect(root.textContent).toContain('1 chapter');
    expect(root.textContent).toContain('1h 1m');
    expect(root.textContent).toContain('1 favorite');
    expect(root.textContent).toContain('Search your media');
    expect(root.textContent).toContain('1 item · Saved');
    expect(root.textContent).toContain('Save as playback queue');
    expect(root.textContent).toContain('Cannot connect to service');
    expect(root.textContent).toContain('Reconnect');
    expect(CJK.test(root.textContent ?? '')).toBe(false);
  });

  it('localizes episode titles, album/season queue notices and SubtitleControls across switches', async () => {
    await setLocalePreference('en');
    expect(episodeDisplayTitle(0, 'EP01')).toBe('Episode 1');
    expect(episodeDisplayTitle(1, 'Pilot')).toBe('Episode 2 · Pilot');
    expect(albumQueue([{ id: 't1', title: 'Song A', disc: 1, track: 1, editions: [] }], 0, {}).notice).toBe(
      'Song A has missing files, so the playlist stops before this track.',
    );
    expect(seasonQueue([{ id: 'e1', title: 'Ep 1', editions: [] }], 0, {}).notice).toBe(
      'Ep 1 has missing files, so continuous playback stops before this episode.',
    );

    const video = document.createElement('video');
    Object.defineProperty(video, 'textTracks', { value: [] });
    const api = {
      request: vi.fn(async () => ({ items: [{ id: 's1', label: 'English', language: 'en', format: 'srt' }] })),
    } as unknown as MediaApi;
    const controls = new SubtitleControls(api, video);
    await controls.load('asset-1');
    expect(controls.options[0]!.label).toBe('Off');
    expect(controls.options[1]!.note).toBe('External · srt');
    expect(controls.element.textContent).toContain('Subtitles');
    expect(CJK.test(controls.element.textContent ?? '')).toBe(false);

    await setLocalePreference('zh-CN');
    expect(episodeDisplayTitle(0, 'EP01')).toBe('第 1 集');
    expect(controls.options[0]!.label).toBe('关闭');
    expect(controls.options[1]!.note).toBe('外挂 · srt');
    expect(controls.element.textContent).toContain('字幕');
  });

  it('renders MediaCatalogPage and MediaDetailPage with translated channel/category labels in English', async () => {
    await setLocalePreference('en');
    useAuthStore.setState({
      verifiedUser: { id: 'u1', username: 'alice', role: 'admin', displayName: 'Alice' } as any,
    });
    const movie: Detail = {
      id: 'm1',
      libraryId: 'lib1',
      libraryName: 'Movies',
      kind: 'movie',
      title: 'Arrival',
      parentId: null,
      metadata: { year: 2016, plot: 'A linguist works with the military.' },
      overrides: {},
      editions: [
        {
          id: 'ed1',
          label: '1080p',
          parts: [{ id: 'p1', assetId: 'a1', title: 'Arrival.mkv', start: 0, end: 6960, available: true }],
        },
      ],
      children: [],
    };
    const api = {
      preferenceScope: () => 'http://example|u1',
      cover: vi.fn(async () => new Uint8Array()),
      libraries: vi.fn(async () => ({ items: [{ id: 'lib1', name: 'Movies', kind: 'video' }] })),
      browse: vi.fn(async () => ({ items: [movie], total: 1 })),
      items: vi.fn(async () => ({ items: [movie], total: 1 })),
      detail: vi.fn(async () => movie),
      request: vi.fn(async (path: string) => {
        if (path.endsWith('/favorite')) return { favorite: false };
        return { items: [] };
      }),
    };
    const runtime = {
      mediaApi: api,
      player: { play: vi.fn(), currentPartId: '' },
    } as any;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () =>
      render(
        <QueryClientProvider client={client}>
          <RuntimeContext value={runtime}>
            <MemoryRouter initialEntries={['/media/video/movies']}>
              <Routes>
                <Route path="/media/:channel/:category" element={<MediaCatalogPage />} />
              </Routes>
            </MemoryRouter>
          </RuntimeContext>
        </QueryClientProvider>,
        root,
      ),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('1 movie'));
    expect(root.textContent).toContain('Movies');
    expect(root.textContent).toContain('Arrival');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(null, root));
    await act(async () =>
      render(
        <QueryClientProvider client={client}>
          <RuntimeContext value={runtime}>
            <MemoryRouter initialEntries={['/media/video/items/m1']}>
              <Routes>
                <Route path="/media/:channel/items/:itemId" element={<MediaDetailPage />} />
              </Routes>
            </MemoryRouter>
          </RuntimeContext>
        </QueryClientProvider>,
        root,
      ),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('Play movie'));
    expect(root.textContent).toContain('Movie details');
    expect(root.textContent).toContain('Synopsis');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => setLocalePreference('zh-CN'));
    expect(root.textContent).toContain('播放电影');
    expect(root.textContent).toContain('电影详情');
    expect(root.textContent).toContain('剧情简介');
  });
});
