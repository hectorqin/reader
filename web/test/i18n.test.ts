// @vitest-environment jsdom
import { join } from 'node:path';
import { act, createElement } from 'react';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { LoginPage } from '../src/features/auth/pages/LoginPage.tsx';
import { render } from '../src/shared/ui/render-root.ts';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/api/errors.ts';
import { applyPageTitle, pageTitle } from '../src/app/page-title.ts';
import { FetchTransport } from '../src/core/fetch-transport.ts';
import {
  DEFAULT_LOCALE_PREFERENCE,
  ERROR_MESSAGE_KEYS,
  formatApiError,
  formatNumber,
  getLocale,
  getLocalePreference,
  initI18n,
  LOCALE_STORAGE_KEY,
  resolveLocale,
  setLocalePreference,
  subscribeLocale,
  t,
  tParts,
  type MessageValue,
} from '../src/shared/i18n/index.ts';
import { en } from '../src/shared/i18n/locales/en/index.ts';
import { zhCN } from '../src/shared/i18n/locales/zh-CN/index.ts';
import { CJK, scanFile, sourceFiles } from './helpers/cjk-scan.ts';

afterEach(async () => {
  localStorage.clear();
  // Back to the real (Node) environment with nothing stored: `auto`, resolved to zh-CN.
  await initI18n();
  vi.unstubAllGlobals();
});

const zh: Record<string, MessageValue> = zhCN;
const english: Record<string, MessageValue> = en;

function texts(value: MessageValue): string[] {
  return typeof value === 'string' ? [value] : Object.values(value).filter((text) => text !== undefined);
}
function placeholders(value: MessageValue): string[] {
  return [
    ...new Set(texts(value).flatMap((text) => [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]!))),
  ].sort();
}

describe('the dictionaries', () => {
  it('have exactly the same keys', () => {
    expect(Object.keys(english).sort()).toEqual(Object.keys(zh).sort());
  });

  it('have no empty messages, and every plural message has an `other` form', () => {
    for (const dictionary of [zh, english])
      for (const [key, value] of Object.entries(dictionary)) {
        if (typeof value !== 'string') expect(value.other, key).toBeTruthy();
        for (const text of texts(value)) expect(text.trim(), key).not.toBe('');
      }
  });

  it('use the same placeholders in both languages', () => {
    for (const key of Object.keys(zh)) expect(placeholders(english[key]!), key).toEqual(placeholders(zh[key]!));
  });

  it('has an English text with no Chinese, except the names of languages', () => {
    for (const [key, value] of Object.entries(english))
      if (!key.startsWith('common.locale.')) for (const text of texts(value)) expect(CJK.test(text), key).toBe(false);
  });

  it('maps every listed server error code to a message', () => {
    for (const [code, key] of Object.entries(ERROR_MESSAGE_KEYS)) expect(key, code).toBe(`error.code.${code}`);
  });
});

describe('t()', () => {
  it('fills placeholders', () => {
    expect(t('auth.connection.apiVersion', { version: 3 })).toBe('API v3');
    expect(t('error.startup', { message: 'boom' })).toBe('客户端启动失败：boom');
  });

  it('picks plural forms with Intl.PluralRules and falls back to `other`', async () => {
    expect(t('common.itemCount', { count: 1 })).toBe('1 项');
    await setLocalePreference('en');
    expect(t('common.itemCount', { count: 1 })).toBe('1 item');
    expect(t('common.itemCount', { count: 0 })).toBe('0 items');
    expect(t('common.itemCount', { count: 5 })).toBe('5 items');
  });

  it('tParts() places nodes into the message without building HTML', () => {
    const html = renderToStaticMarkup(
      createElement(
        'p',
        null,
        ...tParts('settings.language.autoResolved', { language: createElement('strong', null, '<English>') }),
      ),
    );
    expect(html).toBe('<p>跟随系统，当前显示为 <strong>&lt;English&gt;</strong></p>');
    expect(tParts('common.action.save')).toEqual(['保存']);
  });
});

