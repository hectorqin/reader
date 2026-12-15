import { t } from '../shared/i18n/index.ts';
import { LocalizedError } from './localized-error.ts';
import { parseNavigation } from './navigation.ts';
import { BookArchive, dirnameOf, extensionOf, resolveHref } from './zip.ts';
import type { BookDoc, LoadContext, Resource, Section, TocEntry } from './types.ts';

/**
 * EPUB loader.
 *
 * Design commitments, in order of how much they matter:
 *
 * 1. **Author styles are preserved.** No stylesheet is filtered out, no
 *    property is overridden by default. The product's whole differentiation is
 *    faithful rendering of a carefully typeset book (§9), and the fastest way to
 *    destroy that is to inject a "reading theme" that resets fonts and margins.
 *    The user-facing controls in `styles/reader.css` are opt-in variables that
 *    default to `inherit`.
 *
 * 2. **Resources resolve exactly like the book expects.** Hrefs are resolved
 *    against the OPF base (and against each content document's own directory for
 *    relative links), including percent-encoding, because the alternative —
 *    rewriting `src` attributes with a regex — breaks on the first book that
 *    uses a data URI, a fragment-only link or a remote font.
 *
 * 3. **Unreadable documents degrade individually.** A malformed chapter is
 *    replaced with a placeholder; the rest of the book still opens. Books in a
 *    self-hosted library are frequently hand-edited, so per-file failure is the
 *    normal case, not an edge case.
 */

const CONTAINER_PATH = 'META-INF/container.xml';

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

interface Package {
  opfPath: string;
  baseDir: string;
  version: string;
  manifest: ManifestItem[];
  spine: string[];
  direction: 'ltr' | 'rtl';
}

export async function loadEpub(ctx: LoadContext): Promise<BookDoc> {
  const archive = await BookArchive.open(ctx.bytes);
  const pkg = await readPackage(archive);

  const resources = new Map<string, Resource>();
  for (const item of pkg.manifest) {
    const path = resolveHref(pkg.baseDir, item.href);
    resources.set(path, {
      path,
      mediaType: item.mediaType || mediaTypeFor(path),
      bytes: async () => (await archive.bytes(path)) ?? new Uint8Array(),
    });
  }
  // Some books reference files that the manifest forgot to declare. Registering
  // every archive entry costs nothing and rescues those.
  for (const name of archive.names()) {
    if (resources.has(name)) continue;
    resources.set(name, {
      path: name,
      mediaType: mediaTypeFor(name),
      bytes: async () => (await archive.bytes(name)) ?? new Uint8Array(),
    });
  }

  // A stylesheet another one imports is applied where it is imported, not again on
  // its own: injected twice, its rules would come back *after* the ones that were
  // written to override them.
  const sheets: Array<{ path: string; css: string }> = [];
  const imported = new Set<string>();
  for (const item of pkg.manifest) {
    if (item.mediaType !== 'text/css') continue;
    const path = resolveHref(pkg.baseDir, item.href);
    const css = await resolveStylesheet(path, (target) => archive.text(target), [], imported);
    if (css) sheets.push({ path, css });
  }
  const styles = sheets.filter((sheet) => !imported.has(sheet.path)).map((sheet) => sheet.css);

  const sections: Section[] = [];
  const spinePaths =
    pkg.spine.length > 0
      ? pkg.spine
          .map((id) => {
            const item = pkg.manifest.find((candidate) => candidate.id === id);
            return item ? resolveHref(pkg.baseDir, item.href) : null;
          })
          .filter((path): path is string => path !== null)
      : // No usable spine: fall back to every XHTML document in archive order. It
        // is a guess at reading order, but it is strictly better than an empty book.
        archive
          .names()
          .filter((name) => /\.x?html?$/i.test(name))
          .sort();

  for (const path of spinePaths) {
    const raw = await archive.text(path);
    if (raw === null) continue;
    const baseDir = dirnameOf(path);
    sections.push({
      id: path,
      label: '',
      html: rewriteDocument(raw, baseDir),
      depth: 0,
      size: raw.length,
    });
  }

  const toc = await readToc(archive, pkg, sections);
  applyTocLabels(sections, toc);

  return {
    format: 'epub',
    layout: 'reflowable',
    // Reflow cannot be delegated: the WebView is the only engine here that can
    // lay out the book's own CSS, and that is the product's core claim.
    render: 'reflowable',
    direction: pkg.direction,
    sections,
    toc,
    styles,
    resources,
    orderedByBook: pkg.spine.length > 0,
  };
}

