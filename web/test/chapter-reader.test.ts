// @vitest-environment jsdom
import { noticeText } from './helpers/notices.ts';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { ReaderApi } from '../src/api/client.ts';
import { ApiError } from '../src/api/errors.ts';
import type { Book, BookContent, Manifest, Session } from '../src/api/types.ts';
import { OfflineStore } from '../src/store/offline.ts';
import { OFFLINE_FILE, PublicationCache, publicationScope } from '../src/store/publications.ts';
import { DEFAULT_APP_SETTINGS } from '../src/store/settings.ts';
import { ReaderScreen } from '../src/ui/reader-screen.tsx';
import { App } from '../src/app.ts';
import type { SyncEngine } from '../src/core/sync.ts';
import { FakeTransport, MemoryBlobs, MemoryKv, makePlatform } from './helpers/env.ts';
import { openPdf } from './helpers/pdf-renderer.ts';

vi.mock('../src/formats/pdf-renderer.ts', () => import('./helpers/pdf-renderer.ts'));

const book: Book = {
  id: 'book-1',
  title: '远程小说',
  author: '作者',
  publisher: '',
  language: 'zh',
  isbn: '',
  description: '',
  series: '',
  seriesIndex: null,
  tags: [],
  pubdate: '',
  format: 'chapters',
  coverUrl: null,
  fileSize: 0,
  pageCount: null,
  source: '',
  manualFields: [],
  updatedAt: 1,
};
const session: Session = {
  user: { id: 'u1', username: 'one', displayName: '一', role: 'member', createdAt: 0 },
  accessToken: 'access',
  accessTokenExpiresAt: 9e15,
  refreshToken: 'refresh',
  refreshTokenExpiresAt: 9e15,
};

function content(ids: string[], revision = 'r1'): BookContent {
  return {
    kind: 'text',
    total: ids.length,
    revision,
    groups: [{ id: 'all', seq: 0, offset: 0, count: ids.length, title: '全部章节' }],
    items: ids.map((id, seq) => ({
      id,
      seq,
      title: `章节 ${id}`,
      href: `chapter:${id}`,
      resourceRef: `resource:${revision}:${id}`,
      kind: 'chapter',
      format: 'html',
      mediaType: 'text/plain; charset=utf-8',
    })),
  };
}

function manifest(value: BookContent): Manifest {
  return { book, contentUrl: '', coverUrl: null, files: [], ...value, content: value };
}

beforeAll(() => {
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  window.scrollTo = () => {};
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  vi.stubGlobal('Blob', NodeBlob);
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  URL.createObjectURL ??= () => 'blob:test';
  URL.revokeObjectURL ??= () => undefined;
});

const screens: ReaderScreen[] = [];
afterEach(() => {
  for (const screen of screens.splice(0)) screen.dispose();
  document.body.replaceChildren();
});

async function setup(kv = new MemoryKv(), blobs = new MemoryBlobs(), userId = 'u1', server = 'http://one.test') {
  const transport = new FakeTransport();
  const platform = makePlatform(transport, kv, blobs);
  const api = new ReaderApi(platform, {
    async load() {
      return { ...session, user: { ...session.user, id: userId } };
    },
    async save() {},
    async clear() {},
  });
  api.setBaseUrl(server);
  await api.restore();
  const offline = new OfflineStore(kv);
  await offline.setScope(publicationScope(server, userId));
  const onSignedOut = vi.fn();
  const sync = {
    status: () => ({ state: 'idle', pending: false, message: '', lastSyncAt: null }),
    onStatus: () => () => undefined,
    schedule: vi.fn(),
  } as unknown as SyncEngine;
  const screen = new ReaderScreen({
    api,
    offline,
    sync,
    platform,
    settings: DEFAULT_APP_SETTINGS,
    onBack() {},
    onSettingsChange() {},
    onSignedOut,
  });
  screens.push(screen);
  document.body.append(screen.element);
  return { screen, api, offline, transport, platform, onSignedOut };
}

function serve(transport: FakeTransport, current: BookContent, next = current) {
  transport.respondWith((request) => {
    if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(current) };
    if (request.url.includes('/search?'))
      return {
        status: 200,
        headers: {},
        json: {
          hits: current.items.map((item) => ({
            title: item.title,
            excerpt: '正文',
            anchor: { sectionId: item.href, start: 0, end: 2, quote: '正文', prefix: '', suffix: '' },
          })),
          scanned: current.total,
          total: current.total,
          failures: [],
          limited: false,
        },
      };
    if (request.url.endsWith('/refresh')) return { status: 200, headers: {}, json: next };
    if (request.url.includes('/assets?')) {
      const ref = new URL(request.url, 'http://test').searchParams.get('ref');
      return { status: 200, headers: {}, bytes: new TextEncoder().encode(`${ref}\n\n<script>alert(1)</script> 正文`) };
    }
    return { status: 200, headers: {}, json: { progress: null } };
  });
}

function body(screen: ReaderScreen): ShadowRoot | null | undefined {
  return screen.element.querySelector('book-content')?.shadowRoot;
}

it.each([
  { continues: true, opening: '手，关上门。', expected: '他抬起手，关上门。' },
  { continues: false, opening: '，关上门。', expected: '他抬起，关上门。' },
])(
  'reads an unfinished sentence once and highlights the next sentence (marked: $continues)',
  async ({ continues, opening, expected }) => {
    const { screen, transport } = await setup();
    const current = content(['a', 'b', 'c', 'd']);
    current.items[1]!.continues = continues;
    const sections = new Map([
      ['resource:r1:a', '他抬起'],
      ['resource:r1:b', `${opening}屋里亮了。`],
      ['resource:r1:c', '另起一章'],
      ['resource:r1:d', '独立正文。'],
    ]);
    transport.respondWith((request) => {
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(current) };
      if (request.url.includes('/assets?')) {
        const ref = new URL(request.url, 'http://test').searchParams.get('ref') ?? '';
        return { status: 200, headers: {}, bytes: new TextEncoder().encode(sections.get(ref)) };
      }
      return { status: 200, headers: {}, json: { progress: null } };
    });
    const played: Array<{ text: string | null; audio: EventTarget }> = [];
    class TestAudio extends EventTarget {
      src = '';
      setAttribute() {}
      removeAttribute() {
        this.src = '';
      }
      load() {}
      pause() {}
      async play() {
        played.push({ text: new URL(this.src).searchParams.get('text'), audio: this });
      }
    }
    const audio = vi
      .spyOn(globalThis, 'Audio')
      .mockImplementation(() => new TestAudio() as unknown as HTMLAudioElement);
    try {
      await screen.open(book);
      screen['httpTtsAvailable'] = true;
      screen['updateSpeechSetting']({ ttsEngine: 'http', ttsAutoAdvance: true });
      await screen['speakFromReaderPosition']();
      expect(played.map(({ text }) => text)).toEqual([expected]);
      expect(body(screen)?.textContent).toContain('他抬起');
      played[0]!.audio.dispatchEvent(new Event('ended'));
      await vi.waitFor(() => expect(played.map(({ text }) => text)).toEqual([expected, '屋里亮了。']));
      expect(screen['speechCursor']?.node?.isConnected).toBe(true);
      expect(screen['speechCursor']?.text).toBe('屋里亮了。');
      played[1]!.audio.dispatchEvent(new Event('ended'));
      await vi.waitFor(() => expect(played.at(-1)?.text).toBe('另起一章'));
      played[2]!.audio.dispatchEvent(new Event('ended'));
      await vi.waitFor(() => expect(played.at(-1)?.text).toBe('独立正文。'));
    } finally {
      audio.mockRestore();
    }
  },
);

