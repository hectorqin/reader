import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { fileHandlerForExtension } from '../src/indexer/formats/index.ts';

/**
 * The shape from #750: the table of contents names only the first file of each
 * chapter, and the files in between (a full-page illustration, the rest of the
 * chapter's text) have no entry of their own.
 */
async function sampleEpub(): Promise<Buffer> {
  const files = ['cover', 'p-001', 'p-002', 'p-003', 'p-009', 'p-010'];
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="item/standard.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    'item/standard.opf',
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>T</dc:title></metadata><manifest><item id="nav" href="navigation-documents.xhtml" media-type="application/xhtml+xml" properties="nav"/>${files
      .map((name) => `<item id="${name}" href="xhtml/${name}.xhtml" media-type="application/xhtml+xml"/>`)
      .join('')}</manifest><spine>${files.map((name) => `<itemref idref="${name}"/>`).join('')}</spine></package>`,
  );
  zip.file(
    'item/navigation-documents.xhtml',
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="xhtml/p-001.xhtml#toc-001">一章</a></li><li><a href="xhtml/p-009.xhtml#toc-002">二章</a></li></ol></nav></body></html>',
  );
  const body = (inner: string) => `<html xmlns="http://www.w3.org/1999/xhtml"><body>${inner}</body></html>`;
  zip.file('item/xhtml/cover.xhtml', body('<p>封面</p>'));
  zip.file('item/xhtml/p-001.xhtml', body('<h1 id="toc-001">一章</h1><p>正文</p>'));
  zip.file('item/xhtml/p-002.xhtml', body('<p><img src="../image/i-002.jpg" alt=""/></p>'));
  zip.file('item/xhtml/p-003.xhtml', body('<p>一章的续文</p>'));
  zip.file('item/xhtml/p-009.xhtml', body('<h1 id="toc-002">二章</h1><p>正文</p>'));
  zip.file('item/xhtml/p-010.xhtml', body('<p>二章的续文</p>'));
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('files without a contents entry keep the title of the chapter they continue (#750)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'epub-span-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const absPath = join(dir, 'book.epub');
  await writeFile(absPath, await sampleEpub());
  const handler = fileHandlerForExtension('epub')!;
  const ctx = { relPath: 'book.epub', absPath, bookId: 'b1' };

  const manifest = await handler.manifest!(ctx);
  assert.deepEqual(
    manifest.items.map((item) => item.title),
    // Before the first contents entry there is nothing to continue: the old fallback stays.
    ['第 1 章', '一章', '一章', '一章', '二章', '二章'],
  );
  // The client is told which files continue the chapter before them, so it can page them as one.
  assert.deepEqual(
    manifest.items.map((item) => item.continues === true),
    [false, false, true, true, false, true],
  );
  assert.ok(manifest.items.every((item) => typeof item.size === 'number' && item.size > 0));
  assert.equal(manifest.groups[0]!.title, '第 1 章 – 二章');

  // The table of contents is still the book's own: one entry per chapter, no repeats.
  const toc = await handler.toc!(ctx);
  assert.deepEqual(
    toc.map((entry) => [entry.title, entry.spine]),
    [
      ['一章', 1],
      ['二章', 4],
    ],
  );
});