/**
 * Rewrites a content document so its own relative links keep working once the
 * document is injected into a page whose base URL is not the book's.
 *
 * Only `src`/`href` on specific attributes are touched. Scoped selectors and
 * inline styles are left alone on purpose.
 */
export function rewriteDocument(html: string, baseDir: string): string {
  return html
    .replace(
      /(\ssrc\s*=\s*")([^"]*)(")/gi,
      (_m, pre: string, value: string, post: string) => `${pre}${rewriteUrl(value, baseDir)}${post}`,
    )
    .replace(
      /(\ssrc\s*=\s*')([^']*)(')/gi,
      (_m, pre: string, value: string, post: string) => `${pre}${rewriteUrl(value, baseDir)}${post}`,
    )
    .replace(
      /(\shref\s*=\s*")([^"]*)(")/gi,
      (_m, pre: string, value: string, post: string) => `${pre}${rewriteUrl(value, baseDir)}${post}`,
    )
    .replace(
      /(\shref\s*=\s*')([^']*)(')/gi,
      (_m, pre: string, value: string, post: string) => `${pre}${rewriteUrl(value, baseDir)}${post}`,
    )
    .replace(
      /(\s*srcset\s*=\s*")([^"]*)(")/gi,
      (_m, pre: string, value: string, post: string) => `${pre}${rewriteSrcset(value, baseDir)}${post}`,
    );
}

function rewriteSrcset(value: string, baseDir: string): string {
  return value
    .split(',')
    .map((part) => {
      const trimmed = part.trim();
      if (trimmed === '') return trimmed;
      const [url, ...descriptor] = trimmed.split(/\s+/);
      return [rewriteUrl(url ?? '', baseDir), ...descriptor].join(' ');
    })
    .join(', ');
}

/**
 * Injects a `reader-res:` scheme so the injected document cannot accidentally
 * load a remote URL. Local resources are served from memory by the renderer;
 * anything absolute is left as-is and will be blocked by the page's CSP, which
 * keeps a malicious book from phoning home.
 */
function rewriteUrl(value: string, baseDir: string): string {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return value;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return value;
  const resolved = resolveHref(baseDir, trimmed);
  return `reader-res:${resolved}${splitFragment(trimmed)[1]}`;
}

function splitFragment(href: string): [string, string] {
  const index = href.indexOf('#');
  return index === -1 ? [href, ''] : [href.slice(0, index), href.slice(index)];
}

/** CSS needs the same resolution for `url(...)`. */
export function rewriteCss(css: string, cssPath: string): string {
  const baseDir = dirnameOf(cssPath);
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_m, quote: string, value: string) => {
    const rewritten = rewriteUrl(value, baseDir);
    return `url(${quote}${rewritten}${quote})`;
  });
}

const IMPORT_RULE = /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*([^;]*);/gi;
/** `@import` nesting deeper than this is not followed (real books use one or two levels). */
const MAX_IMPORT_DEPTH = 8;

/**
 * A stylesheet with its `url()`s resolved and its `@import`s inlined in place.
 *
 * The book's CSS is injected as `<style>` text, where a relative `@import "reset.css"`
 * resolves against the *page* and is fetched from the site root (#747), so an import
 * inside the archive is replaced by the imported file (resolved from its own folder;
 * a media list becomes an `@media` block). Imports of other origins are left as
 * written, and one that cannot be inlined (missing, a cycle, a `layer`/`supports()`
 * condition) is dropped rather than fetched from the wrong place. Every inlined path
 * is added to `imported`.
 */