describe('PDF reading', () => {
  function servePdf(transport: FakeTransport) {
    transport.respondWith((request) => {
      if (request.url.endsWith('/manifest'))
        return {
          status: 200,
          headers: {},
          json: {
            book: { ...book, format: 'pdf' },
            files: [],
            contentUrl: '',
            coverUrl: null,
            content: { kind: 'document', total: 1, items: [], groups: [] },
          },
        };
      if (request.method === 'HEAD')
        return { status: 200, headers: { 'content-length': '1000000', 'accept-ranges': 'bytes' } };
      return { status: 200, headers: {}, json: { progress: null } };
    });
  }

  it('uses a range source rather than downloading or caching the complete file for online reading', async () => {
    const env = await setup();
    servePdf(env.transport);
    await act(async () => env.screen.open({ ...book, format: 'pdf' }));
    expect(
      env.transport.requests.filter((request) => request.url.endsWith('/content')).map((request) => request.method),
    ).toEqual(['HEAD']);
    expect(openPdf).toHaveBeenLastCalledWith(
      expect.objectContaining({ length: 1000000, readRange: expect.any(Function) }),
      expect.any(AbortSignal),
    );
    expect(body(env.screen)?.querySelector('canvas')).not.toBeNull();
    const cache = new PublicationCache(env.platform.kv, env.platform.blobs, publicationScope('http://one.test', 'u1'));
    expect(await cache.resource(book.id, OFFLINE_FILE)).toBeNull();
    const document = await openPdf.mock.results.at(-1)!.value;
    screens.splice(screens.indexOf(env.screen), 1);
    await act(async () => env.screen.dispose());
    expect(document.renderer.dispose).toHaveBeenCalled();
  });

  it('as pages, its bookmarks are the table of contents and each page is searched in its own text', async () => {
    const env = await setup();
    servePdf(env.transport);
    await act(async () => env.screen.open({ ...book, format: 'pdf' }));
    const screen = env.screen as unknown as {
      chrome: { toc: Array<{ id: string; label: string; depth: number }>; pdfMode: string };
      searchSections(signal: AbortSignal): AsyncGenerator<{ id: string; title: string; text: string }>;
    };
    await vi.waitFor(() =>
      expect(screen.chrome.toc.map((entry) => [entry.id, entry.label, entry.depth])).toEqual([
        ['pdf', '序', 0],
        ['pdf:2', '第一章', 0],
        ['pdf:3', '第一节', 1],
      ]),
    );
    expect(screen.chrome.pdfMode).toBe('pdfjs');
    const pages = [];
    for await (const section of screen.searchSections(new AbortController().signal)) pages.push(section);
    expect(pages.map((page) => [page.id, page.title])).toEqual([
      ['pdf', '第 1 页'],
      ['pdf:2', '第 2 页'],
      ['pdf:3', '第 3 页'],
    ]);
    expect(pages[1]!.text).toContain('要找的词');
  });

  it('switches between pages and text on the same page, saving the choice for this book', async () => {
    const env = await setup();
    let mode: 'pdfjs' | 'enhanced' = 'pdfjs';
    const viewModes: unknown[] = [];
    const chapters = {
      kind: 'reflowable',
      total: 2,
      revision: 'pdf-text:k',
      groups: [{ id: 'spine:0', seq: 0, offset: 0, count: 2, title: '一 – 二' }],
      items: [
        {
          id: 'pdf/part0000.xhtml',
          seq: 0,
          title: '一',
          kind: 'chapter',
          mediaType: 'text/html',
          href: 'xhtml:pdf/part0000.xhtml',
          page: 1,
        },
        {
          id: 'pdf/part0001.xhtml',
          seq: 1,
          title: '二',
          kind: 'chapter',
          mediaType: 'text/html',
          href: 'xhtml:pdf/part0001.xhtml',
          page: 3,
        },
      ],
    };
    env.transport.respondWith((request) => {
      if (request.url.endsWith('/view-mode')) {
        const body = JSON.parse(String(request.body)) as { pdfMode: 'pdfjs' | 'enhanced' };
        viewModes.push(body.pdfMode);
        mode = body.pdfMode;
        return { status: 200, headers: {}, json: { pdfMode: mode, chosen: mode, defaultPdfMode: 'pdfjs' } };
      }
      if (request.url.endsWith('/manifest'))
        return {
          status: 200,
          headers: {},
          json: {
            book: { ...book, format: 'pdf' },
            files: [],
            contentUrl: '',
            coverUrl: null,
            content: mode === 'pdfjs' ? { kind: 'document', total: 1, items: [], groups: [] } : chapters,
          },
        };
      if (request.method === 'HEAD')
        return { status: 200, headers: { 'content-length': '1000000', 'accept-ranges': 'bytes' } };
      if (request.url.includes('/assets?')) {
        const ref = new URL(request.url, 'http://one.test').searchParams.get('ref')!;
        const html = ref.includes('part0001')
          ? '<p><span class="pdf-page" id="pdf-page-3"></span>第二章从第三页开始。</p>'
          : '<p><span class="pdf-page" id="pdf-page-1"></span>第一章。</p>';
        return { status: 200, headers: {}, bytes: new TextEncoder().encode(html) };
      }
      return { status: 200, headers: {}, json: { progress: null } };
    });
    const screen = env.screen as unknown as {
      goToChapterRef(ref: string): Promise<void>;
      switchPdfMode(mode: 'pdfjs' | 'enhanced'): Promise<void>;
      chrome: { pdfMode: string };
    };
    await act(async () => env.screen.open({ ...book, format: 'pdf' }));
    await act(async () => screen.goToChapterRef('pdf:3'));
    await act(async () => screen.switchPdfMode('enhanced'));
    expect(viewModes).toEqual(['enhanced']);
    expect(screen.chrome.pdfMode).toBe('enhanced');
    // Page 3 is in the second chapter.
    expect(body(env.screen)?.textContent).toContain('第二章从第三页开始');
    const document = await openPdf.mock.results.at(-1)!.value;
    document.renderer.render.mockClear();
    await act(async () => screen.switchPdfMode('pdfjs'));
    expect(viewModes).toEqual(['enhanced', 'pdfjs']);
    expect(screen.chrome.pdfMode).toBe('pdfjs');
    const reopened = await openPdf.mock.results.at(-1)!.value;
    expect(reopened.renderer.render.mock.calls.at(-1)?.[0]).toBe(3);
  });

  it('asked for as text, a scan opens as pages and says why', async () => {
    const env = await setup();
    env.transport.respondWith((request) => {
      if (request.url.endsWith('/manifest'))
        return {
          status: 200,
          headers: {},
          json: {
            book: { ...book, format: 'pdf' },
            files: [],
            contentUrl: '',
            coverUrl: null,
            content: {
              kind: 'document',
              total: 1,
              items: [],
              groups: [],
              notice: '这本 PDF 没有文字层（可能是扫描版），已按原版页面打开。',
            },
          },
        };
      if (request.method === 'HEAD')
        return { status: 200, headers: { 'content-length': '1000000', 'accept-ranges': 'bytes' } };
      return { status: 200, headers: {}, json: { progress: null } };
    });
    await act(async () => env.screen.open({ ...book, format: 'pdf' }));
    expect((env.screen as unknown as { chrome: { pdfMode: string } }).chrome.pdfMode).toBe('enhanced');
    expect(body(env.screen)?.querySelector('canvas')).not.toBeNull();
    expect(document.body.textContent).toContain('没有文字层');
  });

  it('opens an explicitly downloaded PDF from cache without requesting its network content', async () => {
    const env = await setup();
    servePdf(env.transport);
    const bytes = new Uint8Array([1, 2, 3]);
    const cache = new PublicationCache(env.platform.kv, env.platform.blobs, publicationScope('http://one.test', 'u1'));
    await cache.putResource(book.id, OFFLINE_FILE, bytes);
    await act(async () => env.screen.open({ ...book, format: 'pdf' }));
    expect(openPdf).toHaveBeenLastCalledWith(bytes, expect.any(AbortSignal));
    expect(env.transport.requests.filter((request) => request.url.endsWith('/content'))).toHaveLength(0);
  });
});

