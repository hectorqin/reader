import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  searchBookPage,
  htmlSearchText,
  htmlSearchSource,
  plainSearchText,
  correctedSearchSource,
  readableText,
  sectionReadableText,
} from '../src/services/book-search.ts';
import type { Manifest } from '../src/indexer/formats/registry.ts';
const overrides = { version: 0, corrections: [], headingPrefix: '' };
const manifest: Manifest = {
  kind: 'text',
  revision: 'one',
  total: 3,
  groups: [],
  items: [0, 1, 2].map((seq) => ({
    id: String(seq),
    seq,
    title: '章节' + seq,
    href: 'chapter:' + seq,
    kind: 'chapter',
    mediaType: 'text/html',
  })),
};
test('server search returns bounded pages, decoded text anchors, and excludes scripts', async () => {
  const load = async () => ({
    data: Buffer.from('<head><title>不应命中</title></head><body><p>甲&amp;乙目标丙</p><script>目标</script></body>'),
    contentType: 'text/html',
  });
  const one = await searchBookPage(manifest, '目标', undefined, overrides, load, AbortSignal.timeout(3000), 1);
  assert.equal(one.hits.length, 1);
  assert.equal(one.scanned, 1);
  assert.equal(one.hits[0]?.anchor.start, 3);
  assert.equal(one.hits[0]?.anchor.prefix, '甲&乙');
  assert.ok(one.nextCursor);
  const two = await searchBookPage(manifest, '目标', one.nextCursor, overrides, load, AbortSignal.timeout(3000), 2);
  assert.equal(two.hits.length, 2);
  assert.equal(two.scanned, 3);
  assert.equal(two.nextCursor, undefined);
  await assert.rejects(
    searchBookPage(
      { ...manifest, revision: 'changed' },
      '目标',
      one.nextCursor,
      overrides,
      load,
      AbortSignal.timeout(3000),
    ),
    /已变化/,
  );
  assert.equal(htmlSearchText('<p>文本</p><style>secret</style><noscript>secret</noscript>'), '文本');
});
test('chapter failures, cancellation, personal corrections and match limits remain explicit', async () => {
  const loaded: string[] = [];
  const result = await searchBookPage(
    manifest,
    '新内容',
    undefined,
    {
      ...overrides,
      corrections: [
        {
          id: 'c',
          anchor: { sectionId: 'chapter:0', start: 0, end: 3, quote: '旧内容', prefix: '', suffix: '' },
          replacement: '新内容',
        },
      ],
    },
    async (item) => {
      loaded.push(item.href);
      if (item.seq === 1) throw Error('private upstream details');
      return { data: Buffer.from('<p>旧内容</p>'), contentType: 'text/html' };
    },
    AbortSignal.timeout(3000),
  );
  assert.equal(result.hits.length, 1);
  assert.deepEqual(result.failures, [{ title: '章节1', code: 'CHAPTER_UNAVAILABLE' }]);
  assert.equal(loaded.length, 3);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    searchBookPage(
      manifest,
      'a',
      undefined,
      overrides,
      async () => {
        throw Error('must not run');
      },
      abort.signal,
    ),
    { name: 'AbortError' },
  );
  const capped = await searchBookPage(
    manifest,
    '字',
    undefined,
    overrides,
    async () => ({ data: Buffer.from('字'.repeat(1000)), contentType: 'text/plain' }),
    AbortSignal.timeout(3000),
  );
  assert.equal(capped.hits.length, 200);
  assert.equal(capped.limited, true);
  assert.equal(capped.nextCursor, undefined);
  assert.equal(plainSearchText('第一章 测试\n\n  正文。\n  下一段。'), '\n第一章 测试\n正文。\n下一段。\n\n');
});
test('ruby annotations stay in the anchor coordinates but are ignored for matching and excerpts', async () => {
  const html =
    '<p>漢字<rt>かんじ</rt>を<ruby>魔<rt>ま</rt></ruby><ruby>法<rp>(</rp><rt>ほう</rt><rp>)</rp></ruby>使い</p>';
  const source = htmlSearchSource(html);
  // Full text keeps annotation characters so client anchors (all DOM text nodes) still line up.
  assert.equal(source.text, '漢字かんじを魔ま法(ほう)使い');
  assert.equal(htmlSearchText(html), source.text);
  assert.deepEqual(source.ruby, [
    [2, 5],
    [7, 8],
    [9, 13],
  ]);
  assert.equal(readableText(source), '漢字を魔法使い');
  const load = async () => ({ data: Buffer.from(html), contentType: 'text/html' });
  const single = { ...manifest, items: manifest.items.slice(0, 1), total: 1 };
  const result = await searchBookPage(single, '魔法使', undefined, overrides, load, AbortSignal.timeout(3000));
  assert.equal(result.hits.length, 1);
  const hit = result.hits[0]!;
  assert.equal(hit.anchor.start, 6);
  assert.equal(hit.anchor.end, 14);
  assert.equal(hit.anchor.quote, '魔ま法(ほう)使');
  assert.equal(hit.anchor.prefix, '漢字かんじを');
  assert.equal(hit.anchor.suffix, 'い');
  assert.equal(source.text.slice(hit.anchor.start, hit.anchor.end), hit.anchor.quote);
  assert.equal(hit.excerpt, '漢字を魔法使い');
  assert.equal(
    (await searchBookPage(single, 'かんじ', undefined, overrides, load, AbortSignal.timeout(3000))).hits.length,
    0,
  );
  assert.equal(
    (await searchBookPage(single, '字を', undefined, overrides, load, AbortSignal.timeout(3000))).hits[0]?.anchor.quote,
    '字かんじを',
  );
});
test('corrections on the annotated full text shift, clip and drop ruby ranges', () => {
  const source = htmlSearchSource('<p>甲<rt>こう</rt>乙丙<rt>へい</rt>丁<rt>てい</rt>戊</p>');
  assert.equal(source.text, '甲こう乙丙へい丁てい戊');
  const correction = (start: number, quote: string, replacement: string) => ({
    id: String(start),
    anchor: { sectionId: 'chapter:0', start, end: start + quote.length, quote, prefix: '', suffix: '' },
    replacement,
  });
  const apply = (...corrections: ReturnType<typeof correction>[]) =>
    correctedSearchSource(source, 'chapter:0', { ...overrides, corrections });
  // Before every range: later ranges shift by the length change.
  assert.deepEqual(apply(correction(0, '甲', '甲甲甲')).ruby, [
    [3, 5],
    [7, 9],
    [10, 12],
  ]);
  // A replacement takes the annotation state of the first replaced character, like the
  // client's Range.deleteContents() + insertNode() at the range start.
  // Starting inside <rt> and running into the body: the replacement stays annotation.
  const fromRuby = apply(correction(6, 'い丁', 'X'));
  assert.equal(fromRuby.text, '甲こう乙丙へXてい戊');
  assert.deepEqual(fromRuby.ruby, [
    [1, 3],
    [5, 9],
  ]);
  assert.equal(readableText(fromRuby), '甲乙丙戊');
  // Starting in the body and running into <rt>: the replacement is body text, the rest of
  // the annotation is kept.
  const intoRuby = apply(correction(4, '丙へ', 'Y'));
  assert.equal(intoRuby.text, '甲こう乙Yい丁てい戊');
  assert.deepEqual(intoRuby.ruby, [
    [1, 3],
    [5, 6],
    [7, 9],
  ]);
  assert.equal(readableText(intoRuby), '甲乙Y丁戊');
  // Inside one annotation: stays annotation.
  const inside = apply(correction(8, 'て', 'てて'));
  assert.deepEqual(inside.ruby, [
    [1, 3],
    [5, 7],
    [8, 11],
  ]);
  assert.equal(readableText(inside), '甲乙丙丁戊');
  // Sequential corrections keep working on the adjusted ranges.
  const chained = apply(correction(0, '甲', '甲甲甲'), correction(8, 'い丁', '丁'));
  assert.equal(chained.text, '甲甲甲こう乙丙へ丁てい戊');
  assert.equal(readableText(chained), '甲甲甲乙丙戊');
  const removed = correctedSearchSource(source, 'chapter:0', {
    ...overrides,
    corrections: [correction(0, '甲こう', '甲')],
  });
  assert.equal(removed.text, '甲乙丙へい丁てい戊');
  assert.deepEqual(removed.ruby, [
    [3, 5],
    [6, 8],
  ]);
  assert.equal(
    sectionReadableText('<p>甲<rt>こう</rt>乙</p>', 'application/xhtml+xml', 'chapter:0', overrides),
    '甲乙',
  );
  assert.equal(sectionReadableText('甲<rt>乙', 'text/plain', 'chapter:0', overrides), '\n甲<rt>乙\n\n');
});
