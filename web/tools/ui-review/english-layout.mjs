/**
 * English interface layout review (docs/i18n.md §6.4): `npm run ui:review:en`.
 *
 * English wording runs longer than the Chinese the screens were drawn for, so this
 * harness renders the production bundle in a browser whose language is en-US, at a
 * phone and a desktop size, and measures every core screen:
 *
 *   1. the document never scrolls sideways;
 *   2. the controls of every bar (bottom navigation, page-header actions, tab and
 *      segment rows, the reader's chrome) neither overlap one another nor run past
 *      the bar's right edge;
 *   3. no Chinese is left in the visible interface. Chinese that the fixtures
 *      serve (book titles, authors, notes, media names) is data, not wording, and is
 *      allowed: every API response is recorded and a run of Chinese found in the page
 *      passes only if a response carried it. Text marked `lang="zh-CN"` (the
 *      简体中文 choice of the language picker) passes too.
 *
 * It first checks the language choice itself: an English browser with nothing
 * stored gets English, and a stored `reader.locale` of `zh-CN` / `en` wins over it.
 *
 * Screenshots and verification.json go to artifacts/ui-review/english-layout/
 * (git-ignored).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createReviewServer } from './server.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '../../..');
const output = process.env.UI_REVIEW_DIR
  ? resolve(process.env.UI_REVIEW_DIR)
  : join(repo, 'artifacts', 'ui-review', 'english-layout');
const LOCALE_KEY = 'reader.locale';
const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: 'desktop', width: 1280, height: 800, isMobile: false, hasTouch: false },
];
/** Rows of controls whose items must sit side by side inside the row. */
const BAR_SELECTORS = [
  '.app-nav-list',
  '.app-nav-sub',
  '[role="tablist"]',
  '[role="toolbar"]',
  '.segmented',
  '.login-locale',
  '.settings-locale',
  '.reader-actions',
  '.reader-top-actions',
  '.progress-row',
  '.sheet-header',
  '.shelf-head-actions',
  '.sources-header',
  '.home-header',
  '.media-heading',
  '.media-heading-actions',
  '.media-tabs',
  '.media-channel-segments',
  '.media-task-tabs',
  '.media-browse-actions',
  '.notes-actions',
  '.stats-nav',
  '.explore-layout',
  '.file-manager-header',
].join(',');

const waitForServerLine = (child, label) =>
  new Promise((resolvePromise, reject) => {
    let buffer = '';
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`${label} did not start within 30s\n${stderr}`)), 30_000);
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk);
      for (const line of buffer.split(/\r?\n/)) {
        try {
          const value = JSON.parse(line);
          if (value.baseUrl) {
            clearTimeout(timer);
            resolvePromise(value);
            return;
          }
        } catch {
          // Diagnostics before the ready line are not JSON.
        }
      }
      buffer = buffer.slice(-16_000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`${label} exited before ready (${code ?? signal})\n${stderr}`));
    });
  });