async function click(screen: ReaderScreen, label: string): Promise<void> {
  const button = [...screen.element.querySelectorAll('button')].find(
    (candidate) => candidate.getAttribute('aria-label') === label || candidate.textContent?.trim().endsWith(label),
  );
  expect(button, label).toBeDefined();
  button!.click();
  await Promise.resolve();
}

describe('chapter publication reading', () => {
  it('does not save a temporary opening position while waiting for remote progress', async () => {
    const env = await setup();
    serve(env.transport, content(['a', 'b']));
    const old = {
      bookId: book.id,
      locator: 'r1:0.0000:chapter:b',
      percentage: 0.5,
      chapterTitle: 'b',
      device: 'phone',
      updatedAt: 10,
    };
    await env.offline.setProgress(old);
    let finish!: (value: typeof old) => void;
    vi.spyOn(env.api, 'getProgress').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const opening = env.screen.open(book);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 1700));
    const duringOpen = env.offline.progressFor(book.id);
    finish({ ...old, updatedAt: 20 });
    await opening;
    expect(duringOpen).toEqual(old);
  });

  it.each([
    { localTime: 10, chapter: 'b' },
    { localTime: 30, chapter: 'a' },
  ])('opens the latest position when the local timestamp is $localTime', async ({ localTime, chapter }) => {
    const env = await setup();
    await env.offline.setProgress({
      bookId: book.id,
      locator: 'r1:0.0000:chapter:a',
      percentage: 0,
      chapterTitle: 'a',
      device: 'phone',
      updatedAt: localTime,
    });
    env.transport.respondWith((request) => {
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(content(['a', 'b'])) };
      if (request.url.includes('/assets?'))
        return {
          status: 200,
          headers: {},
          bytes: new TextEncoder().encode(new URL(request.url, 'http://one.test').searchParams.get('ref')!),
        };
      return {
        status: 200,
        headers: {},
        json: {
          progress: {
            bookId: book.id,
            locator: 'r1:0.0000:chapter:b',
            percentage: 0.5,
            chapterTitle: 'b',
            device: 'new phone',
            updatedAt: 20,
          },
        },
      };
    });
    await env.screen.open(book);
    expect(body(env.screen)?.textContent).toContain(`resource:r1:${chapter}`);
  });

  it('flushes the visible chapter before app background sync, without waiting for the reading debounce', async () => {
    const env = await setup();
    serve(env.transport, content(['a', 'b']));
    await env.screen.open(book);
    // Exercise the actual App lifecycle flush and actual ReaderScreen/OfflineStore.
    let savedLocator: string | undefined;
    const sync = {
      flush: vi.fn(async () => {
        const persisted = new OfflineStore(env.platform.kv);
        await persisted.setScope(publicationScope(env.api.baseUrl, 'u1'));
        savedLocator = persisted.current.progress[book.id]?.locator;
      }),
    };
    await App.prototype.flush.call({ reader: env.screen, offline: env.offline, sync } as unknown as App);
    expect(sync.flush).toHaveBeenCalledOnce();
    expect(savedLocator).toContain('chapter:a');
    expect(env.offline.current.progress[book.id]?.locator).toContain('chapter:a');
  });

  it('keeps the local reading position when the progress service is unavailable', async () => {
    const env = await setup();
    serve(env.transport, content(['a', 'b']));
    await env.offline.setProgress({
      bookId: book.id,
      locator: 'r1:0.0000:chapter:b',
      percentage: 0.5,
      chapterTitle: 'b',
      device: 'phone',
      updatedAt: 10,
    });
    vi.spyOn(env.api, 'getProgress').mockRejectedValue(new ApiError('offline', 'offline'));
    await env.screen.open(book);
    expect(body(env.screen)?.textContent).toContain('resource:r1:b');
  });

  it('opens at the place it was asked for (a note from 读书笔记) instead of the saved position', async () => {
    const env = await setup();
    serve(env.transport, content(['a', 'b']));
    await env.offline.setProgress({
      bookId: book.id,
      locator: 'r1:0.0000:chapter:a',
      percentage: 0,
      chapterTitle: 'a',
      device: 'phone',
      updatedAt: 10,
    });
    await env.screen.open(book, 'r1:0.0000:chapter:b');
    expect(body(env.screen)?.textContent).toContain('resource:r1:b');
  });

  it('stays at the saved position, and says why, when the requested place is gone', async () => {
    const env = await setup();
    serve(env.transport, content(['a', 'b']));
    await env.offline.setProgress({
      bookId: book.id,
      locator: 'r1:0.0000:chapter:b',
      percentage: 0.5,
      chapterTitle: 'b',
      device: 'phone',
      updatedAt: 10,
    });
    await env.screen.open(
      book,
      'rt1:' + JSON.stringify({ sectionId: 'chapter:b', start: 0, end: 4, quote: '不在书里', prefix: '', suffix: '' }),
    );
    expect(body(env.screen)?.textContent).toContain('resource:r1:b');
    expect(document.body.textContent).toContain('原文位置已变化');
  });

  it('switches from the contents panel only after chapter selection and preserves the old view on failure', async () => {
    const env = await setup();
    let failSwitch = true;
    env.transport.respondWith((request) => {
      if (request.url.endsWith('/source-options')) return { status: 200, headers: {}, json: { canSwitch: true } };
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(content(['a', 'b'])) };
      if (request.url.endsWith('/alternatives'))
        return {
          status: 200,
          headers: {},
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'event: results\ndata: ' +
                    JSON.stringify({
                      items: [
                        {
                          ref: 'other-book',
                          title: '同一本书',
                          authors: ['作者'],
                          sourceName: '其它书源',
                          latestChapter: '最新章节',
                        },
                      ],
                    }) +
                    '\n\nevent: done\ndata: {}\n\n',
                ),
              );
              controller.close();
            },
          }),
        };
      if (request.url.endsWith('/switch-preview'))
        return { status: 200, headers: {}, json: { chapters: [{ id: 'x', title: '另一个章节' }] } };
      if (request.url.endsWith('/switch-source'))
        return failSwitch
          ? { status: 502, headers: {}, json: { error: { code: 'SOURCE_ERROR', message: '正文获取失败' } } }
          : { status: 200, headers: {}, json: { content: content(['x', 'y'], 'r2'), href: 'chapter:x' } };
      if (request.url.includes('/assets?'))
        return {
          status: 200,
          headers: {},
          bytes: new TextEncoder().encode(new URL(request.url, 'http://test').searchParams.get('ref')!),
        };
      return { status: 200, headers: {}, json: { progress: null } };
    });
    await env.screen.open(book);
    await click(env.screen, '目录');
    await click(env.screen, '切换书源');
    await vi.waitFor(() =>
      expect(env.screen.element.querySelector('.source-switch-card')?.textContent).toContain('其它书源'),
    );
    await click(env.screen, '查看此源目录：其它书源');
    await vi.waitFor(() =>
      expect(env.screen.element.querySelector('section[aria-label="切换书源"] select')).not.toBeNull(),
    );
    const submit = [...env.screen.element.querySelectorAll('button')].find(
      (button) => button.textContent === '确认换源并阅读',
    )!;
    expect(submit.disabled).toBe(true);
    const select = env.screen.element.querySelector<HTMLSelectElement>('section[aria-label="切换书源"] select')!;
    select.value = 'x';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const quality = vi.spyOn(env.api, 'switchQuality');
    quality.mockRejectedValueOnce(new ApiError('bad_request', '空章不能读取', 'EMPTY_CHAPTER', 400));
    await click(env.screen, '检测所选章节 / 重试');
    await vi.waitFor(() => expect(env.screen.element.textContent).toContain('空章不能读取'));
    quality.mockResolvedValueOnce({
      chapterId: 'x',
      title: '另一个章节',
      latestChapter: '末章',
      characters: 100,
      images: 0,
      bytes: 300,
      elapsedMs: 10,
    });
    await click(env.screen, '检测所选章节 / 重试');
    await vi.waitFor(() => expect(env.screen.element.textContent).toContain('100 字符'));
    expect(body(env.screen)?.textContent).toContain('resource:r1:a');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(env.screen.element.querySelector('dialog[aria-label="选择阅读章节"]')?.textContent).not.toContain(
      '100 字符',
    );
    let finish!: (value: {
      chapterId: string;
      title: string;
      latestChapter: string;
      characters: number;
      images: number;
      bytes: number;
      elapsedMs: number;
    }) => void;
    quality.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await click(env.screen, '检测所选章节 / 重试');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(quality.mock.calls.at(-1)?.[3]?.signal?.aborted).toBe(true);
    finish({
      chapterId: 'x',
      title: '迟到结果',
      latestChapter: '末章',
      characters: 999,
      images: 0,
      bytes: 999,
      elapsedMs: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(env.screen.element.querySelector('dialog[aria-label="选择阅读章节"]')?.textContent).not.toContain(
      '999 字符',
    );
    await click(env.screen, '确认换源并阅读');
    await vi.waitFor(() => expect(noticeText()).toContain('正文获取失败'));
    expect(body(env.screen)?.textContent).toContain('resource:r1:a');
    expect(env.screen.element.querySelector('section[aria-label="切换书源"]')?.textContent).toContain('最新章节');
    failSwitch = false;
    await click(env.screen, '确认换源并阅读');
    await vi.waitFor(() => expect(body(env.screen)?.textContent).toContain('resource:r2:x'));
    await vi.waitFor(() => expect(env.offline.current.progress[book.id]?.locator).toContain('chapter:x'));
    expect(noticeText()).toContain('已切换书源');
  });
  it('renders cached rich chapters with images without requesting an external origin, including offline reopening', async () => {
    const kv = new MemoryKv();
    const blobs = new MemoryBlobs();
    const first = await setup(kv, blobs);
    const rich = content(['rich']);
    rich.kind = 'reflowable';
    delete rich.items[0]!.format;
    rich.items[0]!.mediaType = 'text/html; charset=utf-8';
    const html =
      '<h2>插图章节</h2><p>含有<strong>强调</strong>的正文。</p><img alt="插图" src="data:image/png;base64,iVBORw0KGgo=">';
    first.transport.respondWith((request) => {
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(rich) };
      if (request.url.includes('/assets?')) return { status: 200, headers: {}, bytes: new TextEncoder().encode(html) };
      return { status: 200, headers: {}, json: { progress: null } };
    });
    await first.screen.open(book);
    expect(body(first.screen)?.querySelector('strong')?.textContent).toBe('强调');
    expect(body(first.screen)?.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png/);
    first.screen.dispose();
    screens.splice(screens.indexOf(first.screen), 1);
    await first.offline.flush();
    const second = await setup(kv, blobs);
    second.transport.failWith(new ApiError('offline', 'offline'));
    await second.screen.open(book);
    expect(body(second.screen)?.querySelector('h2')?.textContent).toBe('插图章节');
    expect(body(second.screen)?.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png/);
    expect(second.transport.requests.some((request) => request.url.includes('/assets?'))).toBe(false);
  });
  it('re-fetches a chapter cached before its stylesheets were embedded, and keeps it when offline', async () => {
    const kv = new MemoryKv();
    const blobs = new MemoryBlobs();
    const styled = content(['styled']);
    styled.kind = 'reflowable';
    delete styled.items[0]!.format;
    styled.items[0]!.mediaType = 'application/xhtml+xml';
    const ref = styled.items[0]!.resourceRef!;
    const stale =
      '<html><head><link rel="stylesheet" href="/api/v1/books/b/assets?__reader-book-resource__=1&amp;ref=book.css"/></head><body><p>旧的缓存</p></body></html>';
    const cache = new PublicationCache(kv, blobs, publicationScope('http://one.test', 'u1'));
    // Offline first: the stale copy is still the chapter.
    await cache.putResource(book.id, ref, new TextEncoder().encode(stale));
    const offline = await setup(kv, blobs);
    offline.transport.respondWith((request) => {
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(styled) };
      if (request.url.includes('/assets?')) throw new ApiError('offline', 'offline');
      return { status: 200, headers: {}, json: { progress: null } };
    });
    await offline.screen.open(book);
    expect(body(offline.screen)?.textContent).toContain('旧的缓存');
    offline.screen.dispose();
    screens.splice(screens.indexOf(offline.screen), 1);
    // Online: fetched again, rendered with its style, and the cache replaced.
    const online = await setup(kv, blobs);
    online.transport.respondWith((request) => {
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(styled) };
      if (request.url.includes('/assets?'))
        return {
          status: 200,
          headers: {},
          bytes: new TextEncoder().encode(
            '<html><head><style data-href="book.css">p { color: red; }</style></head><body><p>新的正文</p></body></html>',
          ),
        };
      return { status: 200, headers: {}, json: { progress: null } };
    });
    await online.screen.open(book);
    expect(body(online.screen)?.textContent).toContain('新的正文');
    expect(new TextDecoder().decode((await cache.resource(book.id, ref))!)).toContain('<style data-href="book.css">');
  });
  it('ignores delayed chapter callbacks after disposal and an offline account switch', async () => {
    const env = await setup();
    let release!: () => void;
    let started!: () => void;
    const bodyGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bodyStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    env.transport.respondWith(async (request) => {
      if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(content(['a'])) };
      if (request.url.includes('/assets?')) {
        started();
        await bodyGate;
        return { status: 200, headers: {}, bytes: new TextEncoder().encode('delayed private chapter') };
      }
      return { status: 200, headers: {}, json: { progress: null } };
    });
    const opening = env.screen.open(book);
    await bodyStarted;
    env.screen.dispose();
    screens.splice(screens.indexOf(env.screen), 1);
    await env.offline.setScope('other-account');
    release();
    await opening;
    expect(env.offline.current.progress).toEqual({});
    expect(env.screen.element.isConnected).toBe(false);
  });
  it('caches the complete manifest and read text, reopens offline, and renders markup as literal text', async () => {
    const kv = new MemoryKv();
    const blobs = new MemoryBlobs();
    const first = await setup(kv, blobs);
    // Three chapters: opening a also prefetches b, so c is the one never cached.
    serve(first.transport, content(['a', 'b', 'c']));
    await first.screen.open(book);
    expect(body(first.screen)?.textContent).toContain('<script>alert(1)</script>');
    expect(body(first.screen)?.querySelector('script')).toBeNull();
    expect(first.transport.requests.some((request) => /\/(toc|items)$/.test(request.url))).toBe(false);
    first.screen.dispose();
    screens.splice(screens.indexOf(first.screen), 1);
    await first.offline.flush();

    const second = await setup(kv, blobs);
    second.transport.failWith(new ApiError('offline', 'offline'));
    await second.screen.open(book);
    expect(body(second.screen)?.textContent).toContain('resource:r1:a');
    await click(second.screen, '目录');
    expect(second.screen.element.querySelectorAll('.toc-list li')).toHaveLength(3);
    await click(second.screen, '3章节 c');
    await vi.waitFor(() => expect(noticeText()).toContain('这一章尚未缓存'));
    expect(body(second.screen)?.textContent).toContain('resource:r1:a');
    expect(body(second.screen)?.textContent).not.toContain('resource:r1:c');
  });

  it('refreshes by stable href, preserving the chapter after insertion and keeping old content on failure', async () => {
    const { screen, offline, transport } = await setup();
    await offline.setProgress({
      bookId: book.id,
      locator: 'r1:0.2500:chapter:b',
      chapterTitle: '章节 b',
      percentage: 0.6,
      device: 'test',
      updatedAt: Date.now(),
    });
    serve(transport, content(['a', 'b']), content(['new', 'a', 'b'], 'r2'));
    await screen.open(book);
    expect(body(screen)?.textContent).toContain('resource:r1:b');
    await click(screen, '目录');
    await click(screen, '刷新目录');
    await vi.waitFor(() => expect(noticeText()).toContain('新增 1 章'));
    expect(body(screen)?.textContent).toContain('resource:r2:b');
    expect(screen.element.querySelector('[aria-current="true"]')?.closest('li')?.getAttribute('data-section')).toBe(
      'chapter:b',
    );
    expect(screen.element.querySelectorAll('.toc-list li')).toHaveLength(3);

    transport.failWith(new ApiError('server', 'plugin unavailable', 'PLUGIN_DISABLED', 503));
    await click(screen, '刷新目录');
    await vi.waitFor(() => expect(noticeText()).toContain('已保留当前章节'));
    expect(body(screen)?.textContent).toContain('resource:r2:b');
    expect(screen.element.querySelectorAll('.toc-list li')).toHaveLength(3);
  });

  it.each([400, 401, 403, 404])('does not fall back to cached content after an HTTP %i response', async (status) => {
    const env = await setup();
    const cache = new PublicationCache(env.platform.kv, env.platform.blobs, publicationScope(env.api.baseUrl, 'u1'));
    await cache.putManifest(book.id, manifest(content(['a'])));
    await cache.putResource(book.id, 'resource:r1:a', new TextEncoder().encode('private chapter'));
    env.transport.json({ error: { code: 'DENIED', message: 'Denied' } }, status);
    await env.screen.open(book);
    expect(body(env.screen)?.textContent ?? '').not.toContain('private chapter');
    expect(env.transport.requests.some((request) => request.url.includes('/assets?'))).toBe(false);
    if (status === 401) expect(env.onSignedOut).toHaveBeenCalled();
  });

  it('separates cached manifests, chapter bytes and progress between accounts and servers', async () => {
    const kv = new MemoryKv();
    const blobs = new MemoryBlobs();
    const one = new PublicationCache(kv, blobs, publicationScope('http://one.test/', 'u1'));
    await one.putManifest(book.id, manifest(content(['a'])));
    await one.putResource(book.id, 'ref', new TextEncoder().encode('private'));
    for (const [server, user] of [
      ['http://one.test', 'u2'],
      ['http://two.test', 'u1'],
    ]) {
      const other = new PublicationCache(kv, blobs, publicationScope(server!, user!));
      expect(await other.manifest(book.id)).toBeNull();
      expect(await other.resource(book.id, 'ref')).toBeNull();
    }
    const scope = new OfflineStore(kv);
    await scope.setScope(publicationScope('http://one.test', 'u1'));
    await scope.setProgress({
      bookId: book.id,
      locator: 'chapter:a',
      percentage: 0.2,
      chapterTitle: '',
      device: '',
      updatedAt: 1,
    });
    await scope.setScope(publicationScope('http://one.test', 'u2'));
    expect(await scope.getProgress(book.id)).toBeUndefined();
    await scope.setScope(publicationScope('http://one.test', 'u1'));
    expect((await scope.getProgress(book.id))?.locator).toBe('chapter:a');
  });
});