async function resolveStylesheet(
  cssPath: string,
  read: (path: string) => Promise<string | null>,
  chain: readonly string[],
  imported: Set<string>,
): Promise<string | null> {
  const css = await read(cssPath);
  if (css === null) return null;
  const parts: string[] = [];
  const nested = [...chain, cssPath];
  let last = 0;
  const source = css.replace(/^\uFEFF/, '').replace(/@charset\s+(['"])[^'"]*\1\s*;/gi, '');
  for (const match of source.matchAll(IMPORT_RULE)) {
    parts.push(rewriteCss(source.slice(last, match.index), cssPath));
    last = match.index + match[0].length;
    const value = (match[2] ?? match[4] ?? '').trim();
    const condition = (match[5] ?? '').trim();
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(value)) {
      parts.push(match[0]);
      continue;
    }
    const path = resolveHref(dirnameOf(cssPath), splitFragment(value)[0]);
    if (!path || nested.includes(path) || nested.length > MAX_IMPORT_DEPTH || /\b(?:layer|supports)\b/i.test(condition))
      continue;
    const inline = await resolveStylesheet(path, read, nested, imported);
    if (inline === null) continue;
    imported.add(path);
    parts.push(condition ? `@media ${condition} {\n${inline}\n}` : inline);
  }
  parts.push(rewriteCss(source.slice(last), cssPath));
  return parts.join('');
}

async function readPackage(archive: BookArchive): Promise<Package> {
  const containerXml = await archive.text(CONTAINER_PATH);
  let opfPath = '';
  if (containerXml) {
    const match = /full-path\s*=\s*"([^"]+)"/i.exec(containerXml) ?? /full-path\s*=\s*'([^']+)'/i.exec(containerXml);
    if (match?.[1]) opfPath = decodeURIComponent(match[1]);
  }
  if (!opfPath) {
    const candidates = archive.names().filter((name) => name.toLowerCase().endsWith('.opf'));
    opfPath = candidates.sort((a, b) => a.length - b.length)[0] ?? '';
  }
  if (!opfPath) throw new LocalizedError(() => t('reader.format.epubNoOpf'));
  const opf = await archive.text(opfPath);
  if (!opf) throw new LocalizedError(() => t('reader.format.epubMissingFile', { path: opfPath }));

  const baseDir = dirnameOf(opfPath);
  const version = /version\s*=\s*"([^"]+)"/i.exec(opf)?.[1] ?? '2.0';
  const pageDirection = /page-progression-direction\s*=\s*"([^"]+)"/i.exec(opf)?.[1];

  const manifest = readManifest(opf);
  const spine = readSpine(opf);

  return {
    opfPath,
    baseDir,
    version,
    manifest,
    spine,
    direction: pageDirection === 'rtl' ? 'rtl' : 'ltr',
  };
}

function readManifest(opf: string): ManifestItem[] {
  const items: ManifestItem[] = [];
  const manifestBlock = /<manifest\b[^>]*>([\s\S]*?)<\/manifest>/i.exec(opf)?.[1] ?? opf;
  const itemPattern = /<item\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemPattern.exec(manifestBlock)) !== null) {
    const attrs = match[1] ?? '';
    const id = attr(attrs, 'id');
    const href = attr(attrs, 'href');
    if (!id || !href) continue;
    items.push({
      id,
      href,
      mediaType: attr(attrs, 'media-type'),
      properties: attr(attrs, 'properties').split(/\s+/).filter(Boolean),
    });
  }
  return items;
}

function readSpine(opf: string): string[] {
  const block = /<spine\b[^>]*>([\s\S]*?)<\/spine>/i.exec(opf)?.[1];
  if (!block) return [];
  const ids: string[] = [];
  const pattern = /<itemref\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(block)) !== null) {
    const attrs = match[1] ?? '';
    if (/\blinear\s*=\s*"no"/i.test(attrs)) continue;
    const idref = attr(attrs, 'idref');
    if (idref) ids.push(idref);
  }
  return ids;
}

function attr(attrs: string, name: string): string {
  const doubleQuoted = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
  if (doubleQuoted?.[1] !== undefined) return doubleQuoted[1];
  const singleQuoted = new RegExp(`${name}\\s*=\\s*'([^']*)'`, 'i').exec(attrs);
  return singleQuoted?.[1] ?? '';
}

/**
 * Table of contents, from EPUB 3 `nav` first then the EPUB 2 NCX.
 *
 * Reading order comes from the manifest, not from the TOC: plenty of books have
 * a TOC that lists only some chapters, and dropping the rest would hide content.
 * The TOC is used for labels and the navigation panel only.
 */
