/**
 * Format-neutral book model.
 *
 * The server hands the client an opaque file body (`GET /books/:id/content`)
 * and a format label. Everything past that point — unpacking, spine order,
 * resource resolution, pagination units — is the renderer's job, because those
 * are precisely the decisions the product wants to own (§5: 不自研渲染内核,
 * but also 不套 Readium).
 *
 * The one shape every format must reduce to is `BookDoc`, a flat list of
 * sections. That is what keeps a comic, a TXT novel and a reflowable EPUB on
 * the same navigation and progress code path.
 */

export type BookFormat = 'epub' | 'pdf' | 'txt' | 'cbz' | 'comic-dir' | 'image' | 'unknown';

export interface Resource {
  /** Path as referenced from a section's markup, already resolved. */
  path: string;
  mediaType: string;
  bytes(): Promise<Uint8Array>;
}

export interface Section {
  /** Stable within a book: used as the progress locator prefix. */
  id: string;
  /** Human label for the table of contents. */
  label: string;
  /** HTML to inject, for reflowable formats. */
  html?: string;
  /** Binary payload, for fixed-layout formats (comic page, PDF page raster). */
  image?: { mediaType: string; bytes: Uint8Array };
  /** A complete fixed-layout document rendered by the browser or native host. */
  document?: { mediaType: string; bytes: Uint8Array };
  /** Blob URL or data URL for the image, resolved lazily by the renderer. */
  imageUrl?: string;
  /** Depth in the navigation tree, 0 for top level. */
  depth: number;
  /**
   * How this section should be drawn, when the host can choose.
   *
   * Omitted means "let the host decide from the document as a whole": the value
   * is set per section only where sections within one book can differ, which
   * today means nowhere — the book-level default below covers it. It is per
   * section rather than per book because mixed-layout EPUBs (a fixed page of
   * plates inside a reflowable novel) are a real thing this model has to be able
   * to express later without changing the contract.
   */
  render?: RenderMode;
  /**
   * The section's body is plain characters to be typeset, not authored markup.
   *
   * Carried per section because the *manifest* is where the declaration lives (a
   * content item's `format: 'html'`), and because inferring it from the body is a
   * guess that fails in exactly the case this exists for: the server used to wrap a
   * TXT chapter in `<div class="txt-body">`, and now it sends bare characters, so a
   * marker-sniffing check answers "not plain text" for a chapter that is nothing
   * *but* plain text — and the reader then draws a novel with no paragraphs, no
   * indent and no stylesheet applied, which is a defect that looks like a typography
   * preference rather than a bug.
   */
  plainText?: boolean;
  /**
   * Whether this section's body is a *document* rather than characters.
   *
   * The companion of `plainText`, and a separate field because they are two
   * different questions that have to be asked separately:
   *
   *  - `plainText` — "should the reader typeset this, with its own paragraph split
   *    and indents?" A TXT chapter: yes. An EPUB chapter: no.
   *  - `bodyIsMarkup` — "is the body markup to be parsed, or characters not to
   *    be?" A TXT chapter: no. An EPUB chapter: yes.
   *
   * The two answers disagree for every TXT chapter, and collapsing them into one
   * field is what made a novel render as a single paragraph: the chapter *was*
   * split into `<p>` elements, and then the body was read back as text — because
   * it had been declared "plain text" — which stripped the tags the split had just
   * produced. One slab, from a split that had worked perfectly.
   */
  bodyIsMarkup?: boolean;
  /**
   * This section carries on the chapter of the section before it.
   *
   * An EPUB chapter often spans several files — the text, a full-page picture, the
   * rest of the text — and the table of contents names only the first. Such a file
   * shares that chapter's label and its pages are counted with it, so the reader's
   * 「本章第 X/Y 页」 does not restart at every file (#750).
   */
  continues?: boolean;
  /** A TXT length limit split a line immediately before this section. */
  textContinuation?: 'adjacent' | 'whitespace';
  /** Byte length of the section's document, for estimating pages not yet laid out. */
  size?: number;
  /**
   * Path this section's bytes can be fetched from, when the section is one
   * addressable file. This is what lets a native host fetch a page itself
   * instead of being handed a buffer by the web layer.
   */
  path?: string;
}

