/** Text offsets plus an exact quote keep search and annotations independent of pagination. */
export interface TextAnchor {
  sectionId: string;
  start: number;
  end: number;
  quote: string;
  prefix: string;
  suffix: string;
}

export function textNodes(root: Node): Text[] {
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (parent?.closest('script,style,noscript,[data-reader-mark]')) continue;
    nodes.push(node as Text);
  }
  return nodes;
}

/**
 * The text a reader actually reads under `root`: ruby annotations (<rt>/<rp>) are
 * dropped so 漢字<rt>かんじ</rt> reads 漢字. Only for text handed elsewhere (e.g. to a
 * model); anchor offsets keep counting every text node so saved notes still resolve.
 */
export function readingText(root: Node): string {
  return textNodes(root)
    .filter((node) => !isRubyAnnotation(node))
    .map((node) => node.data)
    .join('');
}

function isRubyAnnotation(node: Text): boolean {
  return !!node.parentElement?.closest('rt,rp');
}

/**
 * Text to match against, kept in two coordinate systems: `full` is what anchors count
 * in (every text node, ruby annotations included), `reading` is what a reader reads
 * (annotations dropped). `offsets[i]` is where `reading[i]` sits in `full`; null when
 * the two are the same text.
 */
export interface ReadingMap {
  full: string;
  reading: string;
  offsets: number[] | null;
}

export function readingMap(nodes: readonly Text[]): ReadingMap {
  const full: string[] = [],
    reading: string[] = [];
  let offsets: number[] | null = null,
    length = 0,
    readingLength = 0;
  for (const node of nodes) {
    full.push(node.data);
    if (isRubyAnnotation(node)) {
      if (!offsets) offsets = Array.from({ length: readingLength }, (_, i) => i);
    } else {
      reading.push(node.data);
      readingLength += node.length;
      if (offsets) for (let i = 0; i < node.length; i++) offsets.push(length + i);
    }
    length += node.length;
  }
  const text = full.join('');
  return { full: text, reading: offsets ? reading.join('') : text, offsets };
}

/** Maps a [start, end) match in `reading` onto the `full` text anchors count in. */
export function fullSpan(map: ReadingMap, start: number, end: number): [number, number] {
  if (!map.offsets || end <= start) return [start, end];
  return [map.offsets[start]!, map.offsets[end - 1]! + 1];
}

export function anchorFor(sectionId: string, text: string, start: number, end: number): TextAnchor {
  return {
    sectionId,
    start,
    end,
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - 32), start),
    suffix: text.slice(end, end + 32),
  };
}
export function encodeAnchor(anchor: TextAnchor): string {
  return 'rt1:' + JSON.stringify(anchor);
}
export function decodeAnchor(locator: string): TextAnchor | null {
  if (!locator.startsWith('rt1:')) return null;
  try {
    const a = JSON.parse(locator.slice(4)) as TextAnchor;
    return typeof a.sectionId === 'string' &&
      typeof a.quote === 'string' &&
      a.quote.length > 0 &&
      typeof a.prefix === 'string' &&
      typeof a.suffix === 'string' &&
      Number.isSafeInteger(a.start) &&
      Number.isSafeInteger(a.end) &&
      a.start >= 0 &&
      a.end > a.start
      ? a
      : null;
  } catch {
    return null;
  }
}