it('refreshes only the current chapter, updates offline cache and preserves text after errors', async () => {
  const env = await setup();
  const value = content(['a']);
  value.sourceName = '示例源';
  value.items[0]!.sourceUrl = 'https://example.test/a';
  let fail = false,
    refreshes = 0;
  env.transport.respondWith((request) => {
    if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest(value) };
    if (request.url.endsWith('/refresh-chapter')) {
      refreshes++;
      return fail
        ? { status: 502, headers: {}, json: { error: { code: 'SOURCE_ERROR', message: 'offline' } } }
        : { status: 200, headers: {}, bytes: new TextEncoder().encode('已更新的章节正文') };
    }
    if (request.url.includes('/assets?'))
      return { status: 200, headers: {}, bytes: new TextEncoder().encode('原来的正文') };
    return { status: 200, headers: {}, json: {} };
  });
  await env.screen.open(book);
  expect(body(env.screen)?.textContent).toContain('原来的正文');
  expect(env.screen.element.querySelector('.reader-source-info')?.textContent).toContain('示例源');
  expect(env.screen.element.querySelector('.reader-source-info a')?.getAttribute('href')).toBe(
    'https://example.test/a',
  );
  await click(env.screen, '刷新当前章节');
  await vi.waitFor(() => expect(body(env.screen)?.textContent).toContain('已更新的章节正文'));
  fail = true;
  await click(env.screen, '刷新当前章节');
  await vi.waitFor(() => expect(noticeText()).toContain('刷新正文失败'));
  expect(body(env.screen)?.textContent).toContain('已更新的章节正文');
  expect(refreshes).toBe(2);
  const cache = new PublicationCache(env.platform.kv, env.platform.blobs, publicationScope(env.api.baseUrl, 'u1'));
  expect(new TextDecoder().decode((await cache.resource(book.id, 'resource:r1:a'))!)).toContain('已更新的章节正文');
});

