import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { chromium } from 'playwright';
import JSZip from 'jszip';
import { reviewUserManagement } from './user-management.mjs';
import { openDatabase } from '../../../server/src/db/index.ts';
import { buildApp } from '../../../server/src/http/app.ts';
import { Scanner } from '../../../server/src/indexer/scanner.ts';
import { UserService } from '../../../server/src/services/users.ts';
import { ShelfService } from '../../../server/src/services/shelf.ts';
import { SyncService } from '../../../server/src/services/sync.ts';
import { TtsService } from '../../../server/src/services/tts.ts';
import { BrowseService } from '../../../server/src/services/browse.ts';
import { REVIEW_BROWSER_ARGS } from './locale.mjs';
const repo = resolve(import.meta.dirname, '../../..'),
  root = await mkdtemp(join(tmpdir(), 'reader-p1-'));
const shots = process.env.UI_REVIEW_DIR ? resolve(process.env.UI_REVIEW_DIR) : join(repo, 'artifacts/ui-review/p1');
const config = {
  booksDir: join(root, 'books'),
  dataDir: join(root, 'data'),
  host: '127.0.0.1',
  port: 0,
  jwtSecret: 'isolated-p1-test-secret',
  accessTokenTtl: 86400,
  refreshTokenTtl: 86400,
  scanInterval: 0,
  watchInterval: 0,
  logLevel: 'silent',
  publicUrl: '',
  corsOrigins: [],
  webDir: join(repo, 'web/dist'),
};
let app, db, browser;
try {
  await Promise.all([mkdir(config.booksDir), mkdir(config.dataDir), mkdir(shots, { recursive: true })]);
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>');
  zip.file(
    'book.opf',
    '<package version="3.0"><metadata><dc:title>阅读工具测试</dc:title><dc:creator>测试</dc:creator></metadata><manifest><item id="c" href="chapter.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="c"/></spine></package>',
  );
  zip.file(
    'nav.xhtml',
    '<html><body><nav epub:type="toc"><ol><li><a href="chapter.xhtml#one">第一层</a><ol><li><a href="chapter.xhtml#two">第二层</a><ol><li><a href="chapter.xhtml#three">第三层</a></li></ol></li></ol></li></ol></nav></body></html>',
  );
  zip.file(
    'chapter.xhtml',
    '<html><body><h1 id="one">第一层</h1><p>这里是需要纠错的文字，检索目标一。</p>' +
      Array.from({ length: 24 }, (_, i) => '<p>这是用于测试阅读定位的正文段落，第 ' + i + ' 段。</p>').join('') +
      '<h2 id="two">第二层</h2><p>检索目标二。</p><h3 id="three">第三层</h3><p>结尾。</p></body></html>',
  );
  await writeFile(join(config.booksDir, 'test.epub'), await zip.generateAsync({ type: 'nodebuffer' }));
  await writeFile(join(config.booksDir, 'test.txt'), '前言\n@@ 第一章\n正文一\n@@ 第二章\n正文二');
  db = openDatabase(config);
  const ctx = { config, db };
  app = buildApp(ctx);
  ctx.log = app.log;
  ctx.scanner = new Scanner(db, config, { info() {}, warn() {} });
  ctx.users = new UserService(db, config);
  ctx.shelf = new ShelfService(db);
  ctx.sync = new SyncService(db, ctx.shelf);
  ctx.tts = new TtsService(config);
  ctx.browse = new BrowseService(db, config, ctx.shelf);
  await ctx.scanner.scan();
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { username: 'p1-reader', password: 'password123' },
  });
  assert.equal(registered.statusCode, 201);
  const books = db.all('SELECT id,format FROM books'),
    epub = books.find((b) => b.format === 'epub'),
    txt = books.find((b) => b.format === 'txt');
  browser = await chromium.launch({
    headless: true,
    args: REVIEW_BROWSER_ARGS,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }),
    page = await context.newPage();
  page.setDefaultTimeout(12000);
  await context.addInitScript(() =>
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true }),
  );
  const errors = [],
    requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => requests.push(r.url()));
  const button = (name) => page.getByRole('button', { name, exact: true });
  await context.route('**/api/v1/instance', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), registrationOpen: true } });
  });
  await page.goto(base + '/#/shelf');
  await page.locator('.login-card').waitFor();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: join(shots, 'login-' + width + '.png') });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button('注册新账号').click();
  await page.getByLabel('显示名（可选）').waitFor();
  await page.screenshot({ path: join(shots, 'register-390.png') });
  await button('返回登录').click();
  await context.unroute('**/api/v1/instance');
  await page.locator('input[autocomplete=username]').fill('p1-reader');
  await page.locator('input[type=password]').fill('password123');
  await page.locator('button[type=submit]').click();
  await page.locator('.shelf-screen').waitFor();
  await context.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'TEMPORARY', message: 'retry later' } }),
    }),
  );
  await page.reload();
  await page.locator('.shelf-screen').waitFor();
  await context.unroute('**/api/v1/auth/me');
  await page.reload();
  await page.locator('.shelf-screen').waitFor();
  await reviewUserManagement(context, page, base, shots);
  await page.goto(base + '/#/book/' + epub.id);
  await page.locator('book-content h1').waitFor();
  assert.ok(await button('设置').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
  await button('工具').click();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: join(shots, 'tools-' + width + '.png') });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await button('笔记').click();
  assert.equal(await page.locator('.reading-note-editor').count(), 0);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: join(shots, 'notes-empty-' + width + '.png') });
    assert.ok(
      await page
        .locator('.reading-tool-tabs')
        .evaluate((el) => new Set([...el.children].map((b) => b.getBoundingClientRect().top)).size === 1),
    );
    assert.equal(await page.getByRole('dialog').evaluate((el) => el.scrollWidth > el.clientWidth), false);
  }
  await button('添加当前位置书签').click();
  await button('已添加当前位置书签').waitFor();
  assert.equal(await button('已添加当前位置书签').isDisabled(), true);
  await button('编辑').click();
  await page.getByLabel('批注', { exact: true }).fill('读到这里');
  await button('保存修改').click();
  await page.locator('.reading-note-comment').getByText('读到这里', { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(shots, 'notes-bookmark-390.png') });
  await button('高亮与批注').click();
  assert.equal(await page.locator('.reading-note-list li').count(), 0);
  await button('全部').click();
  await button('删除笔记').click();
  assert.equal(await page.locator('.reading-note-list li').count(), 1);
  await button('取消').click();
  await button('删除笔记').click();
  await button('确认删除').click();
  await page.getByText('还没有阅读记录', { exact: true }).waitFor();
  await button('书内搜索').click();
  const assetsBefore = requests.filter((url) => url.includes('/assets?')).length;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('关键词', { exact: true }).fill('检索目标');
  await button('搜索全文').click();
  await page.locator('.reading-tool-results li').nth(1).waitFor();
  assert.ok(requests.some((url) => url.includes('/search?q=')));
  assert.equal(requests.filter((url) => url.includes('/assets?')).length, assetsBefore);
  await page.locator('.reading-tool-results li button').nth(1).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.ok(
    (await page
      .locator('book-content')
      .evaluate((host) => host.shadowRoot.querySelectorAll('[data-reader-mark="search"]').length)) > 0,
  );
  await button('工具').click();
  await button('返回原阅读位置').click();
  await button('目录').click();
  await page.getByRole('button', { name: '第三层', exact: false }).last().waitFor();
  await page.getByRole('button', { name: '第一层 折叠', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '第三层', exact: false }).count(), 0);
  await page.getByRole('button', { name: '第一层 展开', exact: true }).click();
  await page.getByRole('button', { name: /3.*第三层/ }).click();
  await button('工具').click();
  await button('离线缓存').click();
  await button('下载 / 继续').click();
  await page.getByText('整书已可离线阅读', { exact: false }).waitFor();
  await page.screenshot({ path: join(shots, 'offline.png') });
  await page.locator('dialog[open] .sheet-close').last().click();
  await context.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await page.reload();
  await page.locator('book-content h1').waitFor();
  await button('工具').click();
  await page.getByLabel('关键词', { exact: true }).fill('检索目标');
  await button('搜索全文').click();
  await page.locator('.reading-tool-results li').nth(1).waitFor();
  await page.getByText('离线搜索（仅已缓存内容）', { exact: false }).waitFor();
  await page.locator('dialog[open] .sheet-close').last().click();
  await context.unroute('**/api/**');
  // Select actual shadow DOM text, then create a persisted personal correction.
  await page.locator('book-content').evaluate((host) => {
    const node = host.shadowRoot.querySelector('p').firstChild;
    const range = document.createRange();
    range.setStart(node, 3);
    range.setEnd(node, 7);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.getByRole('toolbar', { name: '选中文字操作' }).waitFor();
  await page.screenshot({ path: join(shots, 'selection-toolbar-390.png') });
  // Mobile selection handles and automatic scrolling must preserve the selection.
  await page.locator('book-content').evaluate((host) => {
    host.dispatchEvent(new Event('scroll'));
  });
  await page.waitForTimeout(250);
  assert.equal(
    await page.locator('book-content').evaluate((host) => host.shadowRoot.getSelection().toString()),
    '需要纠错',
  );
  await page.getByRole('toolbar', { name: '选中文字操作' }).waitFor();
  await page
    .locator('book-content p')
    .first()
    .dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true, composed: true });
  assert.equal(
    await page.locator('book-content').evaluate((host) => host.shadowRoot.getSelection().toString()),
    '需要纠错',
  );
  await page
    .locator('book-content p')
    .first()
    .dispatchEvent('pointercancel', { pointerType: 'touch', bubbles: true, composed: true });
  await page.locator('book-content p').first().dispatchEvent('touchend', { bubbles: true, composed: true });
  await page.getByRole('toolbar', { name: '选中文字操作' }).waitFor();
  await button('批注').click();
  await page.getByLabel('批注', { exact: true }).fill('跨设备批注测试');
  await button('绿色').click();
  await page.screenshot({ path: join(shots, 'annotation-editor-390.png') });
  await button('保存批注').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const mark = page.locator('book-content [data-reader-mark="note"]').first();
  await mark.waitFor();
  await mark.scrollIntoViewIfNeeded();
  const beforeClick = await page.locator('book-content').evaluate((el) => el.scrollTop);
  await mark.tap();
  await page.getByRole('dialog', { name: '批注详情' }).waitFor();
  assert.equal(await page.locator('book-content').evaluate((el) => el.scrollTop), beforeClick);
  await page.getByText('跨设备批注测试', { exact: true }).waitFor();
  await page.screenshot({ path: join(shots, 'annotation-detail-390.png') });
  await button('编辑批注').click();
  await page.getByLabel('批注', { exact: true }).fill('编辑后的批注');
  await button('保存批注').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await mark.click();
  await page.getByText('编辑后的批注', { exact: true }).waitFor();
  await button('删除').click();
  await button('确认删除').click();
  await mark.waitFor({ state: 'detached' });
  // Embedded engines can omit ShadowRoot.getSelection; document composed ranges must still work.
  await page
    .locator('book-content')
    .evaluate((host) =>
      Object.defineProperty(host.shadowRoot, 'getSelection', { value: undefined, configurable: true }),
    );
  await page.locator('book-content').evaluate((host) => {
    const node = host.shadowRoot.querySelector('p').firstChild;
    const range = document.createRange();
    range.setStart(node, 3);
    range.setEnd(node, 7);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.getByRole('toolbar', { name: '选中文字操作' }).waitFor();
  await button('关闭选区工具').click();
  await page.locator('book-content').evaluate((host) => {
    delete host.shadowRoot.getSelection;
  });
  await page.locator('book-content').evaluate((host) => {
    const node = host.shadowRoot.querySelector('p').firstChild;
    const range = document.createRange();
    range.setStart(node, 3);
    range.setEnd(node, 7);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await button('工具').click();
  await button('内容整理').click();
  await page.getByLabel('替换为', { exact: true }).fill('已经修正');
  await button('保存纠错 / 过滤').click();
  await page.getByText('纠错已保存，正文已更新').waitFor();
  await page.locator('dialog[open] .sheet-close').last().click();
  await page.reload();
  await page.locator('book-content p').filter({ hasText: '已经修正' }).waitFor();
  await button('工具').click();
  await button('内容整理').click();
  await button('撤销上一次整理修改').click();
  await page.getByText('已撤销上一次整理修改').waitFor();
  await page.locator('dialog[open] .sheet-close').last().click();
  assert.ok(!(await page.locator('book-content p').first().innerText()).includes('已经修正'));
  await page.goto(base + '/#/book/' + txt.id);
  await page.locator('book-content p').first().waitFor();
  await button('工具').click();
  await button('内容整理').click();
  await page.getByLabel('标题开头').fill('@@');
  await button('预览目录').click();
  await button('应用预览规则').waitFor();
  await page.screenshot({ path: join(shots, 'txt-preview.png') });
  await button('应用预览规则').click();
  await page.getByText('目录规则已保存').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'P1 browser flow passed: search/navigation/highlight, 320–1280px, nested TOC, offline EPUB reopen, persisted correction/undo, TXT preview/apply',
  );
} finally {
  await browser?.close();
  await app?.close();
  db?.close();
  const cleanupRelative = relative(resolve(tmpdir()), resolve(root));
  assert.ok(
    !cleanupRelative.startsWith('..') && !isAbsolute(cleanupRelative) && cleanupRelative.startsWith('reader-p1-'),
  );
  await rm(root, { recursive: true, force: true });
}