async function startMediaFixture() {
  const loader = join(repo, 'server', 'node_modules', 'tsx', 'dist', 'loader.mjs');
  const child = spawn(
    process.execPath,
    ['--import', pathToFileURL(loader).href, join(repo, 'server', 'tools', 'media-review-fixture.ts')],
    {
      cwd: repo,
      env: { ...process.env, MEDIA_REVIEW_TIMEOUT_MS: '600000', MEDIA_REVIEW_MEMBER: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  const ready = await waitForServerLine(child, 'media-review-fixture');
  return { child, ...ready };
}

const json = (route, body, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Every string an API response carried: the fixture data the page may show. */
class DataStrings {
  strings = new Set();
  pending = new Set();
  watch(page) {
    page.on('response', (response) => {
      if (!new URL(response.url()).pathname.startsWith('/api/')) return;
      const task = response
        .text()
        .then((text) => {
          try {
            this.collect(JSON.parse(text));
          } catch {
            this.strings.add(text);
          }
        })
        .catch(() => undefined)
        .finally(() => this.pending.delete(task));
      this.pending.add(task);
    });
  }
  collect(value) {
    if (typeof value === 'string') this.strings.add(value);
    else if (Array.isArray(value)) for (const item of value) this.collect(item);
    else if (value && typeof value === 'object')
      for (const [key, item] of Object.entries(value)) {
        this.strings.add(key);
        this.collect(item);
      }
  }
  async settle() {
    while (this.pending.size) await Promise.all([...this.pending]);
  }
  covers(run) {
    for (const text of this.strings) if (text.includes(run)) return true;
    return false;
  }
}

/** Notes and reading time are not in the reader stand-in server; serve a plausible page of each. */
async function installReaderStubs(page) {
  const now = Date.now();
  await page.route('**/api/v1/library/facets**', (route) => json(route, { authors: [], series: [], formats: [] }));
  await page.route('**/api/v1/books/*/reading-overrides**', (route) => json(route, {}));
  await page.route('**/api/v1/notes/library/tags**', (route) =>
    json(route, {
      tags: [
        { tag: 'philosophy', count: 3 },
        { tag: 'swordsmanship', count: 2 },
      ],
    }),
  );
  await page.route('**/api/v1/notes/library/books**', (route) =>
    json(route, {
      books: [{ bookId: 'review-book', title: '剑来', author: '烽火戏诸侯', count: 3, lastAt: now, reviewed: true }],
    }),
  );
  await page.route('**/api/v1/notes/library?**', (route) =>
    json(route, {
      items: ['highlight', 'note', 'bookmark'].map((type, index) => ({
        id: `note-${index}`,
        bookId: 'review-book',
        type,
        locator: JSON.stringify({ href: 'chapter-1', progression: index / 10 }),
        text: '少年坐在小镇的石桥上，看着溪水流过，心里想着很远的地方。',
        comment: type === 'note' ? 'A comment long enough to wrap onto a second line on a phone screen.' : '',
        color: 'yellow',
        chapterTitle: '第一章 惊蛰',
        tags: index ? ['philosophy'] : [],
        updatedAt: now - index * 3_600_000,
        bookTitle: '剑来',
        bookAuthor: '烽火戏诸侯',
      })),
      total: 3,
      page: 1,
      pageSize: 20,
    }),
  );
  await page.route('**/api/v1/notes/reviews/**', (route) => json(route, { review: null }));
  await page.route(/\/api\/v1\/stats\/reading/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/users'))
      return json(route, { users: [{ userId: 'u1', username: 'review', displayName: 'Reviewer', seconds: 7260 }] });
    const keys = Array.from({ length: 7 }, (_, i) => new Date(now - (6 - i) * 86_400_000).toISOString().slice(0, 10));
    return json(route, {
      series: keys.map((key, i) => ({ key, seconds: 1200 + ((i * 937) % 3600) })),
      works: [{ id: 'review-book', title: '剑来', author: '烽火戏诸侯', coverUrl: null, seconds: 40200, lastAt: now }],
      total: 40200,
    });
  });
}

/** Media pages ask the business server for what the media fixture does not serve. */
async function installMediaStubs(page) {
  const now = Date.now();
  await page.route('**/api/v1/sync**', (route) => json(route, { serverTime: now, progress: [], notes: [] }));
  await page.route('**/api/v1/ai/capabilities', (route) => json(route, { summary: false, scan: true }));
  await page.route('**/api/v1/admin/settings**', (route) => json(route, { groups: [] }));
  await page.route(/\/api\/v1\/(media\/)?stats\//, (route) => {
    const keys = Array.from({ length: 7 }, (_, i) => new Date(now - (6 - i) * 86_400_000).toISOString().slice(0, 10));
    if (route.request().url().includes('/users'))
      return json(route, { users: [{ userId: 'u1', username: 'reviewer', displayName: 'Reviewer', seconds: 7260 }] });
    return json(route, {
      series: keys.map((key, i) => ({ key, seconds: 1200 + ((i * 937) % 3600) })),
      works: [],
      total: 0,
    });
  });
}

/** What the page measures; runs in the browser. */
function measure({ barSelector }) {
  const CJK = /[一-鿿]+/g;
  const visible = (el) =>
    el.getClientRects().length > 0 &&
    (el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? true) &&
    !el.closest('[hidden], [aria-hidden="true"]');
  const describe = (el) =>
    (el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className : '')).slice(
      0,
      80,
    ) +
    ' "' +
    (el.textContent ?? '').trim().slice(0, 30) +
    '"';
  const root = document.documentElement;
  const result = {
    scrollWidth: root.scrollWidth,
    innerWidth: window.innerWidth,
    overflow: root.scrollWidth > window.innerWidth + 1,
    wide: [],
    bars: 0,
    barProblems: [],
    truncated: [],
    chinese: [],
  };
  if (result.overflow)
    result.wide = [...document.body.querySelectorAll('*')]
      .filter((el) => visible(el) && el.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(-6)
      .map((el) => describe(el) + ' right=' + Math.round(el.getBoundingClientRect().right));

  // 2. Bars: controls side by side, inside the bar.
  for (const bar of document.querySelectorAll(barSelector)) {
    if (!visible(bar)) continue;
    result.bars++;
    const box = bar.getBoundingClientRect();
    const style = getComputedStyle(bar);
    const scrolls = /auto|scroll/.test(style.overflowX) && bar.scrollWidth > bar.clientWidth;
    const controls = [...bar.querySelectorAll('button, a[href], [role="tab"], input, select')].filter(
      (el) => visible(el) && !el.parentElement?.closest('button, a[href], [role="tab"]'),
    );
    for (const control of controls) {
      const rect = control.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (!scrolls && (rect.right > box.right + 1 || rect.left < box.left - 1))
        result.barProblems.push(
          `${describe(control)} outside ${describe(bar)} (${Math.round(rect.left)}–${Math.round(rect.right)} vs ${Math.round(box.left)}–${Math.round(box.right)})`,
        );
      if (rect.right > window.innerWidth + 1)
        result.barProblems.push(`${describe(control)} past the viewport (${Math.round(rect.right)})`);
      // Text spilling out of its own control (no ellipsis to hide it).
      const controlStyle = getComputedStyle(control);
      if (control.scrollWidth > control.clientWidth + 1 && control.clientWidth > 0) {
        if (controlStyle.overflowX === 'visible')
          result.barProblems.push(`${describe(control)} text spills (${control.scrollWidth} > ${control.clientWidth})`);
        else result.truncated.push(describe(control));
      }
    }
    for (let i = 0; i < controls.length; i++)
      for (let j = i + 1; j < controls.length; j++) {
        if (controls[i].contains(controls[j]) || controls[j].contains(controls[i])) continue;
        const a = controls[i].getBoundingClientRect(),
          b = controls[j].getBoundingClientRect();
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left),
          y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (x > 1 && y > 1)
          result.barProblems.push(`${describe(controls[i])} overlaps ${describe(controls[j])} in ${describe(bar)}`);
      }
  }

  // 3. Chinese in the visible interface: text nodes and the attributes people hear or see.
  const found = (run, where) => result.chinese.push({ run, where });
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.textContent || !CJK.test(node.textContent)) continue;
    CJK.lastIndex = 0;
    if (parent.closest('script, style, template, book-content, [lang="zh-CN"], [lang="zh"]') || !visible(parent))
      continue;
    for (const [run] of node.textContent.matchAll(CJK)) found(run, describe(parent));
  }
  for (const el of document.body.querySelectorAll('[aria-label], [title], [placeholder]')) {
    if (!visible(el) || el.closest('[lang="zh-CN"], book-content')) continue;
    for (const attribute of ['aria-label', 'title', 'placeholder']) {
      const value = el.getAttribute(attribute);
      if (value) for (const [run] of value.matchAll(CJK)) found(run, `${describe(el)} [${attribute}]`);
    }
  }
  for (const el of document.querySelectorAll('input:not([type=hidden]), textarea')) {
    if (visible(el) && el.value) for (const [run] of el.value.matchAll(CJK)) found(run, `${describe(el)} [value]`);
  }
  return result;
}