describe('legacy offline migration', () => {
  it('claims a restored session once and preserves pending progress, notes, deletes and the original backup', async () => {
    const kv = new MemoryKv();
    const legacy = new OfflineStore(kv);
    await legacy.setProgress({
      bookId: 'b',
      locator: 'r1:0.5000:chapter:a',
      percentage: 0.5,
      chapterTitle: '',
      device: '',
      updatedAt: 1,
    });
    await legacy.upsertNotes([
      { id: 'n', bookId: 'b', locator: 'x', type: 'note', text: '待同步', comment: '', color: '', updatedAt: 1 },
    ]);
    await legacy.deleteNote('old');
    const backup = await kv.get('reader.offline.v1');
    const migrated = new OfflineStore(kv);
    await migrated.setScope('server/account-1', { claimLegacy: true });
    expect(migrated.outbox()).toEqual(legacy.outbox());
    expect(await kv.get('reader.offline.v1')).toBe(backup);
    const second = new OfflineStore(kv);
    await second.setScope('server/account-2', { claimLegacy: true });
    expect(second.outbox()).toEqual({ progress: [], notes: [], deletes: [] });
  });

  it('does not give a fresh login legacy data when its session is restored on the next launch', async () => {
    const kv = new MemoryKv();
    await kv.set('reader.offline.v1', JSON.stringify({ progress: { secret: { locator: 'private' } } }));
    const fresh = new OfflineStore(kv);
    await fresh.setScope('new-account');
    const reopened = new OfflineStore(kv);
    await reopened.setScope('new-account', { claimLegacy: true });
    expect(reopened.current.progress).toEqual({});
  });
});

