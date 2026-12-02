import { Parser } from 'htmlparser2';
import { createHash } from 'node:crypto';
import type { Manifest, AssetPayload, ContentItem } from '../indexer/formats/registry.ts';
import type { ReadingOverrides } from './reading-overrides.ts';
import { badRequest, conflict } from '../lib/errors.ts';

// Match the plain-text rendition's paragraph and heading boundaries so returned
// offsets describe what the reader sees, including the separating newlines.
export function plainSearchText(input: string): string {
  let text = input.replace(/\r\n?/g, '\n'),
    heading = '';
  const lines = text.split('\n'),
    first = lines.findIndex((line) => line.trim());
  const line = (lines[first] ?? '').trim();
  if (
    line.length <= 60 &&
    [
      /^第\s*[0-9０-９零一二三四五六七八九十百千万两]+\s*[章回节卷部篇集]/,
      /^(?:序章|序言|楔子|引子|前言|后记|尾声|终章|番外|附录)/,
      /^[卷部]\s*[0-9０-９零一二三四五六七八九十百千万两]+/,
      /^Chapter\s*\d+/i,
      /^#{1,3}\s+.+/,
    ].some((pattern) => pattern.test(line))
  ) {
    heading = line + '\n';
    text = lines.slice(first + 1).join('\n');
  }
  const paragraphs = text.split(/\n{2,}/).flatMap((block) => {
    const parts = block.split('\n');
    let current = parts.shift() ?? '';
    const out: string[] = [];
    for (const part of parts) {
      const content = part.replace(/^[\s\u3000\u00a0]+/, '');
      if (
        /[。！？…”』】]$/.test(current.trimEnd()) &&
        content &&
        !/^[，。！？、；：”』】）\u3001-\u303f\uff01-\uff5e]/.test(content)
      ) {
        out.push(current);
        current = part;
      } else current += content;
    }
    out.push(current);
    return out.map((value) => value.trim()).filter(Boolean);
  });
  return '\n' + heading + paragraphs.join('\n') + '\n\n';
}
/**
 * Section text in the anchor coordinate space (every DOM text node, ruby
 * readings included — what the client concatenates) plus the `[start, end)`
 * ranges that are ruby annotation (`<rt>`/`<rp>`) text. Ranges are sorted,
 * disjoint and non-empty.
 */
export interface SearchSource {
  text: string;
  ruby: Array<[number, number]>;
}
const RUBY_ANNOTATION = ['rt', 'rp'];
export function htmlSearchSource(html: string): SearchSource {
  let text = '',
    annotationDepth = 0,
    annotationStart = 0;
  const ruby: Array<[number, number]> = [];
  const skipped: string[] = [];
  const parser = new Parser(
    {
      onopentag(name) {
        if (skipped.length || ['head', 'script', 'style', 'noscript'].includes(name)) skipped.push(name);
        else if (RUBY_ANNOTATION.includes(name) && annotationDepth++ === 0) annotationStart = text.length;
      },
      onclosetag(name) {
        if (skipped.length) {
          if (skipped.at(-1) === name) skipped.pop();
        } else if (RUBY_ANNOTATION.includes(name) && annotationDepth > 0 && --annotationDepth === 0) {
          const last = ruby.at(-1);
          if (last?.[1] === annotationStart) last[1] = text.length;
          else if (text.length > annotationStart) ruby.push([annotationStart, text.length]);
        }
      },
      ontext(value) {
        if (!skipped.length) text += value;
      },
    },
    { decodeEntities: true },
  );
  parser.end(html);
  return { text, ruby };
}
export function htmlSearchText(html: string): string {
  return htmlSearchSource(html).text;
}
function sectionSearchSource(raw: string, contentType: string): SearchSource {
  return /html|xml/i.test(contentType) ? htmlSearchSource(raw) : { text: plainSearchText(raw), ruby: [] };
}
/**
 * Applies personal corrections on the annotated full text (the coordinates
 * their anchors were recorded in) and keeps the ruby ranges aligned: ranges
 * before the replaced span stay, later ones shift, overlapping ones are
 * clipped to their untouched parts. The replacement takes the annotation state
 * of the first replaced character, matching the client, which deletes the
 * range and inserts the replacement at its start (inside that `<rt>`/`<rp>`
 * text node when the range starts in one).
 */
