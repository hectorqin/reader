import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { fileHandlerForExtension } from '../src/indexer/formats/index.ts';
import { inlineStylesheets } from '../src/indexer/formats/epub.ts';

async function epub(files: Record<string, string>): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    'OEBPS/content.opf',
    '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">x</dc:identifier><dc:title>T</dc:title></metadata><manifest><item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>',
  );
  for (const [name, body] of Object.entries(files)) zip.file(name, body);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('an EPUB chapter carries its linked stylesheets, with their own urls resolved from the stylesheet', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'epub-css-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const absPath = join(dir, 'book.epub');
  await writeFile(
    absPath,
    await epub({
      'OEBPS/styles/book.css':
        '@font-face { src: url("../fonts/a.ttf"); } p { color: red; background: url(../images/bg.png#x); } .e { background: url(https://example.com/x.png); } /* </style> */',
      'OEBPS/fonts/a.ttf': 'font',
      'OEBPS/images/bg.png': 'png',
      'OEBPS/text/c1.xhtml':
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" type="text/css" href="../styles/book.css"/><link rel="alternate stylesheet" href="../styles/book.css"/><link rel="stylesheet" href="../styles/missing.css"/></head><body><p>正文</p></body></html>',
    }),
  );
  const handler = fileHandlerForExtension('epub')!;
  const payload = await handler.asset(
    { relPath: 'book.epub', absPath, bookId: 'b1' },
    { ref: 'xhtml:OEBPS/text/c1.xhtml' },
  );
  const html = payload.data!.toString('utf8');
  const base = '/api/v1/books/b1/assets?__reader-book-resource__=1&ref=';
  assert.ok(
    html.includes(
      `<style data-href="OEBPS/styles/book.css">@font-face { src: url("${base}OEBPS%2Ffonts%2Fa.ttf"); } p { color: red; background: url(${base}OEBPS%2Fimages%2Fbg.png#x); }`,
    ),
    html,
  );
  // Another host stays as written (the reader drops it), and a style end inside the CSS cannot close the block.
  assert.ok(html.includes('url(https://example.com/x.png)'));
  assert.ok(html.includes('/* <\\/style> */</style>'));
  // An alternate stylesheet is not applied, and a missing one is left for the reader to ignore.
  assert.match(html, /<link rel="alternate stylesheet"/);
  assert.match(html, /href="\.\.\/styles\/missing\.css"/);
});

test('without stylesheet links a chapter is unchanged', async () => {
  const html = '<html><head><title>t</title></head><body><p>x</p></body></html>';
  assert.equal(
    await inlineStylesheets(html, 'OEBPS', {
      exists: () => true,
      size: () => 1,
      read: async () => 'p{}',
      assetUrl: (p) => p,
    }),
    html,
  );
});

test('a linked stylesheet inlines its @import chain, each file resolving its own references (#747)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'epub-css-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const absPath = join(dir, 'book.epub');
  await writeFile(
    absPath,
    await epub({
      'OEBPS/styles/book-style.css':
        '@charset "utf-8";\n@import "style-reset.css";\n@import url(\'base/style-standard.css\') screen and (min-width: 1px);\n@import "loop.css";\n@import "missing.css";\n@import url(https://example.com/x.css);\n.own { color: red; }',
      'OEBPS/styles/style-reset.css': 'html { margin: 0; }',
      'OEBPS/styles/base/style-standard.css': '.fit { height: 100%; background: url(../../images/bg.png); }',
      'OEBPS/styles/loop.css': '@import "book-style.css"; @import "loop.css"; .loop { color: blue; }',
      'OEBPS/images/bg.png': 'png',
      'OEBPS/text/c1.xhtml':
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="../styles/book-style.css"/></head><body><p><img class="fit" src="../images/bg.png"/></p></body></html>',
    }),
  );
  const handler = fileHandlerForExtension('epub')!;
  const payload = await handler.asset(
    { relPath: 'book.epub', absPath, bookId: 'b1' },
    { ref: 'xhtml:OEBPS/text/c1.xhtml' },
  );
  const html = payload.data!.toString('utf8');
  const style = /<style data-href="OEBPS\/styles\/book-style\.css">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
  const base = '/api/v1/books/b1/assets?__reader-book-resource__=1&ref=';
  assert.ok(style.includes('html { margin: 0; }'), style);
  assert.ok(
    style.includes(
      `@media screen and (min-width: 1px) {\n.fit { height: 100%; background: url(${base}OEBPS%2Fimages%2Fbg.png); }\n}`,
    ),
    style,
  );
  assert.ok(style.includes('.loop { color: blue; }'), style);
  assert.ok(style.indexOf('html { margin: 0; }') < style.indexOf('.own { color: red; }'));
  // No relative import is left for the browser to fetch from the site root, and a cycle is cut.
  assert.doesNotMatch(style, /@import\s+["']/);
  assert.doesNotMatch(style, /missing\.css|book-style\.css|@charset/);
  assert.equal(style.match(/\.own \{/g)?.length, 1);
  assert.ok(style.includes('@import url(https://example.com/x.css);'));
});
