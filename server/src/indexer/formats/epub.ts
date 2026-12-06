import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { posix } from 'node:path';
import { contentTypeFor } from './image-types.ts';
import { ZipArchive } from './zip-reader.ts';
import {
  registerFileHandler,
  type AssetPayload,
  type HandlerContext,
  type Manifest,
  type ParsedSource,
  type TocEntry,
} from './registry.ts';
import { parseEpub, extractEpubCover, filenameMetadata, type EpubZip, type EpubZipFile } from '../metadata.ts';
import { XMLParser } from 'fast-xml-parser';
import { parseNavigation } from './navigation.ts';

/**
 * EPUB 2/3.
 *
 * The container reader here is the project's own `ZipArchive`, not JSZip. That
 * matters more than it looks: JSZip decompresses the entire archive into memory,
 * and the original version of this handler did that on *every* manifest and
 * asset request — a reader paging through a 50MB art book inflated the whole
 * container on every chapter turn, and a first scan of a real library could
 * hold every book in RAM at once.
 *
 * What this handler keeps from the original design:
 *
 *  - It stays thin on metadata: `metadata.ts` already parses the package
 *    document for the scanner, and duplicating that here would give the two
 *    code paths a chance to disagree about a book's identity.
 *  - It rewrites relative resource URLs inside chapters. A chapter arrives as
 *    XHTML with references relative to the OPF directory (`images/pic1.png`).
 *    Sent to a WebView as-is those all 404, because the client fetched the
 *    chapter from the asset endpoint, not from inside the archive.
 *  - It injects no layout CSS and restructures nothing. Preserving the
 *    publisher's own layout is the product's core differentiator; the client
 *    applies only minimal overrides on top.
 *
 * One rule is load-bearing and easy to get wrong: **never address a chapter by
 * spine index**. Windowed loading means the server returns a prefix of the spine
 * when the client asks for a group, so an index computed against that prefix
 * would point at a different chapter in the full spine. Items are addressed by
 * archive path (`xhtml:OEBPS/ch1.xhtml`) instead.
 */

/**
 * How many spine entries one manifest window may describe.
 *
 * This is a *transfer* boundary, not a table of contents. The two were the same
 * thing in the first version of this contract, which made a book's TOC read
 * "第 1 章 – 第 40 章" instead of listing its chapters — the reader asked for a
 * table of contents and got the server's pagination.
 *
 * A client that wants the chapter list asks for it with `toc=1`, which returns
 * every spine entry's title without its per-item detail. A long book's TOC is
 * therefore a few kilobytes of strings rather than a manifest with sizes and
 * media types for every chapter.
 */
export const CHAPTER_WINDOW = 40;
/** How far a window may stretch to keep a chapter that spans several files whole. */
const MAX_CHAPTER_WINDOW = CHAPTER_WINDOW * 4;

/**
 * Cap on one chapter document.
 *
 * A chapter is a text file: 32MB of XHTML is not a book, it is either a corrupt
 * archive or a single-file EPUB that someone flattened. Capping it means one bad
 * book fails with a clear error instead of a 200MB allocation, and it costs
 * nothing for the real case, where a chapter is tens of kilobytes.
 */
export const MAX_CHAPTER_BYTES = 32 * 1024 * 1024;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
});