export function correctedSearchSource(
  source: SearchSource,
  sectionId: string,
  overrides: ReadingOverrides,
): SearchSource {
  let { text, ruby } = source;
  for (const { anchor, replacement } of overrides.corrections) {
    if (anchor.sectionId.replace(/^xhtml:/, '') !== sectionId.replace(/^xhtml:/, '')) continue;
    let start = anchor.start;
    if (text.slice(start, start + anchor.quote.length) !== anchor.quote) {
      const context = anchor.prefix + anchor.quote + anchor.suffix,
        at = text.indexOf(context);
      if (at >= 0 && text.indexOf(context, at + 1) < 0) start = at + anchor.prefix.length;
      else {
        start = text.indexOf(anchor.quote);
        if (start < 0 || text.indexOf(anchor.quote, start + 1) >= 0) continue;
      }
    }
    const stop = start + anchor.quote.length;
    text = text.slice(0, start) + replacement + text.slice(stop);
    if (ruby.length) ruby = shiftRuby(ruby, start, stop, replacement.length);
  }
  return { text, ruby };
}
function shiftRuby(ruby: Array<[number, number]>, start: number, stop: number, length: number) {
  const delta = length - (stop - start),
    pieces: Array<[number, number]> = [];
  let annotated = false;
  for (const [a, b] of ruby) {
    if (a <= start && start < b) annotated = true;
    if (b <= start) pieces.push([a, b]);
    else if (a >= stop) pieces.push([a + delta, b + delta]);
    else {
      if (a < start) pieces.push([a, start]);
      if (b > stop) pieces.push([stop + delta, b + delta]);
    }
  }
  if (annotated) pieces.push([start, start + length]);
  pieces.sort((x, y) => x[0] - y[0]);
  const out: Array<[number, number]> = [];
  for (const piece of pieces) {
    if (piece[1] <= piece[0]) continue;
    const last = out.at(-1);
    if (last && last[1] >= piece[0]) last[1] = Math.max(last[1], piece[1]);
    else out.push(piece);
  }
  return out;
}
/** The text a reader (or a model/index) should see: ruby annotations removed. */
export function readableText(source: SearchSource): string {
  if (!source.ruby.length) return source.text;
  let out = '',
    at = 0;
  for (const [a, b] of source.ruby) {
    out += source.text.slice(at, a);
    at = b;
  }
  return out + source.text.slice(at);
}
/**
 * Readable text plus, for every readable character, its index in the full
 * annotated text (so a match `[s, e)` maps to `[offsets[s], offsets[e - 1] + 1)`).
 * `offsets` is undefined when there are no annotations (identity mapping).
 */
function readableWithOffsets(source: SearchSource): { text: string; offsets?: Uint32Array } {
  if (!source.ruby.length) return { text: source.text };
  const text = readableText(source),
    offsets = new Uint32Array(text.length);
  let j = 0,
    at = 0;
  const copy = (from: number, to: number) => {
    for (let i = from; i < to; i++) offsets[j++] = i;
  };
  for (const [a, b] of source.ruby) {
    copy(at, a);
    at = b;
  }
  copy(at, source.text.length);
  return { text, offsets };
}
/** Corrected, annotation-free section text for indexing, agents and models. */
export function sectionReadableText(
  raw: string,
  contentType: string,
  sectionId: string,
  overrides: ReadingOverrides,
): string {
  return readableText(correctedSearchSource(sectionSearchSource(raw, contentType), sectionId, overrides));
}
export async function searchBookPage(
  manifest: Manifest,
  query: string,
  cursor: string | undefined,
  overrides: ReadingOverrides,
  load: (item: ContentItem, signal: AbortSignal) => Promise<AssetPayload>,
  signal: AbortSignal,
  batchSize = 8,
) {
  if (!query.trim() || query.length > 200) throw badRequest('关键词须为 1–200 个字符');
  if (!['text', 'reflowable'].includes(manifest.kind)) throw badRequest('此格式暂不支持正文搜索', 'UNSUPPORTED_FORMAT');
  const signature = createHash('sha256')
    .update(
      JSON.stringify([manifest.revision, manifest.items.map((i) => [i.href, i.resourceRef]), query, overrides.version]),
    )
    .digest('hex')
    .slice(0, 24);
  let index = 0;
  if (cursor) {
    const match = /^(\d+)\.([a-f0-9]{24})$/.exec(cursor);
    if (!match) throw badRequest('无效的搜索游标');
    if (match[2] !== signature) throw conflict('书籍或搜索条件已变化，请重新搜索');
    index = Number(match[1]);
    if (!Number.isSafeInteger(index) || index > manifest.items.length) throw badRequest('无效的搜索游标');
  }
  const hits = [],
    failures: Array<{ title: string; code: string }> = [];
  const end = Math.min(index + batchSize, manifest.items.length);
  let limited = false;
  for (; index < end; index++) {
    signal.throwIfAborted();
    const item = manifest.items[index]!;
    let payload: AssetPayload | undefined;
    try {
      const chapterSignal = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
      payload = await load(item, chapterSignal);
      chapterSignal.throwIfAborted();
      if (!payload.data || payload.data.length > 8 * 1024 * 1024)
        throw badRequest('章节超过搜索大小限制', 'SEARCH_CHAPTER_TOO_LARGE');
      const raw = payload.data.toString('utf8');
      const full = correctedSearchSource(sectionSearchSource(raw, payload.contentType), item.href, overrides);
      // Match and excerpt on the readable text; anchors stay in full-text coordinates.
      const { text, offsets } = readableWithOffsets(full);
      let start = text.indexOf(query);
      while (start >= 0 && hits.length < 200) {
        const stop = start + query.length;
        const fullStart = offsets ? offsets[start]! : start,
          fullStop = offsets ? offsets[stop - 1]! + 1 : stop;
        hits.push({
          title: item.title,
          excerpt: text.slice(Math.max(0, start - 35), stop + 65),
          anchor: {
            sectionId: item.href,
            start: fullStart,
            end: fullStop,
            quote: full.text.slice(fullStart, fullStop),
            prefix: full.text.slice(Math.max(0, fullStart - 32), fullStart),
            suffix: full.text.slice(fullStop, fullStop + 32),
          },
        });
        start = text.indexOf(query, stop);
      }
      if (hits.length >= 200) {
        limited = true;
        index++;
        break;
      }
    } catch (error) {
      signal.throwIfAborted();
      const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : 'CHAPTER_UNAVAILABLE';
      failures.push({ title: item.title, code });
    } finally {
      payload?.stream?.destroy();
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return {
    hits,
    failures,
    scanned: index,
    total: manifest.items.length,
    limited,
    ...(index < manifest.items.length && !limited ? { nextCursor: index + '.' + signature } : {}),
  };
}