describe('the locale store', () => {
  it('follows the device with nothing stored, and stays Chinese under the test runner', async () => {
    expect(DEFAULT_LOCALE_PREFERENCE).toBe('auto');
    expect(await initI18n()).toBe('zh-CN');
    expect(getLocalePreference()).toBe('auto');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
  });

  it('resolves a first visit (nothing stored) from the browser languages', async () => {
    expect(await initI18n({ languages: ['en-US', 'en'], node: false })).toBe('en');
    expect(getLocalePreference()).toBe('auto');
    expect(document.documentElement.lang).toBe('en');
    expect(t('auth.submit.login')).toBe('Sign in');
    expect(await initI18n({ languages: ['zh-CN', 'en'], node: false })).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(t('auth.submit.login')).toBe('登录');
  });

  it('keeps a stored choice over the browser languages', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
    expect(await initI18n({ languages: ['en-US'], node: false })).toBe('zh-CN');
    expect(getLocalePreference()).toBe('zh-CN');
  });

  it('resolves `auto` from the device languages in a browser', () => {
    expect(resolveLocale('auto', ['en-US', 'zh-CN'], false)).toBe('en');
    expect(resolveLocale('auto', ['zh-TW'], false)).toBe('zh-CN');
    expect(resolveLocale('auto', ['ZH'], false)).toBe('zh-CN');
    expect(resolveLocale('auto', [], false)).toBe('zh-CN');
    expect(resolveLocale('auto', ['en-US'], true)).toBe('zh-CN');
    expect(resolveLocale('en', ['zh-CN'], false)).toBe('en');
  });

  it('switches, persists, updates <html lang> and notifies subscribers', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLocale(listener);
    await setLocalePreference('en');
    expect(getLocale()).toBe('en');
    expect(getLocalePreference()).toBe('en');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(t('auth.submit.login')).toBe('Sign in');
    expect(listener).toHaveBeenCalledTimes(1);
    await setLocalePreference('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(t('auth.submit.login')).toBe('登录');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('follows a change saved in another tab', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLocale(listener);
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: 'en' }));
    await vi.waitFor(() => expect(getLocale()).toBe('en'));
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it('formats numbers in the interface language', async () => {
    expect(formatNumber(1234.5)).toBe('1,234.5');
    await setLocalePreference('en');
    expect(formatNumber(0.5, { style: 'percent' })).toBe('50%');
  });
});

describe('formatApiError()', () => {
  it('words known codes, connectivity and unknown failures', async () => {
    expect(formatApiError(new ApiError('offline', 'fetch failed'))).toBe('无法连接服务端，请检查网络');
    expect(formatApiError(new ApiError('forbidden', 'outside', 'PATH_TRAVERSAL', 403))).toBe(
      '路径超出了允许访问的目录',
    );
    expect(formatApiError(new ApiError('server', '服务端原话', 'SOMETHING_NEW', 500))).toBe('服务端原话');
    expect(formatApiError(new ApiError('server', '', '', 500))).toBe('服务端出错，请稍后重试');
    expect(formatApiError(new Error('plain'))).toBe('plain');
    expect(formatApiError(undefined)).toBe('操作失败，请稍后重试');
    await setLocalePreference('en');
    expect(formatApiError(new ApiError('forbidden', 'x', 'READ_ONLY_MOUNT', 403))).toBe(
      'This folder is mounted read-only',
    );
  });
});