class Review {
  checks = [];
  failures = [];
  errors = [];

  async capture(page, data, viewport, name) {
    await page.waitForTimeout(250);
    await data.settle();
    const metrics = await page.evaluate(measure, { barSelector: BAR_SELECTORS });
    const residual = metrics.chinese.filter(({ run }) => !data.covers(run));
    const file = `${viewport.name}-${name}.png`;
    await page.screenshot({ path: join(output, file), fullPage: viewport.name === 'mobile' ? false : true });
    const problems = [
      ...(metrics.overflow
        ? [`horizontal overflow ${metrics.scrollWidth} > ${metrics.innerWidth}: ${metrics.wide.join('; ')}`]
        : []),
      ...metrics.barProblems,
      ...residual.map(({ run, where }) => `Chinese "${run}" in ${where}`),
    ];
    const check = {
      page: name,
      viewport: viewport.name,
      width: viewport.width,
      file,
      lang: await page.evaluate(() => document.documentElement.lang),
      scrollWidth: metrics.scrollWidth,
      bars: metrics.bars,
      truncated: metrics.truncated,
      fixtureChinese: [...new Set(metrics.chinese.filter(({ run }) => data.covers(run)).map(({ run }) => run))].length,
      problems,
    };
    if (check.lang !== 'en') problems.push(`<html lang> is ${check.lang}`);
    this.checks.push(check);
    if (problems.length) this.failures.push(`${viewport.name} ${name}:\n    ${problems.join('\n    ')}`);
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${viewport.name.padEnd(7)} ${name}`);
  }
}

async function newPage(browser, viewport, review, label) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.isMobile,
    hasTouch: viewport.hasTouch,
    locale: 'en-US',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => review.errors.push({ page: `${label} ${viewport.name}`, message: error.message }));
  const data = new DataStrings();
  data.watch(page);
  return { context, page, data };
}

async function signIn(page, username = 'reviewer') {
  const user = page.locator('input[autocomplete="username"]');
  await user.waitFor({ state: 'visible' });
  await user.fill(username);
  await page.locator('input[type="password"]').fill('review-test-pass');
  await page.locator('form button[type="submit"]').click();
  await page.locator('.app-nav').first().waitFor({ state: 'attached' });
}

/** An English browser with nothing stored gets English; a stored choice wins either way. */
async function checkLocaleChoice(browser, origin, review) {
  const { context, page } = await newPage(browser, VIEWPORTS[0], review, 'locale');
  const submit = page.locator('form button[type="submit"]');
  const state = () =>
    page.evaluate((key) => ({ lang: document.documentElement.lang, stored: localStorage.getItem(key) }), LOCALE_KEY);
  await page.goto(`${origin}/#/shelf`);
  await submit.waitFor();
  assert.equal(await submit.innerText(), 'Sign in', 'first visit from an en-US browser');
  assert.deepEqual(await state(), { lang: 'en', stored: null });
  await page.evaluate((key) => localStorage.setItem(key, 'zh-CN'), LOCALE_KEY);
  await page.reload();
  await submit.waitFor();
  assert.equal(await submit.innerText(), '登录', 'stored zh-CN wins over the browser language');
  assert.equal((await state()).lang, 'zh-CN');
  // The picker on the sign-in page switches back in place and remembers it.
  await page.locator('.login-locale button', { hasText: 'English' }).click();
  await page.waitForFunction(() => document.querySelector('form button[type="submit"]')?.textContent === 'Sign in');
  assert.deepEqual(await state(), { lang: 'en', stored: 'en' });
  await page.reload();
  await submit.waitFor();
  assert.equal(await submit.innerText(), 'Sign in', 'stored en survives a reload');
  review.checks.push({ page: 'locale-choice', viewport: 'mobile', problems: [] });
  console.log('ok   locale  auto → en, stored zh-CN, stored en');
  await context.close();
}

async function runReaderPages(browser, origin, viewport, review) {
  const { context, page, data } = await newPage(browser, viewport, review, 'reader');
  await installReaderStubs(page);
  const capture = (name) => review.capture(page, data, viewport, name);
  await page.goto(`${origin}/#/shelf`);
  await page.locator('input[autocomplete="username"]').waitFor();
  await capture('login');
  await signIn(page);
  await page.locator('.shelf-screen').waitFor();
  await page.locator('.book-grid .book-card, .book-list .book-row, .book-card').first().waitFor();
  await capture('shelf');
  const visit = async (name, path, selector) => {
    await page.goto(`${origin}${path}`);
    try {
      await page.locator(selector).first().waitFor({ state: 'visible' });
    } catch (error) {
      throw new Error(
        `${name}: ${selector} not shown at ${page.url()}\n${(await page.locator('body').innerText()).slice(0, 800)}\n${error.message}`,
      );
    }
    await capture(name);
  };
  await visit('home', '/#/', '.home-page');
  await visit('library', '/#/library', '.explore-books .explore-book');
  await visit('library-files', '/#/library/files', 'h1');
  await visit('discover-search', '/#/sources?tab=search', '.sources-tabs');
  await visit('discover-sources', '/#/sources?tab=sources', '.sources-tabs');
  await visit('discover-updates', '/#/sources?tab=updates', '.sources-tabs');
  await visit('search', '/#/search?q=sword', '.search-page-section, h1');
  await visit('me', '/#/me', 'h1');
  await visit('preferences', '/#/me/settings', '.settings-section');
  // The interface language picker: its three choices, 简体中文 in its own language.
  const picker = page.locator('[role="group"]').filter({ has: page.locator('button[lang="zh-CN"]') });
  assert.deepEqual(
    (await picker.first().locator('button').allInnerTexts()).map((text) => text.trim()),
    ['System', '简体中文', 'English'],
    'Preferences show the interface language picker',
  );
  await visit('preferences-shelf', '/#/me/settings?section=shelf', '.settings-section');
  await visit('notes', '/#/me/notes', 'h1');
  await visit('stats', '/#/me/stats', 'h1');
  await visit('account', '/#/me/account', 'h1');

  // The reader: chrome, then every panel the bottom bar opens.
  await page.goto(`${origin}/#/book/review-book`);
  await page.waitForFunction(() => Number(document.querySelector('.progress-scrubber')?.max) >= 1);
  await page.locator('.reader-actions').waitFor({ state: 'visible' });
  await capture('reader-chrome');
  const actions = await page
    .locator('.reader-actions button')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? ''),
    );
  for (const label of actions) {
    await page.locator('.reader-actions').getByRole('button', { name: label, exact: true }).click();
    const sheet = page.locator('dialog.sheet[open], .reader-screen .sheet').first();
    await sheet.waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    await capture(`reader-${label.toLowerCase().replace(/\W+/g, '-')}`);
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' }).catch(() => undefined);
    if (!(await page.locator('.reader-actions').isVisible())) await page.mouse.click(viewport.width / 2, 300);
    await page.locator('.reader-actions').waitFor({ state: 'visible' });
  }
  await context.close();
  return actions.length;
}

