// @vitest-environment jsdom
/**
 * Switching the interface language with a book open: the chrome is reworded in
 * place — including labels the client generated while parsing the book and the
 * reason a book did not open — while the stage and the book's shadow tree stay.
 */
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { act } from 'react';
import JSZip from 'jszip';
import { ReaderApi } from '../src/api/client.ts';
import type { Book, Manifest, Session } from '../src/api/types.ts';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';
import { OfflineStore } from '../src/store/offline.ts';
import { publicationScope } from '../src/store/publications.ts';
import { DEFAULT_APP_SETTINGS } from '../src/store/settings.ts';
import { ReaderScreen } from '../src/ui/reader-screen.tsx';
import type { SyncEngine } from '../src/core/sync.ts';
import { FakeTransport, MemoryBlobs, MemoryKv, makePlatform } from './helpers/env.ts';

const book: Book = {
  id: 'txt-1',
  title: '无标题文本',
  author: '',
  publisher: '',
  language: 'zh',
  isbn: '',
  description: '',
  series: '',
  seriesIndex: null,
  tags: [],
  pubdate: '',
  format: 'txt',
  coverUrl: null,
  fileSize: 0,
  pageCount: null,
  source: '',
  manualFields: [],
  updatedAt: 1,
};
const session: Session = {
  user: { id: 'u1', username: 'one', displayName: 'one', role: 'member', createdAt: 0 },
  accessToken: 'access',
  accessTokenExpiresAt: 9e15,
  refreshToken: 'refresh',
  refreshTokenExpiresAt: 9e15,
};
// No headings and longer than one 40 000-character chunk: the client splits it into generated parts.
const TEXT = ('没有章节标题的一段文字。'.repeat(10) + '\n\n').repeat(400);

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
afterEach(async () => {
  for (const screen of screens.splice(0)) screen.dispose();
  document.body.replaceChildren();
  localStorage.clear();
  await initI18n();
});

async function setup() {
  const transport = new FakeTransport();
  const platform = makePlatform(transport, new MemoryKv(), new MemoryBlobs());
  const api = new ReaderApi(platform, {
    async load() {
      return session;
    },
    async save() {},
    async clear() {},
  });
  api.setBaseUrl('http://one.test');
  await api.restore();
  const offline = new OfflineStore(new MemoryKv());
  await offline.setScope(publicationScope('http://one.test', 'u1'));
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
    onSignedOut: vi.fn(),
  });
  screens.push(screen);
  document.body.append(screen.element);
  return { screen, transport };
}

const tocLabels = (screen: ReaderScreen) =>
  [...screen.element.querySelectorAll('.toc-label')].map((label) => label.textContent);

it('rewords generated contents labels on a language switch, keeping the stage and the book', async () => {
  const { screen, transport } = await setup();
  const manifest: Manifest = {
    book,
    contentUrl: '',
    coverUrl: null,
    files: [{ rel_path: 'books/plain.txt', size: 0, missing: 0 }],
  };
  transport.respondWith((request) => {
    if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest };
    if (request.url.endsWith('/content')) return { status: 200, headers: {}, bytes: new TextEncoder().encode(TEXT) };
    if (request.url.includes('/progress')) return { status: 200, headers: {}, json: { progress: null } };
    return { status: 200, headers: {}, json: {} };
  });
  await screen.open(book);
  const stage = screen.element.querySelector('.stage');
  await vi.waitFor(() => expect(stage?.querySelector('book-content')?.shadowRoot).toBeTruthy());
  const shadow = stage!.querySelector('book-content')!.shadowRoot;
  const toc = [...screen.element.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '目录');
  await act(async () => toc!.click());
  await vi.waitFor(() => expect(tocLabels(screen).slice(0, 2)).toEqual(['第 1 段', '第 2 段']));
  expect(screen.element.querySelector('.reader-book-heading span')?.textContent).toBe('第 1 段');

  await act(async () => setLocalePreference('en'));
  expect(tocLabels(screen).slice(0, 2)).toEqual(['Part 1', 'Part 2']);
  expect(screen.element.querySelector('.reader-book-heading span')?.textContent).toBe('Part 1');
  expect(screen.element.querySelector('.stage')).toBe(stage);
  expect(stage!.querySelector('book-content')!.shadowRoot).toBe(shadow);
});

it('rewords why a book did not open on a language switch', async () => {
  const { screen, transport } = await setup();
  transport.failWith(new TypeError('fetch failed'));
  await screen.open(book);
  const failure = () => screen.element.querySelector('.reader-open-failure')?.textContent ?? '';
  await vi.waitFor(() => expect(failure()).toContain('这本书还没有下载，连上服务端后可读'));
  await act(async () => setLocalePreference('en'));
  expect(failure()).toContain("This book isn't downloaded. It can be read once connected");
  expect(failure()).toContain("Can't open this book");
});

it('rewords a failure the client found in the file itself, such as an EPUB without its package', async () => {
  const { screen, transport } = await setup();
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const epub: Book = { ...book, id: 'epub-1', format: 'epub' };
  const manifest: Manifest = {
    book: epub,
    contentUrl: '',
    coverUrl: null,
    files: [{ rel_path: 'books/broken.epub', size: bytes.byteLength, missing: 0 }],
  };
  transport.respondWith((request) => {
    if (request.url.endsWith('/manifest')) return { status: 200, headers: {}, json: manifest };
    if (request.url.endsWith('/content')) return { status: 200, headers: {}, bytes };
    return { status: 200, headers: {}, json: {} };
  });
  await screen.open(epub);
  const failure = () => screen.element.querySelector('.reader-open-failure')?.textContent ?? '';
  await vi.waitFor(() => expect(failure()).toContain('EPUB 缺少 OPF 包文档'));
  await act(async () => setLocalePreference('en'));
  expect(failure()).toContain('This EPUB has no OPF package document');
  expect(failure()).not.toContain('缺少');
});
