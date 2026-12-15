// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { NotesPage } from '../src/features/notes/pages/NotesPage.tsx';
import { SettingsPage } from '../src/features/account/pages/SettingsPage.tsx';
import { MinePage } from '../src/features/account/pages/MinePage.tsx';
import { formatModified, localizeSkipReason } from '../src/features/library/pages/LibraryPage.tsx';
import { saveThemePreference } from '../src/shared/theme/theme.ts';
import { useSyncStore } from '../src/shared/stores/sync.store.ts';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';
import {
  HEAT_STEPS,
  STAT_KINDS,
  buildPeriods,
  formatDuration,
  heatWeeks,
  heatmapRange,
  periodRange,
  weekdayName,
} from '../src/features/stats/stats-model.ts';

/** Batch 2 of the i18n migration (docs/i18n.md §5): the same screens, in English. */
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
  localStorage.clear();
  await initI18n();
});

describe('时长统计 model in English', () => {
  const now = new Date(2026, 9, 31, 12);

  it('names periods from the calendar of the interface language', async () => {
    expect(periodRange('day', '', now).label).toBe('2026年10月');
    await setLocalePreference('en');
    const month = periodRange('day', '', now);
    expect(month.label).toBe('October 2026');
    expect(buildPeriods('day', month)[0]).toMatchObject({ key: '2026-10-01', label: 'Oct 1', tick: '1' });
    expect(buildPeriods('month', periodRange('month', '2025', now))[0]!.label).toBe('Jan 2025');
    expect(periodRange('month', '2025', now).label).toBe('2025');
    expect(periodRange('year', '', now).label).toBe('Last 6 years');
    expect([0, 2, 4].map(weekdayName)).toEqual(['M', 'W', 'F']);
    const weeks = heatWeeks(
      buildPeriods('day', heatmapRange(now)).map((p) => ({ ...p, seconds: 0 })),
      now,
    );
    expect(weeks.filter((week) => week.month).at(-1)!.month).toBe('Oct');
  });

  it('formats durations and labels kinds and steps in English, following a switch', async () => {
    await setLocalePreference('en');
    expect([0, 30, 60, 3600, 3720].map(formatDuration)).toEqual(['0 min', '< 1 min', '1 min', '1 h', '1 h 2 min']);
    expect(STAT_KINDS.map((item) => item.label)).toEqual(['Reading', 'Watching', 'Audiobooks', 'Music']);
    expect(HEAT_STEPS.at(-1)!.label).toBe('2 h or more');
    await setLocalePreference('zh-CN');
    expect(STAT_KINDS[0]!.label).toBe('阅读');
    expect(formatDuration(3720)).toBe('1小时2分');
  });
});

