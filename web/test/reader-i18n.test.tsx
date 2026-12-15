// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BookContent } from '../src/api/types.ts';
import { chunkByLength } from '../src/formats/txt.ts';
import { SPEECH_ENGINE_LABELS } from '../src/render/speech.ts';
import { initI18n, setLocalePreference, t } from '../src/shared/i18n/index.ts';
import { AiAssistSheet, keptAnswer } from '../src/ui/ai-assist.tsx';
import { contentNotice } from '../src/ui/reader-screen.tsx';
import { describeShelfAction, SHELF_ACTION_LABELS } from '../src/ui/shelf-membership.ts';
import { TAP_ACTIONS, tapActionLabel } from '../src/ui/tap-zones.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(async () => {
  localStorage.clear();
  await initI18n();
});

const SCANNED = '这本 PDF 没有文字层（可能是扫描版），已按原版页面打开。';
const content = (extra: Partial<BookContent> & { noticeCode?: string }): BookContent & { noticeCode?: string } => ({
  kind: 'paged',
  total: 1,
  groups: [],
  items: [],
  ...extra,
});

describe('the scanned-PDF notice', () => {
  it('is worded by the client from noticeCode, in the interface language', async () => {
    const scanned = content({ notice: SCANNED, noticeCode: 'PDF_SCANNED_FALLBACK' });
    expect(contentNotice(scanned)).toBe(SCANNED);
    await setLocalePreference('en');
    expect(contentNotice(scanned)).toBe(
      'This PDF has no text layer (it may be a scan), so it opened as original pages.',
    );
  });

  it("falls back to the server's notice without a code it knows, and says nothing without one", async () => {
    await setLocalePreference('en');
    expect(contentNotice(content({ notice: '旧服务端的提示' }))).toBe('旧服务端的提示');
    expect(contentNotice(content({ notice: 'later notice', noticeCode: 'SOMETHING_NEW' }))).toBe('later notice');
    expect(contentNotice(content({}))).toBe('');
    expect(contentNotice(null)).toBe('');
  });
});

describe('reader wording in English', () => {
  it('names tap actions, speech engines and shelf actions in the current language', async () => {
    expect(tapActionLabel('next')).toBe('下一页');
    expect(SPEECH_ENGINE_LABELS.http).toBe('HTTP 朗读');
    expect(describeShelfAction('add', { applied: 2, failed: [{ path: 'a', reason: 'x' }] })).toBe(
      '加入书架 2 本，跳过 1 项',
    );
    await setLocalePreference('en');
    expect(tapActionLabel('next')).toBe('Next page');
    expect(TAP_ACTIONS.find((item) => item.value === 'menu')?.label).toBe('Menu');
    expect(Object.keys(SPEECH_ENGINE_LABELS).sort()).toEqual(['http', 'native', 'system']);
    expect(SPEECH_ENGINE_LABELS.system).toBe('System voice (browser)');
    expect(SHELF_ACTION_LABELS.hide).toBe('Remove from shelf');
    expect(describeShelfAction('add', { applied: 1 })).toBe('Add to shelf: 1 book');
    expect(describeShelfAction('remove', { applied: 0, failed: [{ path: 'a', reason: 'x' }] })).toBe(
      'Remove from shelf failed: 1 item is not a library book',
    );
  });

  it('labels generated TXT sections and kept AI answers', async () => {
    await setLocalePreference('en');
    expect(chunkByLength('no headings here\n\n'.repeat(10), 50)[1]?.label).toBe('Part 2');
    expect(keptAnswer('ask', 'Who?', 'Him.')).toBe('Q: Who?\nHim.');
    expect(keptAnswer('translate', '', 'Hi')).toBe('AI translation\nHi');
  });
});

describe('the AI assistant sheet', () => {
  let host: HTMLElement, root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const buttons = () => [...host.querySelectorAll('button')].map((button) => button.textContent);

  it('switches language in place while open', async () => {
    act(() => root.render(<AiAssistSheet quote="To be" ask={async () => ''} onClose={() => undefined} />));
    expect(buttons()).toEqual(expect.arrayContaining(['翻译', '解释', '提问']));
    await act(async () => setLocalePreference('en'));
    expect(buttons()).toEqual(expect.arrayContaining(['Translate', 'Explain', 'Ask']));
    expect(document.body.textContent).toContain('Answers may be wrong.');
  });
});

describe('counts in English', () => {
  it('say one and many correctly, and keep the Chinese sentences as they were', async () => {
    const status = (scanned: number, total: number, hits: number) =>
      t('reader.tools.search.status', {
        mode: t('reader.tools.search.mode.server'),
        scanned: total
          ? t('reader.tools.search.scannedOf', { scanned, count: total })
          : t('reader.tools.search.scanned', { count: scanned }),
        found: t('reader.tools.search.found', { count: hits }),
      });
    const details = (characters: number, images: number) =>
      t('reader.chrome.checkDetails', {
        characters: t('reader.chrome.characters', { count: characters }),
        images: t('reader.chrome.images', { count: images }),
        size: '1.0',
        ms: 5,
      });
    expect(status(3, 10, 5)).toBe('服务端搜索 · 已扫描 3 / 10 章，找到 5 处');
    expect(details(1200, 3)).toBe('1200 字符 · 3 张图片 · 1.0 KiB · 5 ms');
    expect(t('reader.tools.toc.previewCount', { count: 1, shown: 100 })).toBe('识别 1 个章节，展示前 100 项');
    await setLocalePreference('en');
    expect(status(1, 0, 1)).toBe('Server search · 1 chapter scanned, 1 match');
    expect(status(3, 10, 5)).toBe('Server search · 3 / 10 chapters scanned, 5 matches');
    expect(details(1, 1)).toBe('1 character · 1 image · 1.0 KiB · 5 ms');
    expect(details(2, 0)).toBe('2 characters · 0 images · 1.0 KiB · 5 ms');
    expect(t('reader.tools.toc.previewCount', { count: 1, shown: 100 })).toBe('1 chapter found');
    expect(t('reader.tools.toc.previewCount', { count: 120, shown: 100 })).toBe(
      '120 chapters found; showing the first 100',
    );
    expect(t('reader.chrome.checkedQuality', { characters: t('reader.chrome.characters', { count: 1 }), ms: 9 })).toBe(
      '1 character · 9 ms',
    );
  });
});