it.each([undefined, null])('opens tools with %s manifest metadata', async (metadata) => {
  const env = await setup();
  const incomplete = manifest(content(['a']));
  (incomplete as unknown as { book?: Book | null | undefined }).book = metadata;
  const cache = new PublicationCache(env.platform.kv, env.platform.blobs, publicationScope(env.api.baseUrl, 'u1'));
  env.transport.respondWith((request) => {
    if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: incomplete };
    if (request.url.includes('/assets?')) return { status: 200, headers: {}, bytes: new TextEncoder().encode('正文') };
    return { status: 200, headers: {}, json: { progress: null } };
  });
  await env.screen.open(book);
  expect(body(env.screen)?.textContent).toContain('正文');
  await click(env.screen, '工具');
  await vi.waitFor(() => expect(env.screen.element.textContent).toContain('搜索全文'));
  await click(env.screen, '笔记');
  expect(env.offline.notesFor(book.id)).toEqual([]);
  await click(env.screen, '添加当前位置书签');
  await vi.waitFor(() => expect(env.offline.notesFor(book.id)).toHaveLength(1));
  expect(env.offline.notesFor(book.id)[0]).toMatchObject({ bookId: book.id, text: book.title, type: 'bookmark' });
  expect((await cache.manifest(book.id))?.book).toEqual(book);
});

it('opens tools, searches the whole book, navigates and returns, and persists a bookmark', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b']));
  await env.screen.open(book);
  await click(env.screen, '工具');
  await vi.waitFor(() => expect(env.screen.element.textContent).toContain('搜索全文'));
  const input = env.screen.element.querySelector<HTMLInputElement>('input[maxlength="200"]')!;
  input.value = '正文';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() =>
    expect(env.screen.element.querySelector<HTMLButtonElement>('form button')?.disabled).toBe(false),
  );
  await click(env.screen, '搜索全文');
  await vi.waitFor(() => expect(env.screen.element.querySelectorAll('.reading-tool-results li')).toHaveLength(2));
  const results = env.screen.element.querySelectorAll<HTMLButtonElement>('.reading-tool-results li button');
  results[1]!.click();
  await vi.waitFor(() => expect(body(env.screen)?.textContent).toContain('resource:r1:b'));
  await vi.waitFor(() => expect(env.screen.element.querySelector('dialog')).toBeNull());
  await click(env.screen, '工具');
  await click(env.screen, '返回原阅读位置');
  await vi.waitFor(() => expect(body(env.screen)?.textContent).toContain('resource:r1:a'));
  await vi.waitFor(() => expect(env.screen.element.querySelector('dialog')).toBeNull());
  await click(env.screen, '工具');
  await click(env.screen, '笔记');
  expect(env.screen.element.querySelector('.reading-note-editor')).toBeNull();
  await click(env.screen, '添加当前位置书签');
  await vi.waitFor(() => expect(env.offline.notesFor(book.id)).toHaveLength(1));
  expect(env.offline.notesFor(book.id)[0]?.type).toBe('bookmark');
  await vi.waitFor(() => expect(env.screen.element.querySelectorAll('.reading-note-list li')).toHaveLength(1));
  await click(env.screen, '编辑');
  await vi.waitFor(() => expect(env.screen.element.querySelector('textarea[aria-label="批注"]')).not.toBeNull());
  const comment = env.screen.element.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注"]')!;
  await act(() => {
    comment.value = '稍后再读';
    comment.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(env.screen, '保存修改');
  await vi.waitFor(() => expect(env.offline.notesFor(book.id)[0]?.comment).toBe('稍后再读'));
  await vi.waitFor(() => expect(env.screen.element.querySelector('.reading-note-editor')).toBeNull());
  await act(() => click(env.screen, '删除笔记'));
  expect(env.offline.notesFor(book.id)).toHaveLength(1);
  await act(() => document.querySelector<HTMLButtonElement>('dialog[role=alertdialog] .sheet-cancel')!.click());
  await vi.waitFor(() => expect(document.querySelector('dialog[role=alertdialog]')).toBeNull());
  expect(env.offline.notesFor(book.id)).toHaveLength(1);
  await act(() => click(env.screen, '删除笔记'));
  await act(() =>
    document.querySelector<HTMLButtonElement>('dialog[role=alertdialog] .sheet-footer .primary')!.click(),
  );
  await vi.waitFor(() => expect(env.offline.notesFor(book.id)).toHaveLength(0));
});