async function readToc(archive: BookArchive, pkg: Package, sections: Section[]): Promise<TocEntry[]> {
  const navItem = pkg.manifest.find((item) => item.properties.includes('nav'));
  if (navItem) {
    const navPath = resolveHref(pkg.baseDir, navItem.href);
    const navHtml = await archive.text(navPath);
    if (navHtml) {
      const entries = parseNav(navHtml, dirnameOf(navPath), sections);
      if (entries.length > 0) return entries;
    }
  }

  const ncxItem =
    pkg.manifest.find((item) => item.mediaType === 'application/x-dtbncx+xml') ??
    pkg.manifest.find((item) => extensionOf(item.href) === 'ncx');
  if (ncxItem) {
    const ncxPath = resolveHref(pkg.baseDir, ncxItem.href);
    const ncxXml = await archive.text(ncxPath);
    if (ncxXml) {
      const entries = parseNcx(ncxXml, dirnameOf(ncxPath), sections);
      if (entries.length > 0) return entries;
    }
  }

  return sections.map((section) => ({ id: section.id, label: section.label, depth: 0 }));
}

function navigationEntries(xml: string, kind: 'nav' | 'ncx', baseDir: string, sections: Section[]): TocEntry[] {
  return parseNavigation(xml, kind).flatMap((entry) => {
    const resolved = resolveHref(baseDir, entry.href);
    const id = matchSectionId(resolved, sections);
    const fragment = entry.href.includes('#') ? entry.href.slice(entry.href.indexOf('#')) : '';
    return id ? [{ id: id + fragment, label: entry.title, depth: entry.depth }] : [];
  });
}
function parseNav(html: string, baseDir: string, sections: Section[]): TocEntry[] {
  return navigationEntries(html, 'nav', baseDir, sections);
}
function parseNcx(xml: string, baseDir: string, sections: Section[]): TocEntry[] {
  return navigationEntries(xml, 'ncx', baseDir, sections);
}

/** Matches a TOC href to a section, tolerating fragment-only links. */
function matchSectionId(resolved: string, sections: Section[]): string | null {
  const path = resolved.split('#')[0]!;
  if (path === '') return sections[0]?.id ?? null;
  const exact = sections.find((section) => section.id === path);
  if (exact) return exact.id;
  const normalised = path.replace(/^\.?\//, '').toLowerCase();
  return sections.find((section) => section.id.replace(/^\.?\//, '').toLowerCase() === normalised)?.id ?? null;
}

function applyTocLabels(sections: Section[], toc: TocEntry[]): void {
  const depthById = new Map([...toc].reverse().map((entry) => [entry.id.split('#')[0], entry]));
  // A file the contents do not name carries on the chapter before it — an
  // illustration on a page of its own, the rest of the text — and takes its label
  // (#750). Files before the first named one continue nothing and fall through to
  // the document's own heading below.
  let chapter: { label: string; depth: number } | null = null;
  for (const section of sections) {
    const entry = depthById.get(section.id);
    if (entry && entry.label) {
      section.label = entry.label;
      section.depth = entry.depth;
      chapter = entry;
    } else if (chapter) {
      section.label = chapter.label;
      section.depth = chapter.depth;
      section.continues = true;
    }
  }
  // Chapters missing from the TOC still need a label for the progress bar and
  // the "current chapter" readout, so derive one from the document itself.
  for (const section of sections) {
    if (section.label) continue;
    const heading = section.html ? /<h[1-3][^>]*>([\s\S]{0,120}?)<\/h[1-3]>/i.exec(section.html)?.[1] : undefined;
    const title = section.html ? /<title[^>]*>([\s\S]{0,120}?)<\/title>/i.exec(section.html)?.[1] : undefined;
    section.label = stripTags(heading ?? title ?? '') || section.id.split('/').pop() || section.id;
  }
}

function stripTags(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mediaTypeFor(path: string): string {
  switch (extensionOf(path)) {
    case 'xhtml':
    case 'html':
    case 'htm':
      return 'application/xhtml+xml';
    case 'css':
      return 'text/css';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'svg':
      return 'image/svg+xml';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'ttf':
      return 'font/ttf';
    case 'otf':
      return 'font/otf';
    case 'woff':
      return 'font/woff';
    case 'woff2':
      return 'font/woff2';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'mp4':
      return 'video/mp4';
    case 'js':
      return 'text/javascript';
    case 'ncx':
      return 'application/x-dtbncx+xml';
    default:
      return 'application/octet-stream';
  }
}
