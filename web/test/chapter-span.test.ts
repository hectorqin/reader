// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReaderView, type ViewSettings } from '../src/ui/reader-view.ts';
import type { BookDoc, Section } from '../src/formats/types.ts';
import { chapterSpan, locateSpanPage, pagesPerByte, spanPageCounts } from '../src/ui/chapter-span.ts';
import { loadBook } from '../src/formats/index.ts';
import { createStagedDoc } from '../src/formats/windowed.ts';
import { makeEpub } from './helpers/fixtures.ts';

/**
 * #750: an EPUB chapter split over several files — the text, a full-page
 * illustration, the rest of the text — while the table of contents names only the
 * first. The reader must keep the chapter's name and count its pages as one run.
 */

beforeAll(() => {
  if (!URL.createObjectURL) Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:stub', writable: true });
  if (!URL.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, writable: true });
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

describe('chapter span arithmetic', () => {
  const sections = [
    { id: 'cover' },
    { id: 'p1', size: 1000 },
    { id: 'p2', size: 100, continues: true },
    { id: 'p3', size: 2000, continues: true },
    { id: 'p9', size: 500 },
  ];

  it('runs from the named file to the last file continuing it', () => {
    expect(chapterSpan(sections, 0)).toEqual({ start: 0, end: 0 });
    expect(chapterSpan(sections, 1)).toEqual({ start: 1, end: 3 });
    expect(chapterSpan(sections, 2)).toEqual({ start: 1, end: 3 });
    expect(chapterSpan(sections, 3)).toEqual({ start: 1, end: 3 });
    expect(chapterSpan(sections, 4)).toEqual({ start: 4, end: 4 });
  });

  it('estimates files not laid out from their size, at least one page each', () => {
    const rate = pagesPerByte([{ pages: 3, size: 1000 }]);
    expect(rate).toBeCloseTo(0.003);
    expect(spanPageCounts(sections, { start: 1, end: 3 }, (id) => (id === 'p1' ? 3 : undefined), rate)).toEqual([
      3, 1, 6,
    ]);
    // A measurement wins over the estimate.
    expect(spanPageCounts(sections, { start: 1, end: 3 }, (id) => ({ p1: 3, p3: 4 })[id], rate)).toEqual([3, 1, 4]);
    // Nothing to estimate from: one page each until measured.
    expect(spanPageCounts(sections, { start: 1, end: 3 }, () => undefined, null)).toEqual([1, 1, 1]);
  });

  it('pools the rate so a picture page does not inflate the text after it', () => {
    expect(
      pagesPerByte([
        { pages: 1, size: 100 },
        { pages: 9, size: 3000 },
      ]),
    ).toBeCloseTo(9 / 3000);
    expect(
      pagesPerByte([
        { pages: 3, size: 1000 },
        { pages: 9, size: 2000 },
      ]),
    ).toBeCloseTo(12 / 3000);
    expect(pagesPerByte([{ pages: 1, size: 100 }])).toBeNull();
    // A two-page picture file is still not text.
    expect(
      pagesPerByte([
        { pages: 2, size: 200 },
        { pages: 3, size: 1000 },
      ]),
    ).toBeCloseTo(3 / 1000);
    expect(pagesPerByte([{ pages: 2 }])).toBeNull();
  });

  it('locates a chapter page in its file', () => {
    expect(locateSpanPage([3, 1, 6], 0)).toEqual({ file: 0, page: 0 });
    expect(locateSpanPage([3, 1, 6], 3)).toEqual({ file: 1, page: 0 });
    expect(locateSpanPage([3, 1, 6], 5)).toEqual({ file: 2, page: 1 });
    expect(locateSpanPage([3, 1, 6], 99)).toEqual({ file: 2, page: 5 });
    expect(locateSpanPage([3, 1, 6], -2)).toEqual({ file: 0, page: 0 });
  });
});

describe('chapter names', () => {
  it('a file without a contents entry keeps the chapter it continues (offline EPUB)', async () => {
    const bytes = await makeEpub({
      chapters: [
        { id: 'cover', href: 'cover-page.xhtml', title: '封面' },
        { id: 'p1', href: 'p-001.xhtml', title: '一章' },
        { id: 'p2', href: 'p-002.xhtml', title: '插图' },
        { id: 'p3', href: 'p-003.xhtml', title: '续文' },
        { id: 'p9', href: 'p-009.xhtml', title: '二章' },
      ],
      toc: [
        { href: 'p-001.xhtml#toc-001', label: '一章' },
        { href: 'p-009.xhtml#toc-002', label: '二章' },
      ],
    });
    const { doc } = await loadBook({ bytes, fileName: 'book.epub' } as Parameters<typeof loadBook>[0]);
    expect(doc.sections.map((section) => section.label)).toEqual(['封面', '一章', '一章', '一章', '二章']);
    expect(doc.sections.map((section) => section.continues === true)).toEqual([false, false, true, true, false]);
    expect(doc.sections.every((section) => (section.size ?? 0) > 0)).toBe(true);
    // The contents still list each chapter once.
    expect(doc.toc.map((entry) => entry.label)).toEqual(['一章', '二章']);
  });

  it('carries the server manifest flag and size into the staged sections', () => {
    const items = [
      {
        id: 'a',
        seq: 0,
        title: '一章',
        kind: 'chapter' as const,
        mediaType: 'application/xhtml+xml',
        href: 'xhtml:a',
        size: 900,
      },
      {
        id: 'b',
        seq: 1,
        title: '一章',
        kind: 'chapter' as const,
        mediaType: 'application/xhtml+xml',
        href: 'xhtml:b',
        size: 80,
        continues: true,
      },
    ];
    const doc = createStagedDoc({
      kind: 'reflowable',
      toc: [],
      content: { kind: 'reflowable', total: 2, groups: [{ id: 'g', seq: 0, title: 'x', count: 2, offset: 0 }], items },
      loader: { read: async () => ({ html: '<p>x</p>' }) },
    });
    expect(doc.sections.map((section) => [section.label, section.continues === true, section.size])).toEqual([
      ['一章', false, 900],
      ['一章', true, 80],
    ]);
  });
});

/**
 * A stage whose extent depends on the file in it, read from the rendered body the
 * way a browser's layout would: each file declares how many screens it is.
 */
function layOut(view: ReaderView, mode: 'scroll' | 'paged'): void {
  const SCREEN = 800;
  const WIDTH = 400;
  const host = view.elementHost;
  const screens = () => Number(host.flow.querySelector('[data-screens]')?.getAttribute('data-screens') ?? 1);
  const element = mode === 'paged' ? host.flow : host;
  const state = { top: 0, left: 0 };
  const scrollHeight = () => (mode === 'paged' ? SCREEN : SCREEN * screens());
  const scrollWidth = () => (mode === 'paged' ? WIDTH * screens() : WIDTH);
  for (const target of new Set<HTMLElement>([host, host.flow])) {
    Object.defineProperty(target, 'clientHeight', { get: () => SCREEN, configurable: true });
    Object.defineProperty(target, 'clientWidth', { get: () => WIDTH, configurable: true });
  }
  Object.defineProperty(element, 'scrollHeight', { get: scrollHeight, configurable: true });
  Object.defineProperty(element, 'scrollWidth', { get: scrollWidth, configurable: true });
  Object.defineProperty(element, 'scrollTop', {
    get: () => Math.round(state.top),
    set: (value: number) => {
      state.top = Math.min(Math.max(0, value), Math.max(0, scrollHeight() - SCREEN));
    },
    configurable: true,
  });
  Object.defineProperty(element, 'scrollLeft', {
    get: () => Math.round(state.left),
    set: (value: number) => {
      state.left = Math.min(Math.max(0, value), Math.max(0, scrollWidth() - WIDTH));
    },
    configurable: true,
  });
}

function section(id: string, label: string, screens: number, size: number, continues = false): Section {
  return {
    id,
    label,
    depth: 0,
    html: `<div data-screens="${screens}"><p>${id}</p></div>`,
    size,
    ...(continues ? { continues: true } : {}),
  };
}

/** The #750 sample: 一章 is p-001 (3 screens), p-002 (a picture, 1), p-003 (6); 二章 is p-009 (2). */
function sampleDoc(): BookDoc {
  return {
    format: 'epub',
    layout: 'reflowable',
    render: 'reflowable',
    direction: 'ltr',
    sections: [
      section('p-001.xhtml', '一章', 3, 1000),
      section('p-002.xhtml', '一章', 1, 100, true),
      section('p-003.xhtml', '一章', 6, 2000, true),
      section('p-009.xhtml', '二章', 2, 700),
    ],
    toc: [],
    styles: [],
    resources: new Map(),
    orderedByBook: true,
  };
}

describe.each(['scroll', 'paged'] as const)('chapter pages across files, %s mode', (mode) => {
  let container: HTMLDivElement;
  let view: ReaderView;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    view = new ReaderView({ container, doc: sampleDoc() });
    const settings: Partial<ViewSettings> = { mode };
    view.applySettings(settings);
    layOut(view, mode);
  });

  it('counts on across the picture and the rest of the text, and restarts at the next chapter', async () => {
    await view.open(0, 0);
    const seen: string[] = [];
    for (let turn = 0; turn < 12; turn++) {
      const position = view.position();
      seen.push(`${position.chapterTitle} ${position.pageInChapter}/${position.chapterPages}`);
      await view.next();
    }
    expect(seen).toEqual([
      // Before the later files are laid out, their counts are estimates from size.
      '一章 1/10',
      '一章 2/10',
      '一章 3/10',
      '一章 4/10',
      '一章 5/10',
      '一章 6/10',
      '一章 7/10',
      '一章 8/10',
      '一章 9/10',
      '一章 10/10',
      '二章 1/2',
      '二章 2/2',
    ]);
    // Going back the counts are measured, and still continuous.
    await view.previous();
    await view.previous();
    expect(view.position().pageInChapter).toBe(10);
    expect(view.position().chapterPages).toBe(10);
  });

  it('replaces an estimate with the measurement once the file is laid out', async () => {
    const doc = sampleDoc();
    // p-003 is twice as dense as its size suggests: estimated 6, measured 3.
    doc.sections[2]!.html = '<div data-screens="3"><p>p-003</p></div>';
    view.dispose();
    view = new ReaderView({ container, doc });
    view.applySettings({ mode });
    layOut(view, mode);
    await view.open(0, 0);
    expect(view.position().chapterPages).toBe(10);
    await view.open(2, 0);
    expect(view.position()).toMatchObject({ pageInChapter: 5, chapterPages: 7, chapterTitle: '一章' });
  });

  it('scrubs to a page in another file of the chapter by opening that file', async () => {
    await view.open(0, 0);
    await view.seekPageInChapter(5);
    expect(view.currentSectionIndex()).toBe(2);
    expect(view.position()).toMatchObject({ pageInChapter: 6, chapterPages: 10 });
    await view.seekPageInChapter(3);
    expect(view.currentSectionIndex()).toBe(1);
    expect(view.position().pageInChapter).toBe(4);
    await view.seekPageInChapter(1);
    expect(view.currentSectionIndex()).toBe(0);
    expect(view.position().pageInChapter).toBe(2);
    // Past the end stays in the chapter.
    await view.seekPageInChapter(99);
    expect(view.currentSectionIndex()).toBe(2);
    expect(view.position().pageInChapter).toBe(10);
  });

  it('forgets measured counts when the typography or the stage changes', async () => {
    const doc = sampleDoc();
    // p-003 measures 3 screens, while its size estimates 6.
    doc.sections[2]!.html = '<div data-screens="3"><p>p-003</p></div>';
    view.dispose();
    view = new ReaderView({ container, doc });
    view.applySettings({ mode });
    layOut(view, mode);
    await view.open(2, 0);
    await view.open(0, 0);
    expect(view.position().chapterPages).toBe(7);
    // Laid out at another size, the remembered 3 no longer holds: back to the estimate.
    view.applySettings({ fontScale: 1.5 });
    expect(view.position().chapterPages).toBe(10);

    await view.open(2, 0);
    await view.open(0, 0);
    expect(view.position().chapterPages).toBe(7);
    // A theme is paint, not layout: the measurement stands.
    view.applySettings({ theme: 'dark' });
    expect(view.position().chapterPages).toBe(7);
    // A different stage size (a rotation) is a different layout.
    Object.defineProperty(container, 'clientWidth', { get: () => 700, configurable: true });
    expect(view.position().chapterPages).toBe(10);
  });
});