describe('wiring', () => {
  it('sends the interface language with every request', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const transport = new FetchTransport(() => 'http://server');
    await transport.send({ method: 'GET', url: '/api/v1/x', headers: { authorization: 'Bearer a' } });
    await setLocalePreference('en');
    await transport.send({ method: 'GET', url: '/api/v1/x', headers: {} });
    const sent = fetch.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].headers);
    expect(sent).toEqual([{ 'accept-language': 'zh-CN', authorization: 'Bearer a' }, { 'accept-language': 'en' }]);
  });

  it('rewrites the tab title on a switch, unless a page put its own there', async () => {
    applyPageTitle('/shelf');
    expect(document.title).toBe('书架 · reader');
    await setLocalePreference('en');
    expect(document.title).toBe('Shelf · reader');
    expect(pageTitle('/nowhere')).toBe('reader');
    document.title = 'A book';
    await setLocalePreference('zh-CN');
    expect(document.title).toBe('A book');
  });
});

describe('the sign-in page', () => {
  const host = document.createElement('div');
  const paint = () => {
    document.body.append(host);
    const runtime = {
      api: { baseUrl: 'https://reader.example.com', setBaseUrl: vi.fn(), instance: vi.fn(() => new Promise(() => {})) },
    };
    act(() => render(createElement(RuntimeContext, { value: runtime as never }, createElement(LoginPage)), host));
  };
  const submit = () => host.querySelector('button[type=submit]')?.textContent;
  const choice = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('.login-locale button')].find((b) => b.textContent === label)!;
  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it('is Chinese by default under the test runner, following the system', () => {
    paint();
    expect(submit()).toBe('登录');
    expect(choice('跟随系统').getAttribute('aria-pressed')).toBe('true');
  });

  it('greets a first visit from an English browser in English', async () => {
    await initI18n({ languages: ['en-US'], node: false });
    paint();
    expect(submit()).toBe('Sign in');
    expect(choice('System').getAttribute('aria-pressed')).toBe('true');
  });

  it('switches the interface language in place and remembers it for the device', async () => {
    await initI18n({ languages: ['en-US'], node: false });
    paint();
    await act(async () => choice('简体中文').click());
    await vi.waitFor(() => expect(submit()).toBe('登录'));
    expect(choice('简体中文').getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
    await act(async () => choice('English').click());
    await vi.waitFor(() => expect(submit()).toBe('Sign in'));
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    await act(async () => choice('System').click());
    await vi.waitFor(() => expect(choice('System').getAttribute('aria-pressed')).toBe('true'));
    expect(submit()).toBe('Sign in');
  });
});

/**
 * The ratchet against bare Chinese (docs/i18n.md §6). Files listed here still have
 * Chinese UI text and are migrated batch by batch; the list may only shrink. A file
 * not listed — every new file included — must take its text from the dictionaries.
 */