export interface TocEntry {
  id: string;
  label: string;
  depth: number;
}

export type Layout = 'reflowable' | 'fixed';

/**
 * What a host is being asked to render for one section.
 *
 * This exists for exactly one host: the Android shell. The product decision is
 * that a WebView renders EPUB (faithful reflow is the differentiator, and it has
 * to be one implementation), while fixed-layout pages — comic images, PDF — are
 * better served by the platform's own decoders. Handing a 4K scan to a WebView
 * means a full browser layout pass and a bitmap in the renderer process for what
 * is, in the end, "show this image"; the native path skips both.
 *
 * Declared here rather than in the bridge so that both hosts agree on the shape,
 * and so a browser host can ignore it entirely.
 *
 *  - `reflowable` — a chapter of markup; only a WebView can lay it out.
 *  - `image` — a single page image. Native where available.
 *  - `document` — a whole document the platform can open itself (PDF).
 */
export type RenderMode = 'reflowable' | 'image' | 'document';

export interface PdfSource {
  length: number;
  readRange(begin: number, end: number, signal: AbortSignal): Promise<Uint8Array>;
}

export interface PdfRenderer {
  render(page: number, container: HTMLElement, fit: 'contain' | 'width'): Promise<void>;
  /** A page's text layer as plain text, for in-book search. Reads that page's bytes if not yet read. */
  pageText(page: number, signal?: AbortSignal): Promise<string>;
  /**
   * One rectangle of a page — `box` is x0, y0, x1, y1 in page units, origin bottom-left —
   * drawn at `scale` pixels per unit, as a PNG. How 增强解析 shows a figure, a table or a
   * formula: the server says where it is, the client draws it from the page.
   */
  renderRegion(page: number, box: [number, number, number, number], scale: number, signal?: AbortSignal): Promise<Blob>;
  /** The book's bookmarks, with the page (1-based) each points at; empty when it has none. */
  outline(): Promise<Array<{ title: string; page: number; depth: number }>>;
  cancel(): void;
  dispose(): void;
}

export interface BookDoc {
  pdf?: PdfRenderer;
  format: BookFormat;
  /** Reflowable pages can be re-paginated; fixed ones are one screen per section. */
  layout: Layout;
  /**
   * Default render mode for this book's sections.
   *
   * `reflowable` for anything whose layout only a browser engine can produce —
   * EPUB, TXT. `image`/`document` for fixed-layout books, which is how the
   * Android shell knows it may render natively instead of paying for a WebView.
   */
  render: RenderMode;
  /** Reading direction, from the EPUB spine / comic metadata. */
  direction: 'ltr' | 'rtl';
  sections: Section[];
  toc: TocEntry[];
  /** CSS the format itself carries (EPUB stylesheets), in injection order. */
  styles: string[];
  resources: Map<string, Resource>;
  /** True when the reading order came from the book rather than the file order. */
  orderedByBook: boolean;
}

/**
 * A book whose section bodies are fetched on demand.
 *
 * The reader drives this rather than fetching the whole file, which is what keeps
 * opening a 1200-chapter book at one chapter of bytes. It lives in the format
 * layer because "which bytes are this chapter" is a format question — an EPUB
 * answers it with an archive path, a comic with a page index.
 */
export interface StagedBook {
  /** Load one section's body, filling in `html` or `image` in place. */
  loadSection(index: number): Promise<Section | null>;
  /**
   * Swap in a newly fetched window.
   *
   * Returns the local index of `spine` within the new window, or -1 when that
   * window does not contain it.
   */
  loadWindow(content: unknown, spine: number): number;
  /** Whole-book index of the loaded window's first section. */
  windowOffset?(): number;
}

export interface LoadContext {
  /** Raw book bytes. */
  bytes: Uint8Array;
  /** File name, when known: the last-resort metadata source for TXT. */
  fileName: string;
  /** Book id, used to namespace generated URLs. */
  bookId: string;
}