async function runMediaPages(browser, fixture, viewport, review) {
  const origin = fixture.baseUrl;
  const { context, page, data } = await newPage(browser, viewport, review, 'media');
  await installMediaStubs(page);
  const capture = (name) => review.capture(page, data, viewport, name);
  await page.goto(`${origin}/#/media/video?library=review-lib`);
  await signIn(page);
  const pages = [
    ['media-video', '/#/media/video?library=review-lib', '.media-grid'],
    ['media-music', '/#/media/music/albums', '.media-screen'],
    ['media-audiobook', '/#/media/audiobook/books', '.media-screen'],
    ['media-detail', '/#/media/video/items/review-film', '.media-detail-page'],
    ['media-favorites', '/#/media/favorites', '.media-screen'],
    ['media-history', '/#/media/video/history', '.media-screen'],
    ['media-queue', '/#/media/queue', '.media-screen'],
    ['media-search', '/#/media/search', '.media-screen'],
    ['media-folders', '/#/media/video/folders/review-lib', '.media-folders'],
    ['media-libraries', '/#/media/video/settings/libraries', '.media-screen'],
    ['media-tasks', '/#/media/video/settings/tasks', '.media-screen'],
    ['media-library-edit', '/#/media/video/settings/libraries/review-lib/edit', '.media-screen'],
    ['media-permissions', '/#/media/video/settings/libraries/review-lib/permissions', '.media-permissions-page'],
    ['preferences-playback', '/#/me/settings?section=playback', '.settings-section'],
    ['preferences-browse', '/#/me/settings?section=browse', '.settings-section'],
    ['media-stats', '/#/me/stats', '.media-screen'],
  ];
  for (const [name, path, selector] of pages) {
    await page.goto(`${origin}${path}`);
    try {
      await page.locator(selector).first().waitFor({ state: 'attached' });
      await page.locator('.media-screen h1, h1').first().waitFor({ state: 'visible' });
    } catch (error) {
      throw new Error(
        `${name}: ${selector} not shown at ${page.url()}\n${(await page.locator('body').innerText()).slice(0, 800)}\n${error.message}`,
      );
    }
    await page.waitForTimeout(400);
    await capture(name);
  }
  await context.close();
  return pages.length;
}