export const epubHandler = registerFileHandler({
  format: 'epub',
  kind: 'reflowable',
  extensions: ['epub'],
  label: 'EPUB（精排渲染，保留出版方样式）',

  async parse(ctx: HandlerContext, buf: Buffer): Promise<ParsedSource> {
    const contentHash = createHash('sha256').update(buf).digest('hex');
    // A broken EPUB still gets indexed with filename metadata, matching the
    // previous behaviour: one bad file must not abort the whole scan.
    const metadata = await parseEpub(buf, ctx.relPath).catch(async (err: unknown) => {
      const { filenameMetadata } = await import('../metadata.ts');
      const fallback = filenameMetadata(ctx.relPath);
      fallback.raw = { parseError: err instanceof Error ? err.message : String(err) };
      return fallback;
    });
    const cover = await extractEpubCover(buf).catch(() => undefined);

    return {
      format: 'epub',
      kind: 'reflowable',
      contentHash,
      size: buf.byteLength,
      // The spine length is cheap to read here and gives the client a real
      // progress denominator before it has fetched the manifest.
      pageCount: await spineLength(buf),
      metadata,
      cover,
    };
  },

  /**
   * The same result as `parse`, read entry by entry from disk. A fixed-layout
   * manga EPUB is routinely several hundred MB; JSZip would hold all of it (and
   * `parse` loads it twice) just to read the OPF and one cover image.
   */
  async parseFile(ctx: HandlerContext, file: { size: number; contentHash: string }): Promise<ParsedSource> {
    let archive: ZipArchive;
    try {
      archive = await ZipArchive.open(ctx.absPath);
    } catch {
      // Whatever the streaming reader refuses (ZIP64, a damaged directory)
      // keeps the buffered behaviour, including its filename fallback.
      return epubHandler.parse(ctx, await readFile(ctx.absPath));
    }
    const zip = epubZipFromArchive(archive);
    const metadata = await parseEpub(zip, ctx.relPath).catch((err: unknown) => {
      const fallback = filenameMetadata(ctx.relPath);
      fallback.raw = { parseError: err instanceof Error ? err.message : String(err) };
      return fallback;
    });
    const cover = await extractEpubCover(zip).catch(() => undefined);
    return {
      format: 'epub',
      kind: 'reflowable',
      contentHash: file.contentHash,
      size: file.size,
      pageCount: await spineLengthOf(archive),
      metadata,
      cover,
    };
  },

  /**
   * The spine, described as windows of chapters.
   *
   * `?group=N` on the items endpoint is not just a comic-volume thing: for a
   * reflowable book it means "about forty spine files from the N-th window on".
   * That is what lets the client open a 1200-chapter omnibus without a 400KB
   * manifest. A window ends at a chapter boundary rather than at exactly forty
   * (see `buildGroups`), so a client locates a spine index through the groups'
   * own `offset`/`count`, never by dividing by the window size.
   */
  async manifest(ctx: HandlerContext): Promise<Manifest> {
    const archive = await ZipArchive.open(ctx.absPath);
    const pkg = await readPackage(archive);
    const spines = pkg.spine;
    const total = spines.length;
    const chapters = chapterTitles(spines, pkg.titles);

    return {
      kind: 'reflowable',
      total,
      groups: buildGroups(chapters),
      items: spines.map((item, index) => ({
        id: item.path,
        seq: index,
        title: chapters[index]!.title,
        ...(chapters[index]!.continues ? { continues: true } : {}),
        kind: 'chapter' as const,
        mediaType: 'application/xhtml+xml',
        // Path-addressed, never index-addressed: see the module comment.
        href: `xhtml:${item.path}`,
        size: archive.get(item.path)?.uncompressedSize ?? undefined,
      })),
    };
  },

  /**
   * Every chapter, by name.
   *
   * This is the book's table of contents, not the manifest's windows. It exists
   * because windowing made the two groups in the manifest (`第 1 章 – 第 40 章`)
   * look like a table of contents, which no reader wants to see.
   */
  async toc(ctx: HandlerContext): Promise<TocEntry[]> {
    const archive = await ZipArchive.open(ctx.absPath);
    const pkg = await readPackage(archive);
    const headingCache = new Map<string, string>();
    if (pkg.toc.length) return pkg.toc;

    /**
     * A chapter's own first heading, read only when the package gave no title.
     *
     * This is the difference between a usable table of contents and a useless
     * one for the many hand-made EPUBs whose OPF has no title map: without it,
     * a 300-chapter book reads "第 1 章 … 第 300 章", which tells the reader
     * nothing about where they are going. The read is per chapter *and only for
     * chapters that need it*, and it is bounded, so a TOC request stays one
     * central-directory read plus one small entry read per unnamed chapter.
     */
    const headingFor = async (path: string): Promise<string | null> => {
      const cached = headingCache.get(path);
      if (cached !== undefined) return cached || null;
      let heading: string | null = null;
      try {
        const entry = archive.get(path);
        // Only pay for documents small enough to be a plausible chapter; a 32MB
        // single-file book would otherwise be read in full to name one entry.
        if (entry && entry.uncompressedSize <= CHAPTER_PROBE_BYTES) {
          const raw = (await archive.read(path, CHAPTER_PROBE_BYTES)).toString('utf8');
          heading = firstHeading(raw);
        }
      } catch {
        // A chapter that cannot be read still gets a positional label; a broken
        // document must not take the whole table of contents down.
        heading = null;
      }
      headingCache.set(path, heading ?? '');
      return heading;
    };

    const entries: TocEntry[] = [];
    for (const [index, item] of pkg.spine.entries()) {
      let title = pkg.titles.get(item.path);
      if (!title) title = (await headingFor(item.path)) ?? undefined;
      entries.push({
        href: `xhtml:${item.path}`,
        title: title ?? `第 ${index + 1} 章`,
        level: 0,
        spine: index,
      });
    }
    return entries;
  },

  async asset(ctx: HandlerContext, req): Promise<AssetPayload> {
    const archive = await ZipArchive.open(ctx.absPath);

    if (req.ref.startsWith('xhtml:')) {
      const path = safeDecode(req.ref.slice('xhtml:'.length));
      const entry = archive.get(path);
      if (!entry) throw new Error(`chapter not found: ${path}`);

      const xhtml = await archive.read(path, MAX_CHAPTER_BYTES);
      const assetUrl = (archivePath: string, fragment: string): string =>
        `${assetBase(ctx)}?${BOOK_RESOURCE_MARKER}=1&ref=${encodeURIComponent(archivePath)}${fragment ? `#${fragment}` : ''}`;
      const withStyles = await inlineStylesheets(xhtml.toString('utf8'), posix.dirname(path), {
        exists: (archivePath) => archive.has(archivePath),
        size: (archivePath) => archive.get(archivePath)?.uncompressedSize ?? 0,
        read: async (archivePath) => (await archive.read(archivePath, MAX_STYLESHEET_BYTES)).toString('utf8'),
        assetUrl,
      });
      const rewritten = rewriteChapterDocument(withStyles, {
        path,
        baseDir: posix.dirname(path),
        assetUrl,
        exists: (archivePath) => archive.has(archivePath),
      });

      const body = Buffer.from(rewritten, 'utf8');
      return {
        // A chapter is a text document; streaming it would buy nothing and cost
        // a second pass over the container.
        data: body,
        contentType: 'application/xhtml+xml; charset=utf-8',
        filename: posix.basename(path),
        size: body.byteLength,
      };
    }

    // Everything else is addressed by its archive path, percent-encoded by the
    // client when it needs to. Styles, fonts, images and the OPF land here.
    const name = safeDecode(req.ref);
    const entry = archive.get(name);
    if (!entry) throw new Error(`resource not found: ${req.ref}`);

    return {
      // Streamed, not buffered: an illustrated EPUB's images are exactly the
      // case where "just read it into a Buffer" stops being free.
      stream: await archive.openStream(name),
      contentType: contentTypeFor(name),
      filename: posix.basename(name),
      size: entry.uncompressedSize,
      seekable: true,
      etag: ctx.bookId,
    };
  },
});