it('keeps saying why a book did not open, and 重试 opens it once the server answers', async () => {
  const env = await setup();
  env.transport.json({ error: { code: 'BROKEN', message: '服务器出错了' } }, 500);
  await env.screen.open(book);
  await vi.waitFor(() =>
    expect(env.screen.element.querySelector('.reader-open-failure')?.textContent).toContain('服务器出错了'),
  );
  serve(env.transport, content(['a']));
  await click(env.screen, '重试');
  await vi.waitFor(() => expect(body(env.screen)?.textContent ?? '').toContain('正文'));
  expect(env.screen.element.querySelector('.reader-open-failure')).toBeNull();
});

it('turns pages from the keyboard without the reader having focused anything first', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b']));
  await env.screen.open(book);
  const turn = vi
    .spyOn(env.screen as unknown as { turnPage(direction: string): Promise<void> }, 'turnPage')
    .mockResolvedValue(undefined);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true }));
  expect(turn.mock.calls.map((call) => call[0])).toEqual(['next', 'previous']);
});

it('answers the single-key commands, and leaves a key with a modifier to the browser', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b']));
  await env.screen.open(book);
  const screen = env.screen as unknown as {
    goToChapter(delta: number): Promise<void>;
    toggleBookmark(): Promise<void>;
    openTools(): void;
  };
  const chapter = vi.spyOn(screen, 'goToChapter').mockResolvedValue(undefined);
  const bookmark = vi.spyOn(screen, 'toggleBookmark').mockResolvedValue(undefined);
  const tools = vi.spyOn(screen, 'openTools').mockImplementation(() => undefined);
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
    });
  await press(']');
  await press('[');
  await press('B');
  await press('f');
  await press('f', { ctrlKey: true });
  expect(chapter.mock.calls.map((call) => call[0])).toEqual([1, -1]);
  expect(bookmark).toHaveBeenCalledTimes(1);
  expect(tools).toHaveBeenCalledTimes(1);
  // T opens the contents; with that sheet open the keys belong to it.
  await press('t');
  await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull());
  await press(']');
  expect(chapter).toHaveBeenCalledTimes(2);
});

it('fetches the next chapter while the current one is read, once', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b', 'c']));
  await env.screen.open(book);
  const assets = () =>
    env.transport.requests
      .filter((request) => request.url.includes('/assets?'))
      .map((request) => new URL(request.url, 'http://test').searchParams.get('ref'));
  await vi.waitFor(() => expect(assets()).toContain('resource:r1:b'));
  expect(assets().filter((ref) => ref === 'resource:r1:b')).toHaveLength(1);
  expect(assets()).not.toContain('resource:r1:c');
});

it('bookmarks the page on screen from the top bar, and the same button removes it', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b']));
  await env.screen.open(book);
  const button = () => env.screen.element.querySelector<HTMLButtonElement>('.reader-bookmark')!;
  expect(button().getAttribute('aria-pressed')).toBe('false');
  await act(async () => {
    button().click();
  });
  await vi.waitFor(() => expect(button().getAttribute('aria-pressed')).toBe('true'));
  expect(env.offline.notesFor(book.id).filter((note) => note.type === 'bookmark')).toHaveLength(1);
  // 读书笔记 says which chapter a note is from.
  expect(env.offline.notesFor(book.id)[0]?.chapterTitle).toBe('章节 a');
  await act(async () => {
    button().click();
  });
  await vi.waitFor(() => expect(button().getAttribute('aria-pressed')).toBe('false'));
  expect(env.offline.notesFor(book.id).filter((note) => note.type === 'bookmark')).toHaveLength(0);
});

it('in scroll mode, pulling on past the end of a chapter opens the next one, and only a pull that starts there', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b']));
  await env.screen.open(book);
  (env.screen as unknown as { settings: { mode: string } }).settings.mode = 'scroll';
  const turn = vi
    .spyOn(env.screen as unknown as { turnPage(direction: string): Promise<void> }, 'turnPage')
    .mockResolvedValue(undefined);
  const host = env.screen.element.querySelector('book-content') as HTMLElement;
  // jsdom lays nothing out: scrollTop 0 of a 0-high flow is both edges at once.
  const touch = (type: string, y: number) => {
    const event = new Event(type, { bubbles: true }) as Event & { touches: unknown[]; changedTouches: unknown[] };
    Object.assign(event, { touches: type === 'touchend' ? [] : [{ clientY: y }], changedTouches: [{ clientY: y }] });
    host.dispatchEvent(event);
  };
  touch('touchstart', 500);
  touch('touchend', 460);
  expect(turn).not.toHaveBeenCalled();
  touch('touchstart', 500);
  touch('touchend', 400);
  expect(turn).toHaveBeenLastCalledWith('next');
  // A trackpad flick is one chapter: the momentum that follows inside the cooldown is not another.
  turn.mockClear();
  for (let i = 0; i < 10; i += 1) host.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
  expect(turn).not.toHaveBeenCalled();
  // Once the cooldown has passed, scrolling on past the end with the wheel turns too.
  const later = performance.now() + 2000;
  const clock = vi.spyOn(performance, 'now').mockReturnValue(later);
  host.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
  host.dispatchEvent(new WheelEvent('wheel', { deltaY: 130, bubbles: true }));
  expect(turn).toHaveBeenCalledTimes(1);
  expect(turn).toHaveBeenLastCalledWith('next');
  clock.mockRestore();
});

