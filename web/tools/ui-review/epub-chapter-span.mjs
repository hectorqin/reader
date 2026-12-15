/**
 * #750 in a real browser against the real server: an EPUB chapter split over
 * several files (the text, a full-page picture, the rest of the text) whose table
 * of contents names only the first file.
 *
 * Turning through the book, the chapter name must not jump to 「第 N 章」 at the
 * picture, and 「本章第 X/Y 页」 must count on across the files and restart only
 * at the next contents entry. The chapter slider must reach a page in another
 * file of the chapter. Checked in scroll and paged mode.
 *
 *   npm run build && npm --prefix ../server run build && node tools/ui-review/epub-chapter-span.mjs
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { chromium } from 'playwright';
import { REVIEW_BROWSER_ARGS } from './locale.mjs';

const repo = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const root = await mkdtemp(join(tmpdir(), 'reader-epub-span-'));
const shots = process.env.UI_REVIEW_DIR
  ? resolve(process.env.UI_REVIEW_DIR)
  : join(repo, 'artifacts/ui-review/epub-chapter-span');
await mkdir(join(root, 'books'));
await mkdir(shots, { recursive: true });

// A 1×1 PNG, stretched to a full page by the picture file's own CSS.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function sampleEpub() {
  const files = ['cover', 'p-001', 'p-002', 'p-003', 'p-009', 'p-010'];
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="item/standard.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    'item/standard.opf',
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:issue-750</dc:identifier><dc:title>分章插图样本</dc:title><dc:creator>测试</dc:creator></metadata><manifest><item id="nav" href="navigation-documents.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="i-002" href="image/i-002.png" media-type="image/png"/>${files
      .map((name) => `<item id="${name}" href="xhtml/${name}.xhtml" media-type="application/xhtml+xml"/>`)
      .join('')}</manifest><spine>${files.map((name) => `<itemref idref="${name}"/>`).join('')}</spine></package>`,
  );
  zip.file(
    'item/navigation-documents.xhtml',
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="xhtml/p-001.xhtml#toc-001">一章</a></li><li><a href="xhtml/p-009.xhtml#toc-002">二章</a></li></ol></nav></body></html>',
  );
  const body = (inner) =>
    `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${inner}</body></html>`;
  const prose = (tag, count) =>
    Array.from(
      { length: count },
      (_v, i) =>
        `<p>${tag}第 ${i + 1} 段。夜色渐深，城中灯火一盏一盏熄灭，只剩远处钟楼还亮着。他沿着河岸慢慢走，听见水声和风声混在一起，像是谁在低声说话。</p>`,
    ).join('');
  zip.file('item/xhtml/cover.xhtml', body('<p>封面</p>'));
  zip.file('item/xhtml/p-001.xhtml', body(`<h1 id="toc-001">一章</h1>${prose('一章', 24)}`));
  zip.file(
    'item/xhtml/p-002.xhtml',
    body('<div style="height:90vh"><img src="../image/i-002.png" alt="插图" style="width:100%;height:100%"/></div>'),
  );
  zip.file('item/xhtml/p-003.xhtml', body(prose('一章续文', 24)));
  zip.file('item/xhtml/p-009.xhtml', body(`<h1 id="toc-002">二章</h1>${prose('二章', 10)}`));
  zip.file('item/xhtml/p-010.xhtml', body(prose('二章续文', 10)));
  zip.file('item/image/i-002.png', PNG);
  return zip.generateAsync({ type: 'nodebuffer' });
}

await writeFile(join(root, 'books', 'issue-750.epub'), await sampleEpub());

const child = spawn(process.execPath, [join(repo, 'server/dist/main.js')], {
  cwd: repo,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env,
    BOOKS_DIR: join(root, 'books'),
    DATA_DIR: join(root, 'data'),
    WEB_DIR: join(repo, 'web/dist'),
    HOST: '127.0.0.1',
    PORT: '0',
    LOG_LEVEL: 'info',
    READER_TOKEN_SECRET: 'epub-chapter-span-browser-fixture',
    SCAN_INTERVAL: '0',
    WATCH_INTERVAL: '0',
  },
});
const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
let logs = '';
child.stderr.on('data', (chunk) => {
  logs += chunk;
});
const lines = createInterface({ input: child.stdout });
let browser;
const errors = [];
try {
  const origin = await new Promise((resolveOrigin, reject) => {
    const timer = setTimeout(() => reject(new Error('fixture start timeout ' + logs)), 30000);
    lines.on('line', (line) => {
      logs += line + '\n';
      try {
        const match = JSON.parse(line).msg?.match(/Server listening at (http:\/\/\S+)/);
        if (match) {
          clearTimeout(timer);
          resolveOrigin(match[1]);
        }
      } catch {}
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('fixture exited ' + logs));
    });
  });
  const call = async (path, method = 'GET', body, token) => {
    const response = await fetch(origin + '/api/v1/' + path, {
      method,
      headers: {
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };
  const { session } = await call('auth/register', 'POST', { username: 'admin', password: 'password123' });
  const token = session.accessToken;
  await call('library/scan', 'POST', undefined, token);
  const { items: books } = await call('books?scope=library', 'GET', undefined, token);
  const book = books.find((entry) => entry.title === '分章插图样本');
  assert.ok(book, 'the sample is in the library: ' + JSON.stringify(books));
  await call('library/browse/shelf', 'POST', { bookIds: [book.id], action: 'add' }, token);
  const { toc } = await call(`books/${book.id}/toc`, 'GET', undefined, token);
  assert.deepEqual(
    toc.map((entry) => entry.title),
    ['一章', '二章'],
    'the contents list each chapter once',
  );

  browser = await chromium.launch({
    headless: true,
    args: REVIEW_BROWSER_ARGS,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/#/shelf');
  await page.locator('input[autocomplete=username]').fill('admin');
  await page.locator('input[type=password]').fill('password123');
  await page.locator('button[type=submit]').click();
  await page.locator('.shelf-screen').waitFor();
  await page.goto(origin + '/#/book/' + book.id);
  await page.locator('book-content').waitFor();
  await page.waitForFunction(() => /本章第/.test(document.querySelector('.progress-page')?.textContent ?? ''));

  const read = () =>
    page.evaluate(() => {
      const host = document.querySelector('book-content');
      const flow = host.shadowRoot.querySelector('.book-flow');
      return {
        chapter: document.querySelector('.reader-book-heading span')?.textContent ?? '',
        page: document.querySelector('.progress-page')?.textContent ?? '',
        first: (flow.querySelector('h1, p, img')?.textContent || flow.querySelector('img')?.alt || '').slice(0, 8),
      };
    });
  const parse = (label) => {
    const match = /本章第\s*(\d+)\/(\d+)\s*页/.exec(label);
    assert.ok(match, 'readout: ' + label);
    return { at: Number(match[1]), of: Number(match[2]) };
  };
  const settle = () => page.waitForTimeout(350);

  /** Turns from the start of the book to 二章, recording every page. */
  async function walk(mode) {
    const trail = [];
    // Back to the cover, then forward page by page.
    for (let guard = 0; guard < 80; guard++) {
      const now = await read();
      trail.push(now);
      if (now.chapter === '二章') break;
      await page.keyboard.press('PageDown');
      await settle();
    }
    const chapterOne = trail.filter((entry) => entry.chapter === '一章');
    assert.ok(chapterOne.length >= 4, mode + ': 一章 spans several pages ' + JSON.stringify(trail));
    // The name never becomes a positional fallback once 一章 has begun.
    const begun = trail.findIndex((entry) => entry.chapter === '一章');
    for (const entry of trail.slice(begun)) {
      assert.ok(['一章', '二章'].includes(entry.chapter), mode + ': chapter name jumped: ' + JSON.stringify(entry));
    }
    // The page number counts on, one at a time, through the picture and the rest of the text.
    const numbers = chapterOne.map((entry) => parse(entry.page));
    numbers.forEach((entry, index) => {
      assert.equal(entry.at, index + 1, mode + ': 一章 pages are continuous ' + JSON.stringify(numbers));
      assert.ok(entry.at <= entry.of, mode + ': within the total ' + JSON.stringify(numbers));
    });
    // By the last page every file has been laid out: the total is measured, and it is the last page.
    const last = numbers[numbers.length - 1];
    assert.equal(last.at, last.of, mode + ': the last page of 一章 is its total ' + JSON.stringify(numbers));
    // The next contents entry starts again from page 1.
    assert.equal(parse(trail[trail.length - 1].page).at, 1, mode + ': 二章 starts at page 1');
    // The picture file was crossed inside the chapter.
    assert.ok(
      chapterOne.some((entry) => entry.first === '插图'),
      mode + ': the picture page was seen inside 一章 ' + JSON.stringify(trail),
    );
    return { trail, total: last.of };
  }

  const results = {};
  for (const mode of ['scroll', 'paged']) {
    if (mode === 'paged') {
      await page.keyboard.press('Escape');
      if ((await page.locator('.reader-screen').getAttribute('data-chrome')) === 'hidden')
        await page.mouse.click(195, 422);
      await page.locator('.reader-actions button', { hasText: '设置' }).click();
      await page.locator('.sheet button', { hasText: '翻页' }).first().click();
      await page.locator('.sheet button[aria-label="关闭"]').click();
      await settle();
    }
    // Back to the cover, the file before the contents' first entry.
    for (let guard = 0; guard < 120 && (await read()).first !== '封面'; guard++) {
      await page.keyboard.press('PageUp');
      await settle();
    }
    const { trail, total } = await walk(mode);
    await page.screenshot({ path: join(shots, `${mode}-chapter-two.png`) });

    // The slider reaches a page in another file of the chapter: back to 一章's start, then drag to its last page.
    for (let guard = 0; guard < 80 && (await read()).chapter === '二章'; guard++) {
      await page.keyboard.press('PageUp');
      await settle();
    }
    if ((await page.locator('.reader-screen').getAttribute('data-chrome')) === 'hidden')
      await page.mouse.click(195, 422);
    await page.locator('.progress-scrubber').waitFor();
    const scrub = async (value) => {
      await page.evaluate((target) => {
        const el = document.querySelector('.progress-scrubber');
        el.value = String(target);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
      await page.waitForTimeout(600);
    };
    await scrub(1);
    let now = await read();
    assert.equal(now.chapter, '一章', mode + ': scrub to page 1 stays in 一章');
    assert.equal(parse(now.page).at, 1, mode + ': scrub to page 1 ' + now.page);
    assert.notEqual(now.first, '插图', mode + ': page 1 is the text, not the picture');
    await scrub(total);
    now = await read();
    await scrub(total);
    assert.deepEqual(
      [now.chapter, parse(now.page).at, parse(now.page).of],
      ['一章', total, total],
      mode + ': scrub to the last page opens the last file of 一章 ' + JSON.stringify(now),
    );
    assert.ok(now.first.startsWith('一章续文'), mode + ': the last page is in p-003 ' + JSON.stringify(now));
    await page.screenshot({ path: join(shots, `${mode}-scrubbed-to-end.png`) });

    // The chapter buttons step between contents entries: 下一章 from 一章 is 二章, and
    // 上一章 from 二章 is the first page of 一章 — never the picture or the rest of the text.
    const chapterButton = (label) => page.locator('button.nav-chapter', { hasText: label });
    await scrub(1);
    await chapterButton('下一章').click();
    await page.waitForFunction(() => document.querySelector('.reader-book-heading span')?.textContent === '二章');
    await settle();
    now = await read();
    assert.deepEqual(
      [now.chapter, parse(now.page).at, now.first],
      ['二章', 1, '二章'],
      mode + ': 下一章 ' + JSON.stringify(now),
    );
    await chapterButton('上一章').click();
    await page.waitForFunction(() => document.querySelector('.reader-book-heading span')?.textContent === '一章');
    await settle();
    now = await read();
    assert.deepEqual(
      [now.chapter, parse(now.page).at, now.first],
      ['一章', 1, '一章'],
      mode + ': 上一章 lands on the chapter start ' + JSON.stringify(now),
    );
    results[mode] = trail.map((entry) => `${entry.chapter} ${entry.page}`);
  }
  assert.deepEqual(errors, []);
  await writeFile(join(shots, 'verification.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  console.log('PASS #750 chapter spanning files: names stay, pages count on, slider crosses files; ' + shots);
} catch (error) {
  console.error(error);
  console.error(logs.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  child.kill();
  await exited;
  await rm(root, { recursive: true, force: true });
}