describe.each(['scroll', 'paged'] as const)('one scrub settles on the page asked for, %s mode', (mode) => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
  });

  function viewOf(files: Array<[screens: number, size: number]>): ReaderView {
    const doc = sampleDoc();
    doc.sections = files.map(([screens, size], index) => section(`f${index}.xhtml`, '一章', screens, size, index > 0));
    const view = new ReaderView({ container, doc });
    view.applySettings({ mode });
    layOut(view, mode);
    return view;
  }

  it('when a file it passes is shorter than estimated', async () => {
    // Estimated [3, 10, 10]; the middle file is really 2 pages, so page 9 is in the last file.
    const view = viewOf([
      [3, 1000],
      [2, 3300],
      [10, 3300],
    ]);
    await view.open(0, 0);
    expect(view.position().chapterPages).toBe(23);
    await view.seekPageInChapter(8);
    expect(view.currentSectionIndex()).toBe(2);
    expect(view.position()).toMatchObject({ pageInChapter: 9, chapterPages: 15 });
  });

  it('when a file it lands in turns out longer than estimated, moving the target back', async () => {
    // Estimated [3, 6, 3] from the first file; the last file is really 12 pages, which
    // doubles the rate, so the middle file is re-estimated at 15 and page 10 is in it.
    const view = viewOf([
      [3, 3000],
      [15, 6000],
      [12, 3000],
    ]);
    await view.open(0, 0);
    expect(view.position().chapterPages).toBe(12);
    await view.seekPageInChapter(9);
    expect(view.currentSectionIndex()).toBe(1);
    expect(view.position()).toMatchObject({ pageInChapter: 10, chapterPages: 30 });
  });
});