export function anchorRange(root: Node, anchor: TextAnchor): Range | null {
  const nodes = textNodes(root),
    text = nodes.map((n) => n.data).join('');
  let start = anchor.start;
  if (text.slice(start, start + anchor.quote.length) !== anchor.quote) {
    const context = anchor.prefix + anchor.quote + anchor.suffix;
    const exact = text.indexOf(context);
    if (exact >= 0 && text.indexOf(context, exact + 1) < 0) start = exact + anchor.prefix.length;
    else {
      start = text.indexOf(anchor.quote);
      // Ambiguous matches must not silently move a note onto another paragraph.
      if (start < 0 || text.indexOf(anchor.quote, start + 1) >= 0) return null;
    }
  }
  const range = root.ownerDocument!.createRange();
  const end = start + anchor.quote.length;
  let offset = 0,
    started = false;
  for (const node of nodes) {
    const next = offset + node.length;
    if (!started && start < next) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
  return null;
}

export function selectedRange(root: Node, selection: Selection | null): Range | null {
  if (!selection) return null;
  const inside = (range: AbstractRange) =>
    !range.collapsed && root.contains(range.startContainer) && root.contains(range.endContainer);
  // Document ranges may be re-scoped to the shadow host even though the native
  // mobile selection visibly highlights text inside it.
  const shadow = root.getRootNode();
  const composed = selection as Selection & {
    getComposedRanges?: (options: { shadowRoots: ShadowRoot[] }) => StaticRange[];
  };
  if (shadow instanceof ShadowRoot && composed.getComposedRanges) {
    try {
      const selected = composed.getComposedRanges({ shadowRoots: [shadow] }).find(inside);
      if (selected) {
        const range = root.ownerDocument!.createRange();
        range.setStart(selected.startContainer, selected.startOffset);
        range.setEnd(selected.endContainer, selected.endOffset);
        return range;
      }
    } catch {
      /* Older engines use the range or anchor/focus fallback below. */
    }
  }
  if (selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    if (inside(range)) return range;
  }
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  if (!anchorNode || !focusNode || !root.contains(anchorNode) || !root.contains(focusNode)) return null;
  const range = root.ownerDocument!.createRange();
  range.setStart(anchorNode, anchorOffset);
  range.setEnd(focusNode, focusOffset);
  if (range.collapsed) {
    range.setStart(focusNode, focusOffset);
    range.setEnd(anchorNode, anchorOffset);
  }
  return inside(range) ? range : null;
}

export function selectedAnchor(root: Node, sectionId: string, selection: Selection | null): TextAnchor | null {
  const range = selectedRange(root, selection);
  if (!range) return null;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(range.startContainer, range.startOffset);
  const text = textNodes(root)
    .map((n) => n.data)
    .join('');
  // cloneContents excludes styles via the same traversal used by search.
  const start = textNodes(prefix.cloneContents())
    .map((n) => n.data)
    .join('').length;
  const quote = textNodes(range.cloneContents())
    .map((n) => n.data)
    .join('');
  return quote ? anchorFor(sectionId, text, start, start + quote.length) : null;
}

export function searchableText(html: string, markup = true): string {
  if (!markup) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return textNodes(doc.body)
    .map((n) => n.data)
    .join('');
}

/** Like searchableText, but matchable without ruby annotations (漢字<rt>かんじ</rt>を finds 漢字を). */
export function searchableReading(html: string): ReadingMap {
  return readingMap(textNodes(new DOMParser().parseFromString(html, 'text/html').body));
}

export interface SearchHit {
  title: string;
  excerpt: string;
  anchor: TextAnchor;
}
/**
 * Finds `query` in a section. Plain text (e.g. a PDF page) is matched as is; a
 * ReadingMap is matched on its ruby-free reading text while anchors stay in full-text
 * coordinates, so 「魔法」 finds <ruby>魔<rt>ま</rt></ruby><ruby>法<rt>ほう</rt></ruby>.
 */
export function findText(
  sectionId: string,
  title: string,
  text: string | ReadingMap,
  query: string,
  limit = 200,
): SearchHit[] {
  const result: SearchHit[] = [];
  if (!query.trim()) return result;
  const map: ReadingMap = typeof text === 'string' ? { full: text, reading: text, offsets: null } : text;
  const reading = map.reading;
  let start = reading.indexOf(query);
  while (start >= 0 && result.length < limit) {
    const [from, to] = fullSpan(map, start, start + query.length);
    result.push({
      title,
      excerpt: reading.slice(Math.max(0, start - 35), start + query.length + 65),
      anchor: anchorFor(sectionId, map.full, from, to),
    });
    start = reading.indexOf(query, start + Math.max(1, query.length));
  }
  return result;
}
