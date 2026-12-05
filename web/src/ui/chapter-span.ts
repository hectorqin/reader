/**
 * Page numbers for a chapter that spans several files.
 *
 * An EPUB chapter is often split across spine files — the text, a full-page
 * illustration, the rest of the text — while its table of contents names only the
 * first one. The reader lays out one file at a time, so "page 3 of 12 in this
 * chapter" has to be assembled from per-file counts: the file on screen is
 * measured, a file laid out earlier is remembered (as long as the typography and
 * the viewport have not changed since), and a file never laid out is estimated
 * from its size (#750).
 *
 * Kept free of the DOM so the arithmetic can be tested on its own; `ReaderView`
 * supplies the measurements.
 */

export interface SpanSection {
  id: string;
  /** Carries on the chapter of the section before it (`ContentItem.continues`). */
  continues?: boolean;
  /** Byte length of the section's document, when known. */
  size?: number;
}

/** Inclusive local index range of the chapter that holds `index`. */
export function chapterSpan(sections: readonly SpanSection[], index: number): { start: number; end: number } {
  if (index < 0 || index >= sections.length) return { start: index, end: index };
  let start = index;
  while (start > 0 && sections[start]?.continues) start--;
  let end = index;
  while (end + 1 < sections.length && sections[end + 1]?.continues) end++;
  return { start, end };
}

export interface MeasuredPages {
  pages: number;
  size?: number;
}

/**
 * Pages per byte, from every file whose page count is known.
 *
 * Pooled rather than taken from the file on screen alone, and only from files
 * that are mostly text. A full-page picture is a page or two for a few hundred
 * bytes, and estimating the next forty kilobytes of text at that rate would
 * promise the reader a hundred pages. So a file that fits on one page (it says
 * only that it is *at most* a page) is left out, and so is any file much smaller
 * than the largest one measured — there, pictures and headings, not text, decide
 * the page count.
 */
export function pagesPerByte(measured: Iterable<MeasuredPages>): number | null {
  const usable: Array<{ pages: number; size: number }> = [];
  for (const entry of measured) {
    if (entry.size && entry.size > 0 && entry.pages > 1) usable.push({ pages: entry.pages, size: entry.size });
  }
  const largest = usable.reduce((max, entry) => Math.max(max, entry.size), 0);
  let pages = 0;
  let bytes = 0;
  for (const entry of usable) {
    if (entry.size * SMALL_FILE_RATIO < largest) continue;
    pages += entry.pages;
    bytes += entry.size;
  }
  return bytes > 0 ? pages / bytes : null;
}

/** A file under a quarter of the largest one measured is too small to say how dense the text is. */
const SMALL_FILE_RATIO = 4;

/**
 * The page count of every file in `span`, in order.
 *
 * `measured(id)` answers for files laid out under the current typography; any
 * other file is estimated as `size × rate`, at least one page — the estimate is
 * replaced by the measurement as soon as the reader gets there.
 */
export function spanPageCounts(
  sections: readonly SpanSection[],
  span: { start: number; end: number },
  measured: (id: string) => number | undefined,
  rate: number | null,
): number[] {
  const counts: number[] = [];
  for (let index = span.start; index <= span.end; index++) {
    const section = sections[index];
    const known = section ? measured(section.id) : undefined;
    if (known !== undefined) {
      counts.push(Math.max(1, known));
      continue;
    }
    const size = section?.size;
    counts.push(rate !== null && size && size > 0 ? Math.max(1, Math.round(size * rate)) : 1);
  }
  return counts;
}

/** Where a 0-based page of the whole chapter falls: which file of the span, and which page of it. */
export function locateSpanPage(counts: readonly number[], page: number): { file: number; page: number } {
  let rest = Math.max(0, Math.round(page));
  for (let file = 0; file < counts.length; file++) {
    const count = Math.max(1, counts[file]!);
    if (rest < count) return { file, page: rest };
    rest -= count;
  }
  // Past the end: the last page of the last file.
  const last = Math.max(0, counts.length - 1);
  return { file: last, page: Math.max(0, (counts[last] ?? 1) - 1) };
}