describe('a chapter in a window of a staged book', () => {
  it('pages on from the fortieth file through the end of its chapter, with whole-book bounds', async () => {
    // The server's window holds the whole chapter (files 39..42) rather than ending at 40.
    const items = Array.from({ length: 43 }, (_v, seq) => ({
      id: `c${seq}`,
      seq,
      title: seq >= 39 ? '章 39' : `章 ${seq}`,
      kind: 'chapter' as const,
      mediaType: 'application/xhtml+xml',
      href: `xhtml:c${seq}`,
      size: 1000,
      ...(seq > 39 ? { continues: true } : {}),
    }));
    const doc = createStagedDoc({
      kind: 'reflowable',
      toc: [],
      content: {
        kind: 'reflowable',
        total: 45,
        group: 0,
        groups: [
          { id: 'spine:0', seq: 0, title: 'a', count: 43, offset: 0 },
          { id: 'spine:43', seq: 1, title: 'b', count: 2, offset: 43 },
        ],
        items,
      },
      loader: { read: async () => ({ html: '<div data-screens="2"><p>x</p></div>' }) },
    });
    (doc as BookDoc & { staged?: unknown }).staged = doc;
    const container = document.createElement('div');
    document.body.append(container);
    const view = new ReaderView({ container, doc });
    view.applySettings({ mode: 'paged' });
    layOut(view, 'paged');
    await view.open(39, 0);
    const seen: string[] = [];
    for (let turn = 0; turn < 8; turn++) {
      const position = view.position();
      seen.push(`${position.chapterPosition}:${position.pageInChapter}/${position.chapterPages}`);
      expect([position.chapterStart, position.chapterEnd]).toEqual([39, 42]);
      await view.next();
    }
    expect(seen).toEqual(['39:1/8', '39:2/8', '40:3/8', '40:4/8', '41:5/8', '41:6/8', '42:7/8', '42:8/8']);
  });
});