const PENDING_I18N_FILES = [
  'api/client.ts',
  'api/errors.ts',
  'api/event-stream.ts',
  'app/App.tsx',
  'app/AppNav.tsx',
  'app/router/error-boundary.tsx',
  'app/router/lazy-pages.tsx',
  'core/fetch-transport.ts',
  'core/offline-download.ts',
  'core/pwa.ts',
  'core/sync.ts',
  'features/account/pages/AccountPages.tsx',
  'features/account/pages/AdminPages.tsx',
  'features/account/pages/MinePage.tsx',
  'features/account/pages/SettingsPage.tsx',
  'features/home/pages/HomePage.tsx',
  'features/library/components/FolderPicker.tsx',
  'features/library/pages/LibraryPage.tsx',
  'features/media/api/media-api.ts',
  'features/media/components/MediaItemGrid.tsx',
  'features/media/components/MediaPageFrame.tsx',
  'features/media/components/action-error.ts',
  'features/media/components/ai-scan-jobs.tsx',
  'features/media/components/album-playback.tsx',
  'features/media/components/artist-info.tsx',
  'features/media/components/artist-tracks.tsx',
  'features/media/components/audio-tools.tsx',
  'features/media/components/audio-tracks.ts',
  'features/media/components/audiobook-chapters.tsx',
  'features/media/components/channel-menu.tsx',
  'features/media/components/channel-navigation.tsx',
  'features/media/components/child-list.tsx',
  'features/media/components/continue-playing.tsx',
  'features/media/components/cover.tsx',
  'features/media/components/detail-heading.tsx',
  'features/media/components/edition-assignment.tsx',
  'features/media/components/edition-details.tsx',
  'features/media/components/edition-order.tsx',
  'features/media/components/edition-organizer.tsx',
  'features/media/components/empty-library.tsx',
  'features/media/components/favorites.tsx',
  'features/media/components/folder-cleanup.tsx',
  'features/media/components/folder-recognition.tsx',
  'features/media/components/folders.tsx',
  'features/media/components/history-labels.ts',
  'features/media/components/library-create.tsx',
  'features/media/components/library-editor.tsx',
  'features/media/components/library-list.tsx',
  'features/media/components/loading.tsx',
  'features/media/components/lyrics.tsx',
  'features/media/components/metadata-editor.tsx',
  'features/media/components/metadata-matcher.tsx',
  'features/media/components/metadata-page.tsx',
  'features/media/components/metadata-sources.tsx',
  'features/media/components/mini-now-playing.tsx',
  'features/media/components/missing-edition.tsx',
  'features/media/components/narrators.tsx',
  'features/media/components/parent-editor.tsx',
  'features/media/components/permissions.tsx',
  'features/media/components/person-portrait.tsx',
  'features/media/components/play-mode.tsx',
  'features/media/components/playback-controls.tsx',
  'features/media/components/playback-problem.tsx',
  'features/media/components/playback-settings.tsx',
  'features/media/components/resource-info.tsx',
  'features/media/components/resource-panel.tsx',
  'features/media/components/resource-summary.tsx',
  'features/media/components/save-playlist.tsx',
  'features/media/components/saved-queue.tsx',
  'features/media/components/scan-feedback.ts',
  'features/media/components/scan-jobs.tsx',
  'features/media/components/scan-settings.tsx',
  'features/media/components/scrape-jobs.tsx',
  'features/media/components/screen-error.tsx',
  'features/media/components/search.tsx',
  'features/media/components/season-playback.tsx',
  'features/media/components/settings.tsx',
  'features/media/components/sleep-timer.tsx',
  'features/media/components/subtitles.ts',
  'features/media/components/theme-settings.tsx',
  'features/media/components/video-controls.tsx',
  'features/media/components/video-episode-rail.tsx',
  'features/media/components/video-hierarchy-editor.tsx',
  'features/media/hooks/use-media-channel.ts',
  'features/media/pages/MediaCatalogPage.tsx',
  'features/media/pages/MediaDetailPage.tsx',
  'features/media/pages/MediaFavoritesPage.tsx',
  'features/media/pages/MediaFoldersPage.tsx',
  'features/media/pages/MediaHistoryPage.tsx',
  'features/media/pages/MediaItemManagementPages.tsx',
  'features/media/pages/MediaLibrariesPage.tsx',
  'features/media/pages/MediaLibraryEditorPages.tsx',
  'features/media/pages/MediaNarratorsPage.tsx',
  'features/media/pages/MediaPlayerPage.tsx',
  'features/media/pages/MediaQueuePage.tsx',
  'features/media/pages/MediaSearchPage.tsx',
  'features/media/pages/MediaTasksPage.tsx',
  'features/media/services/play-mode.ts',
  'features/media/services/playback-lease.ts',
  'features/media/services/playback-support.ts',
  'features/media/services/player.ts',
  'features/media/services/preferences.ts',
  'features/media/services/restore-playback.ts',
  'features/media/services/subtitle-format.ts',
  'features/notes/pages/NotesPage.tsx',
  'features/reader/pages/ReaderPage.tsx',
  'features/search/pages/SearchPage.tsx',
  'features/shelf/pages/ShelfPage.tsx',
  'features/sources/components/PluginManager.tsx',
  'features/sources/components/SourceBookDetailSheet.tsx',
  'features/sources/components/SourceExplore.tsx',
  'features/sources/components/SourcesHeader.tsx',
  'features/sources/pages/SourceCatalogPage.tsx',
  'features/sources/pages/SourceCredentialsPage.tsx',
  'features/sources/pages/SourceEditorPage.tsx',
  'features/sources/pages/SourceExtensionPage.tsx',
  'features/sources/pages/SourcesPage.tsx',
  'features/stats/pages/StatsPage.tsx',
  'features/stats/stats-model.ts',
  'formats/comic.ts',
  'formats/epub.ts',
  'formats/index.ts',
  'formats/pdf-regions.ts',
  'formats/pdf-renderer.ts',
  'formats/pdf.ts',
  'formats/text-encoding.ts',
  'formats/txt.ts',
  'lib/format.ts',
  'render/speech.ts',
  'render/tts-http.ts',
  'render/tts-text.ts',
  'render/tts.ts',
  'shared/theme/theme.ts',
  'store/publications.ts',
  'store/settings.ts',
  'ui/ai-assist.tsx',
  'ui/ai-companion.tsx',
  'ui/ai-usage-panel.tsx',
  'ui/annotation-popover.tsx',
  'ui/book-metadata-sheet.tsx',
  'ui/business-settings.tsx',
  'ui/catalog-feedback.tsx',
  'ui/change-cover-sheet.tsx',
  'ui/character-graph.tsx',
  'ui/dialog.tsx',
  'ui/image-viewer.tsx',
  'ui/lazy-cover.tsx',
  'ui/mcp-access.tsx',
  'ui/notifications.ts',
  'ui/opds-access.tsx',
  'ui/pager.tsx',
  'ui/reader-chrome.tsx',
  'ui/reader-indicators.tsx',
  'ui/reader-screen.tsx',
  'ui/reader-view.ts',
  'ui/reading-tools.tsx',
  'ui/searchable-select.tsx',
  'ui/select.tsx',
  'ui/shadow.ts',
  'ui/sheet.tsx',
  'ui/shelf-membership.ts',
  'ui/shelf-settings.tsx',
  'ui/system-settings.tsx',
  'ui/tap-zones.ts',
  'ui/toolkit.tsx',
];