const review = new Review();
let readerServer;
let mediaServer;
let browser;
try {
  await mkdir(output, { recursive: true });
  await rm(join(output, 'verification.json'), { force: true });
  readerServer = createReviewServer({ port: 0 });
  const readerOrigin = await readerServer.listen();
  mediaServer = await startMediaFixture();
  browser = await chromium.launch({
    headless: true,
    args: ['--accept-lang=en-US', '--lang=en-US'],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
  await checkLocaleChoice(browser, readerOrigin, review);
  for (const viewport of VIEWPORTS) {
    await runReaderPages(browser, readerOrigin, viewport, review);
    await runMediaPages(browser, mediaServer, viewport, review);
  }
  assert.deepEqual(review.errors, [], `browser page errors: ${JSON.stringify(review.errors)}`);
  assert.equal(review.failures.length, 0, `English layout problems:\n  ${review.failures.join('\n  ')}`);
  const report = { passed: true, screens: review.checks.length, checks: review.checks, pageErrors: review.errors };
  await writeFile(join(output, 'verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: true, screens: review.checks.length, output }));
} catch (error) {
  const report = {
    passed: false,
    screens: review.checks.length,
    checks: review.checks,
    failures: review.failures,
    pageErrors: review.errors,
    error: error instanceof Error ? error.stack : String(error),
  };
  await writeFile(join(output, 'verification.json'), JSON.stringify(report, null, 2)).catch(() => undefined);
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  await readerServer?.close().catch(() => undefined);
  if (mediaServer?.child && mediaServer.child.exitCode === null) {
    mediaServer.child.stdin.end();
    await new Promise((resolvePromise) => mediaServer.child.once('exit', resolvePromise));
  }
}
