// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { findGlossaryRanges, type GlossaryTermRef } from '../src/ui/glossary-marks.ts';
import { ReadingTools, type ReadingToolsProps } from '../src/ui/reading-tools.tsx';
import {
  anchorFor,
  anchorRange,
  findText,
  readingText,
  searchableReading,
  searchableText,
  type TextAnchor,
} from '../src/ui/text-anchor.ts';
import type { Manifest, Note } from '../src/api/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chapter = (html: string) => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
};

describe('ruby annotations in book search', () => {
  const html =
    '<p>今日は<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を読む。' +
    '<ruby>魔<rt>ま</rt></ruby><ruby>法<rt>ほう</rt></ruby>使いの<ruby>魔<rt>ま</rt></ruby><ruby>法</ruby></p>';

  it('finds base text across an annotation and anchors it in full-text offsets', () => {
    const root = chapter(html);
    const hits = findText('s', '章', searchableReading(root.innerHTML), '漢字を');
    expect(hits).toHaveLength(1);
    const hit = hits[0]!;
    expect(hit.excerpt).toBe('今日は漢字を読む。魔法使いの魔法');
    const full = searchableText(root.innerHTML);
    expect(full.slice(hit.anchor.start, hit.anchor.end)).toBe(hit.anchor.quote);
    expect(hit.anchor.quote).toBe('漢字(かんじ)を');
    const range = anchorRange(root, hit.anchor)!;
    expect(readingText(range.cloneContents())).toBe('漢字を');
  });

  it('finds words whose every character carries its own ruby', () => {
    const root = chapter(html);
    const hits = findText('s', '章', searchableReading(root.innerHTML), '魔法');
    expect(hits).toHaveLength(2);
    expect(hits.map((hit) => hit.anchor.quote)).toEqual(['魔ま法', '魔ま法']);
    for (const hit of hits) {
      expect(hit.excerpt).toBe('今日は漢字を読む。魔法使いの魔法');
      expect(readingText(anchorRange(root, hit.anchor)!.cloneContents())).toBe('魔法');
    }
    expect(hits[0]!.anchor).toEqual(anchorFor('s', searchableText(root.innerHTML), 14, 17));
  });

  it('keeps plain text (PDF pages) and annotation-free chapters searchable as before', () => {
    expect(findText('p', '第 1 页', '甲乙丙甲乙', '甲乙').map((hit) => hit.anchor.start)).toEqual([0, 3]);
    const plain = searchableReading('<p>开头词语<b>结尾</b></p>');
    expect(plain.offsets).toBeNull();
    expect(findText('s', '章', plain, '词语结尾')[0]!.anchor).toEqual(anchorFor('s', '开头词语结尾', 2, 6));
  });
});

describe('ruby annotations in glossary marks', () => {
  it('underlines a term whose characters each carry ruby', () => {
    const root = chapter(
      '<p>彼は<ruby>魔<rt>ま</rt></ruby><ruby>法<rt>ほう</rt></ruby>を<ruby>使<rt>つか</rt></ruby>う</p>',
    );
    const term: GlossaryTermRef = { key: 'x:魔法', label: '魔法', category: 'x', needles: ['魔法'] };
    const ranges = findGlossaryRanges(root, [term]);
    expect(ranges).toHaveLength(1);
    expect(readingText(ranges[0]!.range.cloneContents())).toBe('魔法');
    expect(ranges[0]!.range.toString()).toBe('魔ま法');
  });
});

describe('ruby annotations in note quotes', () => {
  it('saves the quote as read from 阅读工具 while the locator keeps the raw anchor', async () => {
    const root = chapter('<p><ruby>漢字<rt>かんじ</rt></ruby>を読む</p>');
    const anchor: TextAnchor = anchorFor('s', searchableText(root.innerHTML), 0, 6);
    expect(anchor.quote).toBe('漢字かんじを');
    const saved: Note[] = [];
    const props = {
      api: {},
      cache: { entries: async () => [], quota: async () => 0, task: async () => null },
      offline: {
        notesFor: () => saved,
        upsertNotes: vi.fn(async (notes: Note[]) => void saved.push(...notes)),
      },
      sync: { schedule: () => undefined },
      manifest: { book: { id: 'b', title: '本', format: 'epub' }, files: [] } as unknown as Manifest,
      selection: anchor,
      readingQuote: (target: TextAnchor) => readingText(anchorRange(root, target)!.cloneContents()),
      locator: '',
      returnLocator: '',
      sections: async function* () {},
      navigate: async () => undefined,
      overrides: { headingPrefix: '', corrections: [] },
      saveOverrides: async () => undefined,
      undoOverrides: async () => undefined,
      previewHeadings: async () => [],
      onNotes: () => undefined,
      onClose: () => undefined,
      previewSpeech: async () => '',
      stopPreview: () => undefined,
    } as unknown as ReadingToolsProps;
    const host = document.createElement('div');
    document.body.append(host);
    const view = createRoot(host);
    await act(async () => view.render(<ReadingTools {...props} />));
    const save = [...host.querySelectorAll('button')].find((button) => button.textContent === '保存高亮')!;
    await act(async () => save.click());
    expect(saved).toHaveLength(1);
    expect(saved[0]!.text).toBe('漢字を');
    expect(saved[0]!.locator).toBe('rt1:' + JSON.stringify(anchor));
    act(() => view.unmount());
    host.remove();
  });
});