/** A stylesheet larger than this is not inlined into every chapter (and stays a link). */
const MAX_STYLESHEET_BYTES = 2 * 1024 * 1024;

/**
 * A chapter's linked stylesheets, embedded as `<style>` with their `url()`s made absolute.
 *
 * A chapter read through the server is rendered from its body and its `<style>`
 * blocks: the head, and every `<link>` in it, is never loaded. Left as links, an
 * EPUB's own stylesheet silently did not apply when reading online — the opposite
 * of what 精排 promises (docs/architecture.md). The whole-file path (offline EPUB)
 * already applies the book's stylesheets; this makes the two agree.
 *
 * A stylesheet's own references (fonts, background images) are relative to *its*
 * folder, not the chapter's, so they are resolved here, before the text moves into
 * the chapter. The URLs are written with a bare `&`: nothing decodes entities in CSS.
 */
export async function inlineStylesheets(
  xhtml: string,
  baseDir: string,
  archive: {
    exists(path: string): boolean;
    size(path: string): number;
    read(path: string): Promise<string>;
    assetUrl(path: string, fragment: string): string;
  },
): Promise<string> {
  const links = [...xhtml.matchAll(/<link\b[^>]*>/gi)];
  if (!links.length) return xhtml;
  const replacements = new Map<string, string>();
  for (const [tag] of links) {
    if (replacements.has(tag)) continue;
    const rel = /\brel\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    const href = /\bhref\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
    if (!rel.split(/\s+/).includes('stylesheet') || rel.includes('alternate')) continue;
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) continue;
    const cssPath = posix.normalize(baseDir === '.' ? splitFragment(href)[0] : `${baseDir}/${splitFragment(href)[0]}`);
    if (!archive.exists(cssPath) || archive.size(cssPath) > MAX_STYLESHEET_BYTES) continue;
    const resolved = await resolveStylesheet(cssPath, archive, [], { bytes: 0 });
    if (resolved === null) continue;
    replacements.set(
      tag,
      `<style data-href="${escapeAttribute(cssPath)}">${resolved.replace(/<\/style/gi, '<\\/style')}</style>`,
    );
  }
  return replacements.size ? xhtml.replace(/<link\b[^>]*>/gi, (tag) => replacements.get(tag) ?? tag) : xhtml;
}