describe('读书笔记 in English', () => {
  const writeText = vi.fn(async () => undefined);
  const runtime = {
    api: {
      notesLibrary: vi.fn(async () => ({
        items: [
          {
            id: 'n1',
            bookId: 'b1',
            type: 'highlight',
            locator: 'r1:0.5',
            text: 'It was the best of times',
            comment: '',
            color: '',
            updatedAt: new Date(2026, 10, 2).getTime(),
            chapterTitle: 'Book One',
            tags: [],
            bookTitle: 'A Tale of Two Cities',
            bookAuthor: 'Dickens',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 50,
      })),
      notesLibraryBooks: vi.fn(async () => [
        { bookId: 'b1', title: 'A Tale of Two Cities', author: 'Dickens', count: 1, lastAt: 0, reviewed: true },
      ]),
      notesLibraryTags: vi.fn(async () => []),
      bookReview: vi.fn(async () => null),
      notesExport: vi.fn(async () => ({
        filename: 'notes.md',
        mime: 'text/markdown',
        content: '# md',
        count: 1,
        reviews: 2,
      })),
    },
  } as any;
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (item) => item.getAttribute('aria-label') === label || item.textContent === label,
    )!;
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  it('words the list, its filters and the export in English', async () => {
    await setLocalePreference('en');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () =>
      render(
        <RuntimeContext.Provider value={runtime}>
          <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/me/notes']}>
              <Routes>
                <Route path="/me/notes" element={<NotesPage />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </RuntimeContext.Provider>,
        root,
      ),
    );
    await settle();
    expect(root.querySelector('h1')?.textContent).toBe('Notes');
    expect(root.querySelector('.notes-count')?.textContent).toBe('1 note');
    expect([...root.querySelectorAll('[role=radio], .segmented button')].map((b) => b.textContent)).toEqual(
      expect.arrayContaining(['All', 'Highlights', 'Annotations', 'Bookmarks']),
    );
    expect([...root.querySelectorAll('option')].map((o) => o.textContent)).toContain(
      'A Tale of Two Cities (1 note · Review)',
    );
    expect(root.querySelector('.notes-meta')?.textContent).toContain('11/2/2026');
    expect(button('Delete this highlight')).toBeTruthy();
    expect(root.querySelector('.notes-kind')?.textContent).toBe('Highlight');
    await act(async () => button('Export').click());
    expect(document.body.textContent).toContain('Exports your 1 note.');
    await act(async () => button('Copy Markdown').click());
    await settle();
    expect(document.querySelector('.notes-export-status')?.textContent).toBe('Copied 1 note and 2 reviews');
  });
});

describe('偏好设置 in English', () => {
  it('names the tabs in English and switches back in place', async () => {
    useAuthStore.setState({
      verifiedUser: { id: 'u', username: 'reader', displayName: 'Reader', role: 'member', createdAt: 0 },
    });
    await setLocalePreference('en');
    const runtime = {
      mediaApi: { preferenceScope: () => 'i18n-settings' },
      player: { active: false },
      updateSettings: vi.fn(async () => undefined),
    } as any;
    act(() =>
      render(
        <RuntimeContext.Provider value={runtime}>
          <MemoryRouter initialEntries={['/me/settings?section=shelf']}>
            <Routes>
              <Route path="/me/settings" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </RuntimeContext.Provider>,
        root,
      ),
    );
    const tabs = () => [...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent);
    expect(tabs()).toEqual(['Appearance', 'Shelf', 'Media browsing', 'Playback']);
    expect(root.querySelector('.settings-link strong')?.textContent).toBe('Connect external readers');
    await act(async () => setLocalePreference('zh-CN'));
    expect(tabs()).toEqual(['外观与主题', '书架', '影音浏览', '播放']);
  });
});

describe('我的 in English', () => {
  it('words the theme summary and the connection state in English', async () => {
    useAuthStore.setState({
      verifiedUser: { id: 'u', username: 'lin', displayName: 'Lin', role: 'member', createdAt: 0 },
    });
    act(() => useSyncStore.getState().update({ state: 'offline', lastSyncAt: null, pending: false, message: '' }));
    saveThemePreference('i18n-mine', { theme: 'blue', mode: 'dark' });
    await setLocalePreference('en');
    const runtime = {
      api: { baseUrl: 'https://reader.example.com', signOut: vi.fn() },
      mediaApi: { preferenceScope: () => 'i18n-mine' },
    } as any;
    act(() =>
      render(
        <RuntimeContext.Provider value={runtime}>
          <MemoryRouter initialEntries={['/me']}>
            <Routes>
              <Route path="/me" element={<MinePage />} />
            </Routes>
          </MemoryRouter>
        </RuntimeContext.Provider>,
        root,
      ),
    );
    expect(root.querySelector('.mine-profile small')?.textContent).toContain('Offline reader.example.com');
    expect(root.querySelector('a[href="/me/settings"]')?.textContent).toBe('PreferencesMist blue · Dark');
    act(() => useSyncStore.getState().update({ state: 'idle', lastSyncAt: null, pending: false, message: '' }));
  });
});

describe('文件管理 in English', () => {
  it('words recent change times and upload skip reasons in the interface language', async () => {
    const now = Date.now();
    expect(formatModified(now - 5 * 60_000)).toBe('5 分钟前');
    expect(localizeSkipReason('同名文件已存在')).toBe('同名文件已存在');
    await setLocalePreference('en');
    expect(formatModified(now - 1_000)).toBe('just now');
    expect(formatModified(now - 60_000)).toBe('1 minute ago');
    expect(formatModified(now - 3 * 3_600_000)).toBe('3 hours ago');
    expect(formatModified(now - 2 * 86_400_000)).toBe('2 days ago');
    expect(localizeSkipReason('同名文件已存在')).toBe('a file with that name already exists');
    expect(localizeSkipReason('无法解压（ZIP_BAD）')).toBe('cannot be extracted (ZIP_BAD)');
    expect(localizeSkipReason('something new')).toBe('something new');
  });
});