/**
 * Files whose Chinese is in regular-expression literals that parse text formats
 * (volume and chapter headings, CJK punctuation), not interface wording. Chinese in
 * their strings is still refused.
 */
const TEXT_PATTERN_FILES = ['formats/segments.ts', 'ui/footnote.ts'];

describe('no bare Chinese in web/src', () => {
  const root = join(process.cwd(), 'src');
  const files = sourceFiles(root).filter((file) => !file.startsWith('shared/i18n/locales/'));
  const scans = new Map(files.map((file) => [file, scanFile(root, file)]));

  it('keeps Chinese out of every file that is not waiting for migration', () => {
    const offenders = files.flatMap((file) => {
      const hits = scans.get(file)!;
      const lines = [
        ...(PENDING_I18N_FILES.includes(file) ? [] : hits.text),
        ...(PENDING_I18N_FILES.includes(file) || TEXT_PATTERN_FILES.includes(file) ? [] : hits.pattern),
      ];
      return lines.length ? [`${file}:${lines.sort((a, b) => a - b).join(',')}`] : [];
    });
    expect(offenders, 'move this text into web/src/shared/i18n/locales and use t()').toEqual([]);
  });

  it('only lists files that still exist and still need migrating (the list only shrinks)', () => {
    const done = PENDING_I18N_FILES.filter((file) => !scans.has(file) || scans.get(file)!.text.length === 0);
    expect(done, 'remove these from PENDING_I18N_FILES').toEqual([]);
    const plain = TEXT_PATTERN_FILES.filter((file) => !scans.has(file) || scans.get(file)!.pattern.length === 0);
    expect(plain, 'remove these from TEXT_PATTERN_FILES').toEqual([]);
    expect(new Set(PENDING_I18N_FILES).size).toBe(PENDING_I18N_FILES.length);
  });
});