/** `@import` nesting deeper than this is not followed (real books use one or two levels). */
const MAX_IMPORT_DEPTH = 8;

/** A relative reference that resolves inside the archive, or null for schemes, fragments and `//host`. */
function cssTarget(dir: string, value: string): [string, string] | null {
  const trimmed = value.trim();
  if (!trimmed || /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(trimmed)) return null;
  const [target, fragment] = splitFragment(trimmed);
  if (!target) return null;
  return [posix.normalize(dir === '.' ? target : `${dir}/${target}`), fragment];
}

/**
 * One stylesheet with its `url()`s made absolute and its `@import`s inlined in place.
 *
 * An imported stylesheet has to be inlined, not linked: inside the chapter's `<style>`
 * a relative `@import "reset.css"` resolves against the *page*, so the browser asks the
 * site root for it and gets the app's HTML back (#747). Each imported file resolves its
 * own references from its own folder. A media list on the import becomes an `@media`
 * block around the inlined text; any other condition (`layer`, `supports()`) cannot be
 * expressed that way, so that import stays an import, pointed at the asset URL.
 * Returns null when the stylesheet cannot be read.
 */
async function resolveStylesheet(
  cssPath: string,
  archive: {
    exists(path: string): boolean;
    size(path: string): number;
    read(path: string): Promise<string>;
    assetUrl(path: string, fragment: string): string;
  },
  chain: readonly string[],
  budget: { bytes: number },
): Promise<string | null> {
  let css: string;
  try {
    css = await archive.read(cssPath);
  } catch {
    return null;
  }
  budget.bytes += css.length;
  const dir = posix.dirname(cssPath);
  const imports: string[] = [];
  // Imports are taken out first so the url() pass below cannot touch them (or the
  // already-resolved text an import is replaced by).
  const withoutImports = css
    .replace(/^\uFEFF/, '')
    .replace(/@charset\s+(['"])[^'"]*\1\s*;/gi, '')
    .replace(/@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*([^;]*);/gi, (whole: string) => {
      imports.push(whole);
      return `\u0000import${imports.length - 1}\u0000`;
    });
  let resolved = withoutImports.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    (whole: string, quote: string, value: string) => {
      const target = cssTarget(dir, value);
      return target && archive.exists(target[0])
        ? `url(${quote}${archive.assetUrl(target[0], target[1])}${quote})`
        : whole;
    },
  );
  for (const [index, rule] of imports.entries()) {
    const match = /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*([^;]*);/i.exec(rule)!;
    const value = match[2] ?? match[4] ?? '';
    const condition = (match[5] ?? '').trim();
    const target = cssTarget(dir, value);
    let replacement = target ? '' : rule;
    if (target && archive.exists(target[0])) {
      const path = target[0];
      const plainMedia = !/\b(?:layer|supports)\b/i.test(condition);
      const inline =
        plainMedia &&
        !chain.includes(path) &&
        path !== cssPath &&
        chain.length < MAX_IMPORT_DEPTH &&
        budget.bytes + archive.size(path) <= MAX_STYLESHEET_BYTES
          ? await resolveStylesheet(path, archive, [...chain, cssPath], budget)
          : null;
      if (inline !== null) replacement = condition ? `@media ${condition} {\n${inline}\n}` : inline;
      else if (!chain.includes(path) && path !== cssPath)
        replacement = `@import url("${archive.assetUrl(path, '')}")${condition ? ` ${condition}` : ''};`;
    }
    // A relative import that cannot be resolved is dropped: left in place it would be
    // fetched from the site root and come back as HTML.
    resolved = resolved.replace(`\u0000import${index}\u0000`, () => replacement);
  }
  return resolved;
}

/**
 * First heading in a chapter document, for a book whose OPF has no titles.
 *
 * Deliberately reads a prefix rather than parsing the document: the tag is
 * within the first few kilobytes in every real book, and running the XHTML
 * parser per chapter to extract one string would make the TOC of a long book
 * the most expensive request in the API.
 */
export function firstHeading(html: string): string | null {
  const match = /<h[1-3]\b[^>]*>([\s\S]{0,200}?)<\/h[1-3]>/i.exec(html);
  const label = match?.[1] ? stripMarkup(match[1]) : '';
  if (label) return label;
  const title = /<title\b[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(html)?.[1];
  const fromTitle = title ? stripMarkup(title) : '';
  return fromTitle || null;
}

function stripMarkup(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&(?:#\d+|#x[0-9a-f]+);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Marks a URL as "this is one of the book's own resources".
 *
 * The chapter rewriter resolves a book's relative references to *absolute* URLs,
 * because the client fetched the document from the asset endpoint rather than
 * from inside the archive — `images/pic.png` resolves to nothing from there. The
 * client then has to be able to tell such a URL apart from one the book is
 * pointing at on the internet, because the two are treated oppositely: its own
 * resources are fetched and drawn, and an absolute URL to a third party is
 * dropped (a book must not be able to leak a reading session, or to phone home).
 *
 * It used to try to tell them apart by *guessing from the string* — "does this
 * look like one of our origins" — which is the kind of check that is right until
 * it is wrong, and here it was wrong twice at once: the client compared against
 * the page's origin while the server had rewritten to the API's, so every image
 * in every illustrated EPUB lost its `src` on the way into the reader and
 * rendered as the browser's broken-image placeholder. The book that failed was
 * exactly the one the reader complained about, and the failure was silent —
 * a dropped attribute, not an error.
 *
 * So the rewriter *says so* instead: it adds a named marker to the query, and the
 * check on the other side is the presence of that name rather than a comparison of
 * two origins that have to agree on a hostname, a port, a proxy header and a base
 * path.
 *
 * The marker is not on its own permission to fetch: the client also requires the
 * URL to be same-origin, because a marker is a string a *book* can also write, and
 * permissive-if-marked would be a book's own permission slip to reach the
 * internet. The pair is what a book cannot forge.
 *
 * Kept in step with `web/src/formats/book-resource.ts`, which is the reader of this
 * value and cannot import it — the two are the server and the client. Both sides
 * assert the same literal in their tests so a rename cannot land on one of them.
 */
export const BOOK_RESOURCE_MARKER = '__reader-book-resource__';

/** Base URL of this book's asset endpoint, used when rewriting chapter links. */
function assetBase(ctx: HandlerContext): string {
  if (!ctx.bookId) {
    // Only reachable if a handler is called outside the request path (tests,
    // tooling). Failing loudly beats emitting links that point nowhere.
    throw new Error('HandlerContext.bookId is required to rewrite chapter links');
  }
  return `/api/v1/books/${encodeURIComponent(ctx.bookId)}/assets`;
}

/** Cap on how much of a chapter is read just to find its heading. */
const CHAPTER_PROBE_BYTES = 256 * 1024;

interface SpineItem {
  /** Archive path of the document. This is the identity of a chapter. */
  path: string;
}

interface Package {
  spine: SpineItem[];
  titles: Map<string, string>;
  toc: TocEntry[];
}

/**
 * Read the OPF through the project's own ZIP reader.
 *
 * The parsing is deliberately the same shape as the JSZip version it replaces —
 * the OPF grammar does not care which container library opened the file — but it
 * now reads only the package document instead of the whole archive.
 */
async function readPackage(archive: ZipArchive): Promise<Package> {
  return readPackageWith(archive, true);
}

/**
 * Read the package document, optionally skipping the table of contents.
 *
 * `spineLength` runs during a scan, for every EPUB in the library, and it only
 * needs the spine. Reading the NCX and the nav document as well means parsing
 * two more XML documents per book per scan, and on a large library the scan is
 * the one operation where that adds up to something the user notices. The
 * scanner's answers do not change: `titles` is empty only where it was already
 * being used as a fallback.
 */
async function readPackageWith(archive: ZipArchive, withTitles: boolean): Promise<Package> {
  const empty: Package = { spine: [], titles: new Map(), toc: [] };
  const containerEntry = archive.get('META-INF/container.xml');
  let opfPath = '';
  if (containerEntry) {
    const container = xmlParser.parse((await archive.read('META-INF/container.xml')).toString('utf8')) as Record<
      string,
      any
    >;
    const rootfile = asArray(container?.container?.rootfiles?.rootfile).find(
      (entry) => typeof entry?.['@_full-path'] === 'string',
    );
    opfPath = String(rootfile?.['@_full-path'] ?? '');
  }
  if (!opfPath) {
    opfPath = archive.entries.find((entry) => entry.name.toLowerCase().endsWith('.opf'))?.name ?? '';
  }
  if (!opfPath || !archive.get(opfPath)) return empty;

  const opf = xmlParser.parse((await archive.read(opfPath)).toString('utf8')) as Record<string, any>;
  const pkg = opf?.package ?? {};
  const base = posix.dirname(opfPath);

  const manifest = new Map<string, string>();
  for (const item of asArray(pkg?.manifest?.item)) {
    const id = String(item?.['@_id'] ?? '');
    const href = String(item?.['@_href'] ?? '');
    if (!id || !href) continue;
    // hrefs are relative to the package document, not to the archive root.
    manifest.set(id, resolveHref(base, href));
  }

  const spine: SpineItem[] = [];
  for (const ref of asArray(pkg?.spine?.itemref)) {
    const target = manifest.get(String(ref?.['@_idref'] ?? ''));
    if (target) spine.push({ path: target });
  }

  /**
   * The titles map is a convenience, not a prerequisite.
   *
   * It is used for real metadata: `displayTitle` falls back to the TOC entry
   * that matches the book's own href, so a package without an NCX or nav must
   * still yield a title, a spine and a page count. Returning `empty` here (which
   * is what this did) threw all three away for any book whose titles could not
   * be read.
   */
  if (!withTitles) return { spine, titles: new Map(), toc: [] };
  const declared = asArray(pkg?.manifest?.item);
  const nav = declared.find((item) =>
    String(item?.['@_properties'] ?? '')
      .split(/\s+/)
      .includes('nav'),
  );
  const ncx = declared.find((item) => item?.['@_media-type'] === 'application/x-dtbncx+xml');
  let toc: TocEntry[] = [];
  for (const [item, kind] of [
    [nav, 'nav'],
    [ncx, 'ncx'],
  ] as const) {
    if (!item) continue;
    const path = resolveHref(base, String(item['@_href']));
    try {
      const entries = parseNavigation((await archive.read(path, CHAPTER_PROBE_BYTES * 4)).toString('utf8'), kind);
      toc = entries.flatMap((entry) => {
        const hash = entry.href.indexOf('#');
        const href = hash < 0 ? entry.href : entry.href.slice(0, hash);
        const fragment = hash < 0 ? '' : entry.href.slice(hash);
        const resolved = href ? resolveHref(posix.dirname(path), href) : path;
        const index = spine.findIndex((s) => s.path === resolved);
        return index < 0
          ? []
          : [{ href: `xhtml:${resolved}${fragment}`, title: entry.title, level: entry.depth, spine: index }];
      });
      if (toc.length) break;
    } catch {
      /* Fall back to NCX or spine titles for malformed navigation. */
    }
  }
  const titles = await readTitles(archive, base).catch(() => new Map<string, string>());
  for (const entry of toc)
    if (!titles.has(spine[entry.spine!]!.path)) titles.set(spine[entry.spine!]!.path, entry.title);
  return { spine, titles, toc };
}

interface ChapterTitle {
  title: string;
  /** No title of its own: the file carries on the chapter before it. */
  continues: boolean;
}

/**
 * The chapter title of every spine file.
 *
 * A table of contents names the first file of each chapter only; the files after
 * it — an illustration on a page of its own, the rest of the text — belong to that
 * chapter, so they take its title rather than a made-up 「第 N 章」 that makes the
 * reader's chapter name jump on every file (#750). Files before the first named one
 * (a cover, a title page) continue nothing and keep the positional fallback.
 */
function chapterTitles(spine: SpineItem[], titles: Map<string, string>): ChapterTitle[] {
  let current: string | undefined;
  return spine.map((item, index) => {
    const own = titles.get(item.path);
    if (own !== undefined) current = own;
    if (current === undefined) return { title: `第 ${index + 1} 章`, continues: false };
    return { title: current, continues: own === undefined };
  });
}

/**
 * Windows of about `CHAPTER_WINDOW` spine entries, each ending at a chapter boundary.
 *
 * Encoding `offset` in the group matters: a client that fetched one window must
 * be able to tell where it belongs in the whole book. Deriving it by summing the
 * previous `count`s works only if the client has every group, which is exactly
 * what windowed loading avoids.
 *
 * A window is stretched past forty until the next file that starts a chapter, so
 * a chapter spanning several files (#750) is never split between two windows: the
 * reader counts a chapter's pages and scrubs across its files only within the
 * window it has loaded. The stretch is capped, so a book whose contents name one
 * entry for everything still loads in bounded windows.
 */
function buildGroups(chapters: ChapterTitle[]): Manifest['groups'] {
  if (chapters.length === 0) return [];
  const groups: Manifest['groups'] = [];
  for (let offset = 0, count = 0; offset < chapters.length; offset += count) {
    let end = Math.min(offset + CHAPTER_WINDOW, chapters.length);
    while (end < chapters.length && chapters[end]!.continues && end - offset < MAX_CHAPTER_WINDOW) end++;
    count = end - offset;
    const label = (index: number): string => chapters[index]!.title;
    groups.push({
      id: `spine:${offset}`,
      seq: groups.length,
      // A window is not a chapter, so it is labelled by the range it covers
      // rather than pretending to be one.
      title: count === 1 ? label(offset) : `${label(offset)} – ${label(offset + count - 1)}`,
      count,
      offset,
    });
  }
  return groups;
}

/** Best-effort chapter titles from the NCX or nav document. */
async function readTitles(archive: ZipArchive, base: string): Promise<Map<string, string>> {
  const titles = new Map<string, string>();

  const ncxName = archive.entries.find((entry) => entry.name.toLowerCase().endsWith('.ncx'))?.name;
  if (ncxName) {
    const ncx = await archive.read(ncxName).catch(() => null);
    if (ncx) {
      for (const match of ncx.toString('utf8').matchAll(/<navPoint\b[\s\S]*?<\/navPoint>/gi)) {
        const block = match[0];
        const label = /<text>([\s\S]*?)<\/text>/i.exec(block)?.[1]?.trim();
        const src = /<content\b[^>]*\bsrc\s*=\s*"([^"]+)"/i.exec(block)?.[1];
        if (!label || !src) continue;
        const resolved = resolveHref(base, src.split('#')[0]!);
        if (!titles.has(resolved)) titles.set(resolved, decodeEntities(label));
      }
    }
  }

  const navName = archive.entries.find((entry) => /nav\.x?html?$/i.test(entry.name))?.name;
  if (navName) {
    const nav = await archive.read(navName).catch(() => null);
    if (nav) {
      for (const match of nav.toString('utf8').matchAll(/<a\b[^>]*href\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const raw = match[1]!;
        const label = decodeEntities(match[2]!.replace(/<[^>]*>/g, '').trim());
        if (!label) continue;
        const resolved = resolveHref(base, raw.split('#')[0]!);
        if (!titles.has(resolved)) titles.set(resolved, label);
      }
    }
  }

  return titles;
}

function resolveHref(base: string, href: string): string {
  const decoded = safeDecode(href);
  return base === '.' ? posix.normalize(decoded) : posix.normalize(`${base}/${decoded}`);
}

/** An `EpubZip` view of a `ZipArchive`, reading each entry only when asked. */
function epubZipFromArchive(archive: ZipArchive): EpubZip {
  const files = Object.fromEntries(archive.files().map((entry) => [entry.name, entry]));
  return {
    files,
    file(name: string): EpubZipFile | null {
      if (!archive.has(name)) return null;
      const read = async (type: 'string' | 'uint8array') => {
        const bytes = await archive.read(name);
        return type === 'string'
          ? bytes.toString('utf8')
          : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      };
      return { async: read as EpubZipFile['async'] };
    },
  };
}

async function spineLength(buf: Buffer): Promise<number | null> {
  try {
    return await spineLengthOf(await ZipArchive.openBuffer(buf));
  } catch (err) {
    const { log } = await import('../../lib/log.ts');
    log.warn({ err: err instanceof Error ? err.message : String(err) }, 'could not read the epub spine');
    return null;
  }
}

async function spineLengthOf(archive: ZipArchive): Promise<number | null> {
  try {
    // No titles: the spine is the only thing a scan needs, and skipping the NCX
    // and nav parse is the difference between one document per book and three.
    const { spine } = await readPackageWith(archive, false);
    return spine.length || null;
  } catch (err) {
    // Returning null silently here was how the spine length went missing for
    // every book while the test suite stayed green: `null` is also the legitimate
    // answer for a format that cannot know its length, so the two are
    // indistinguishable downstream. Log it so a real failure is visible.
    const { log } = await import('../../lib/log.ts');
    log.warn({ err: err instanceof Error ? err.message : String(err) }, 'could not read the epub spine');
    return null;
  }
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

interface ChapterContext {
  /** Archive path of the chapter being served. */
  path: string;
  /** Directory the chapter's relative references resolve against. */
  baseDir: string;
  assetUrl: (archivePath: string, fragment: string) => string;
  exists: (archivePath: string) => boolean;
}

/**
 * Turn an archive chapter into a document a WebView can render standalone.
 *
 * Two transforms, both about the same problem — the document is being served
 * from outside the container, so anything it refers to relatively is broken:
 *
 *  1. Rewrite relative `src`/`href` to absolute asset URLs.
 *  2. Publish the chapter's own URLs as CSS custom properties. The container
 *     image is displayed in a Shadow DOM, where `:root` is not the element that
 *     ends up holding the CSS variables, so a publisher's
 *     `background-image: var(--reader-chapter-dir)` would silently do nothing
 *     without a `<style>` inside the container to anchor them.
 *
 * `exists` guards transform 1: absolute URLs, `data:` URIs, in-document anchors
 * and mail links are skipped, which is what keeps footnotes and outbound links
 * alive instead of turning them into dead asset requests.
 */
export function rewriteChapterDocument(xhtml: string, chapter: ChapterContext): string {
  const withAssets = rewriteRelativeReferences(xhtml, chapter.baseDir, chapter.assetUrl, chapter.exists);
  return injectReaderAssets(withAssets, chapter);
}

/**
 * The only markup the server adds to a book.
 *
 * Deliberately declarative: two variable definitions a publisher's stylesheet
 * may consume, and nothing else. No layout rule, no font choice, no margin
 * override — those would flatten exactly the typography this product exists to
 * preserve.
 */
function injectReaderAssets(xhtml: string, chapter: ChapterContext): string {
  const vars = [
    '--reader-chapter-url: url("' + escapeAttribute(chapter.assetUrl(chapter.path, '')) + '");',
    '--reader-parent-url: url("' + escapeAttribute(chapter.assetUrl(chapter.baseDir, '')) + '");',
  ].join('');
  const style = `<style id="reader-vars">:root{${vars}}</style>`;
  // Appended at the end of the document so it follows the publisher's own
  // stylesheets in source order and wins on equal specificity, without needing
  // `!important` gymnastics.
  if (/<\/body>/i.test(xhtml)) return xhtml.replace(/<\/body>/i, `${style}</body>`);
  if (/<\/html>/i.test(xhtml)) return xhtml.replace(/<\/html>/i, `${style}</html>`);
  return `${xhtml}${style}`;
}

/**
 * Rewrite relative `src`/`href` attributes to absolute asset URLs.
 *
 * A chapter arrives as XHTML with references relative to the OPF's directory
 * (`images/pic.png`). The client fetched that document from the asset endpoint,
 * not from inside the archive, so left alone every image, stylesheet and font
 * resolves to a 404 and the book renders as unstyled text with broken images.
 *
 * `resolve` reports whether the target exists inside the archive. That check is
 * what keeps the rewrite safe: absolute URLs, `data:` URIs, in-document anchors
 * (`#note7`) and mail links are skipped, so footnotes and outbound links keep
 * working instead of being turned into dead asset requests.
 */
export function rewriteRelativeReferences(
  xhtml: string,
  baseDir: string,
  assetUrl: (archivePath: string, fragment: string) => string,
  resolve: (archivePath: string) => unknown,
): string {
  return xhtml.replace(
    /\b(src|href|poster)\s*=\s*("([^"]*)"|'([^']*)')/gi,
    (full: string, attr: string, _quoted: string, doubleQuoted?: string, singleQuoted?: string) => {
      const value = doubleQuoted ?? singleQuoted ?? '';
      if (!value) return full;
      // A scheme (`https:`, `data:`, `mailto:`), a protocol-relative URL or a
      // bare fragment is not something we can or should resolve.
      if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(value)) return full;

      const [path, fragment] = splitFragment(value);
      if (!path) return full;
      const resolved = posix.normalize(baseDir === '.' ? path : `${baseDir}/${path}`);
      if (!resolve(resolved)) return full;

      return `${attr}="${escapeAttribute(assetUrl(resolved, fragment))}"`;
    },
  );
}

/** Escape a URL for embedding in a double-quoted attribute. */
function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function splitFragment(value: string): [string, string] {
  const index = value.indexOf('#');
  if (index < 0) return [value, ''];
  return [value.slice(0, index), value.slice(index + 1)];
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

void Readable;