it('lists 阅读记录 in 书籍信息 and goes back to a place from it', async () => {
  const env = await setup();
  serve(env.transport, content(['a', 'b']));
  await env.screen.open(book);
  const places = [
    {
      bookId: book.id,
      locator: 'r1:0.0000:chapter:b',
      percentage: 0.9,
      chapterTitle: '章节 b',
      device: 'phone',
      updatedAt: Date.now() - 60_000,
    },
    {
      bookId: book.id,
      locator: 'r1:0.5000:chapter:a',
      percentage: 0.25,
      chapterTitle: '章节 a',
      device: 'tablet',
      updatedAt: Date.now() - 3_600_000,
    },
  ];
  vi.spyOn(env.api, 'progressHistory').mockResolvedValue(places);
  const navigate = vi
    .spyOn(env.screen as unknown as { navigateTool(target: string): Promise<void> }, 'navigateTool')
    .mockResolvedValue(undefined);
  await click(env.screen, '书籍信息');
  await vi.waitFor(() => expect(env.screen.element.querySelectorAll('.reading-history li')).toHaveLength(2));
  expect(env.screen.element.querySelector('.reading-history li small')?.textContent).toContain('90% · phone');
  const older = [...env.screen.element.querySelectorAll<HTMLButtonElement>('.reading-history button')].find((button) =>
    button.textContent?.includes('tablet'),
  )!;
  older.click();
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('r1:0.5000:chapter:a'));
  expect(env.screen.element.querySelector('.reading-history')).toBeNull();
});

it('shows a quiet description placeholder and empty reading history in book info', async () => {
  const env = await setup();
  serve(env.transport, content(['a']));
  await env.screen.open(book);
  vi.spyOn(env.api, 'progressHistory').mockResolvedValue([]);
  await click(env.screen, '书籍信息');
  await vi.waitFor(() =>
    expect(env.screen.element.querySelector('.reading-history')?.textContent).toContain('还没有阅读记录'),
  );
  expect(env.screen.element.querySelector('.book-detail-empty')?.textContent).toBe('暂无简介');
});

it('says 阅读记录 cannot be read offline instead of showing an empty list', async () => {
  const env = await setup();
  serve(env.transport, content(['a']));
  await env.screen.open(book);
  vi.spyOn(env.api, 'progressHistory').mockRejectedValue(new ApiError('offline', 'offline'));
  await click(env.screen, '书籍信息');
  await vi.waitFor(() =>
    expect(env.screen.element.querySelector('.reading-history')?.textContent).toContain('离线时无法读取阅读记录'),
  );
});

describe('chapters spanning several files (#750)', () => {
  // 一章 = c0..c2 (an illustration and the rest of the text), 二章 = c3..c4, then a
  // second window — windows end between chapters — with 三章 = c5..c6 and 四章 = c7.
  const titles = ['一章', '一章', '一章', '二章', '二章', '三章', '三章', '四章'];
  const starts = new Set([0, 3, 5, 7]);
  const groups = [
    { id: 'spine:0', seq: 0, offset: 0, count: 5, title: '一章 – 二章' },
    { id: 'spine:5', seq: 1, offset: 5, count: 3, title: '三章 – 四章' },
  ];
  const windowOf = (group: number): BookContent => ({
    kind: 'reflowable',
    total: titles.length,
    revision: 'r1',
    group,
    groups,
    items: titles
      .map((title, seq) => ({
        id: `c${seq}`,
        seq,
        title,
        href: `xhtml:c${seq}`,
        kind: 'chapter' as const,
        mediaType: 'application/xhtml+xml',
        size: 1000,
        ...(starts.has(seq) ? {} : { continues: true }),
      }))
      .slice(groups[group]!.offset, groups[group]!.offset + groups[group]!.count),
  });
  const epub: Book = { ...book, id: 'epub-750', format: 'epub' };

  async function openEpub() {
    const env = await setup();
    env.transport.respondWith((request) => {
      const url = new URL(request.url, 'http://test');
      if (url.pathname.endsWith('/manifest'))
        return { status: 200, headers: {}, json: { ...manifest(windowOf(0)), book: epub } };
      if (url.pathname.endsWith('/items'))
        return { status: 200, headers: {}, json: windowOf(Number(url.searchParams.get('group') ?? 0)) };
      if (url.pathname.endsWith('/toc'))
        return {
          status: 200,
          headers: {},
          json: {
            toc: [...starts].map((seq) => ({ href: `xhtml:c${seq}`, title: titles[seq], level: 0, spine: seq })),
          },
        };
      if (url.pathname.endsWith('/assets')) {
        const ref = url.searchParams.get('ref') ?? '';
        return {
          status: 200,
          headers: { 'content-type': 'application/xhtml+xml' },
          bytes: new TextEncoder().encode(`<html><body><p class="file">${ref}</p></body></html>`),
        };
      }
      return { status: 200, headers: {}, json: { progress: null } };
    });
    await env.screen.open(epub);
    const onScreen = () => body(env.screen)?.querySelector('.file')?.textContent ?? '';
    await vi.waitFor(() => expect(onScreen()).toBe('xhtml:c0'));
    const button = (label: string) =>
      [...env.screen.element.querySelectorAll<HTMLButtonElement>('button.nav-chapter')].find(
        (item) => item.textContent === label,
      )!;
    const step = async (label: '上一章' | '下一章', expected: string) => {
      await act(async () => button(label).click());
      await vi.waitFor(() => expect(onScreen()).toBe(expected));
    };
    const view = () => (env.screen as unknown as { view: { open(index: number, offset: number): Promise<void> } }).view;
    return { env, onScreen, button, step, view };
  }

  it('下一章 and 上一章 step between contents entries, across windows, never onto a continuing file', async () => {
    const { step, button } = await openEpub();
    expect(button('上一章').disabled).toBe(true);
    await step('下一章', 'xhtml:c3');
    // Into the next window: its first file starts 三章.
    await step('下一章', 'xhtml:c5');
    // Back across the window edge lands on the *first* file of 二章, not its last.
    await step('上一章', 'xhtml:c3');
    await step('上一章', 'xhtml:c0');
    await step('下一章', 'xhtml:c3');
    await step('下一章', 'xhtml:c5');
    await step('下一章', 'xhtml:c7');
    expect(button('下一章').disabled).toBe(true);
  });

  it('from a file inside a chapter, the buttons go to the neighbouring chapters', async () => {
    const { step, button, view, onScreen } = await openEpub();
    // The illustration that continues 一章: still the first chapter.
    await act(async () => view().open(1, 0));
    await vi.waitFor(() => expect(onScreen()).toBe('xhtml:c1'));
    expect(button('上一章').disabled).toBe(true);
    expect(button('下一章').disabled).toBe(false);
    await step('下一章', 'xhtml:c3');
    // The rest of 二章: 上一章 goes back to 一章's start, 下一章 on to 三章.
    await act(async () => view().open(4, 0));
    await vi.waitFor(() => expect(onScreen()).toBe('xhtml:c4'));
    await step('上一章', 'xhtml:c0');
    await act(async () => view().open(4, 0));
    await vi.waitFor(() => expect(onScreen()).toBe('xhtml:c4'));
    await step('下一章', 'xhtml:c5');
  });
});
