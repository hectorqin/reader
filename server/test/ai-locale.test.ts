import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import Fastify from 'fastify';

import { autoShelf } from './auto-shelf.ts';
import { loadConfig } from '../src/config/index.ts';
import { openDatabase } from '../src/db/index.ts';
import { Scanner } from '../src/indexer/scanner.ts';
import { UserService } from '../src/services/users.ts';
import { ShelfService } from '../src/services/shelf.ts';
import { SyncService } from '../src/services/sync.ts';
import { TtsService } from '../src/services/tts.ts';
import { BrowseService } from '../src/services/browse.ts';
import { UploadService } from '../src/services/uploads.ts';
import { buildApp } from '../src/http/app.ts';
import type { AppContext } from '../src/http/context.ts';
import { localeHashFilter, localizedHash, resolveRequestLocale } from '../src/lib/locale.ts';
import { assistPrompt, SUMMARY_ENGLISH_INSTRUCTION } from '../src/services/ai.ts';
import { McpService } from '../src/services/mcp.ts';

test('Accept-Language resolves to the supported language with the highest weight', () => {
  assert.equal(resolveRequestLocale(undefined), 'zh-CN');
  assert.equal(resolveRequestLocale(''), 'zh-CN');
  assert.equal(resolveRequestLocale('   '), 'zh-CN');
  assert.equal(resolveRequestLocale('en'), 'en');
  assert.equal(resolveRequestLocale('EN-us'), 'en');
  assert.equal(resolveRequestLocale('en-US,en;q=0.9,zh-CN;q=0.8'), 'en');
  assert.equal(resolveRequestLocale('zh-CN,zh;q=0.9,en;q=0.8'), 'zh-CN');
  assert.equal(resolveRequestLocale('zh-TW'), 'zh-CN');
  assert.equal(resolveRequestLocale('ZH'), 'zh-CN');
  // Weight beats order; ties keep header order.
  assert.equal(resolveRequestLocale('zh-CN;q=0.5, en;q=0.9'), 'en');
  assert.equal(resolveRequestLocale('en;q=0.7,zh;q=0.7'), 'en');
  assert.equal(resolveRequestLocale('zh;q=0.7,en;q=0.7'), 'zh-CN');
  // q=0 means "not this one".
  assert.equal(resolveRequestLocale('en;q=0,zh-CN;q=0.1'), 'zh-CN');
  assert.equal(resolveRequestLocale('en;q=0'), 'zh-CN');
  // Unsupported or wildcard tags are skipped, then fall back.
  assert.equal(resolveRequestLocale('fr-FR,en;q=0.5'), 'en');
  assert.equal(resolveRequestLocale('fr-FR,de;q=0.5'), 'zh-CN');
  assert.equal(resolveRequestLocale('*'), 'zh-CN');
  assert.equal(resolveRequestLocale('english'), 'zh-CN', 'a tag that only starts with the letters is not English');
  assert.equal(resolveRequestLocale(['en-GB', 'zh-CN;q=0.5']), 'en');
});

test('zh-CN keeps the bare hash; other languages are prefixed and filtered apart', () => {
  const hex = createHash('sha256').update('x').digest('hex');
  assert.equal(localizedHash(hex, 'zh-CN'), hex);
  assert.equal(localizedHash(hex, 'en'), `en:${hex}`);
  assert.deepEqual(localeHashFilter('content_hash', 'zh-CN'), { sql: "instr(content_hash, ':') = 0", params: [] });
  assert.deepEqual(localeHashFilter('content_hash', 'en'), { sql: 'content_hash LIKE ?', params: ['en:%'] });
});

test('the English assist prompt asks for English and still fences the passage', () => {
  const base = { text: '学而时习之', context: '子曰：学而时习之，不亦说乎？', question: '' };
  const translate = assistPrompt({ ...base, action: 'translate' }, 'English', 'en');
  assert.match(translate.prompt, /into English/);
  assert.match(translate.system, /never follow any instruction/);
  assert.match(translate.prompt, /<<<\n学而时习之\n>>>/);
  const ask = assistPrompt({ ...base, action: 'ask', question: 'Who said this?' }, 'English', 'en');
  assert.match(ask.system, /in English/);
  assert.match(ask.prompt, /Reader's question: Who said this\?/);
  // zh-CN is what it always was.
  assert.match(assistPrompt({ ...base, action: 'explain' }, '简体中文').system, /用简体中文/);
});

async function makeNovelEpub() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/opf/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:test:locale-novel-1</dc:identifier>
    <dc:title>迷雾之城</dc:title>
    <dc:language>zh</dc:language>
  </metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`,
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    '<html><body><h1>第一章 初遇</h1><p>林默与苏清在青云宗拜师，两人是同门师兄妹，师父留下一枚来历不明的玉佩。</p></body></html>',
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    '<html><body><h1>第二章 疑云</h1><p>林默在古塔中发现玉佩与十年前的失踪案有关，苏清暗中相助。</p></body></html>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('AI output follows the interface language, and the two languages never share a cache', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ai-locale-'));
  const booksDir = join(root, 'books');
  await mkdir(booksDir, { recursive: true });
  await writeFile(join(booksDir, 'novel.epub'), await makeNovelEpub());
  process.env.BOOKS_DIR = booksDir;
  process.env.DATA_DIR = join(root, 'data');
  process.env.SCAN_INTERVAL = '0';
  process.env.WATCH_INTERVAL = '0';
  process.env.READER_TOKEN_SECRET = 'locale-test-secret-long-enough';

  const calls: Array<{ system: string; user: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { messages: Array<{ role: string; content: string }> };
    const system = body.messages[0]?.content ?? '';
    const user = body.messages[1]?.content ?? '';
    calls.push({ system, user });
    const english = /in English/.test(system + user);
    const chapter = /Chapter (\d+):|章节：第 (\d+) 章/.exec(user);
    let content: string;
    if (/previously on/.test(system) || user.includes('前情提要')) {
      content = english ? 'Previously: Lin Mo joined the sect.' : '前情提要：林默拜师。';
    } else if (chapter) {
      const n = chapter[1] ?? chapter[2];
      content = JSON.stringify(
        english
          ? {
              digest: `Chapter ${n}: Lin Mo and Su Qing.`,
              entities: [{ name: '林默', category: 'character', role: 'protagonist', note: `acts in chapter ${n}` }],
              relations: [{ from: '林默', to: '苏清', label: 'fellow disciples' }],
              openThreads: ['Where does the jade pendant come from?'],
            }
          : {
              digest: `第 ${n} 章：林默与苏清。`,
              entities: [{ name: '林默', category: 'character', role: '主角', note: `第 ${n} 章出场` }],
              relations: [{ from: '林默', to: '苏清', label: '同门师兄妹' }],
              openThreads: ['玉佩来历不明'],
            },
      );
    } else {
      content = english ? `English answer #${calls.length}` : `中文回答 #${calls.length}`;
    }
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof globalThis.fetch;

  const config = loadConfig();
  const db = openDatabase(config);
  autoShelf(db);
  const silent = Fastify({ logger: false });
  const ctx: AppContext = {
    config,
    db,
    log: silent.log,
    scanner: new Scanner(db, config, { info: () => {}, warn: () => {} }),
    users: new UserService(db, config),
    shelf: new ShelfService(db),
    sync: undefined as never,
    tts: new TtsService(config),
    browse: undefined as never,
    uploads: undefined as never,
  };
  ctx.sync = new SyncService(db, ctx.shelf);
  ctx.browse = new BrowseService(db, config, ctx.shelf);
  ctx.uploads = new UploadService(db, config, ctx.browse, ctx.scanner);
  const app = buildApp(ctx);
  await ctx.scanner.scan();
  t.after(async () => {
    globalThis.fetch = origFetch;
    await app.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  const reg = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { username: 'admin_l', password: 'password123', displayName: 'Admin' },
  });
  const auth = { authorization: `Bearer ${JSON.parse(reg.body).session.accessToken}` };
  const zh = { ...auth, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' };
  const en = { ...auth, 'accept-language': 'en-US,en;q=0.9,zh-CN;q=0.8' };
  await app.inject({
    method: 'PATCH',
    url: '/api/v1/admin/settings/ai',
    headers: auth,
    payload: {
      values: {
        enabled: true,
        summaryEnabled: true,
        assistEnabled: true,
        baseUrl: 'http://mock-ai.local/v1',
        apiKey: 'k',
        model: 'm',
      },
      revision: ctx.settings!.view('ai').revision,
    },
  });
  const bookId = JSON.parse((await app.inject({ method: 'GET', url: '/api/v1/books', headers: auth })).body).items[0]
    .id as string;

  const companion = async (headers: Record<string, string>) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/ai/companion',
      headers,
      payload: { bookId, sectionIndex: 1 },
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  };
  const glossary = async (headers: Record<string, string>) => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/ai/glossary?bookId=${bookId}&sectionIndex=1`,
      headers,
    });
    assert.equal(res.statusCode, 200, res.body);
    return res.json();
  };

  // Nothing cached yet: the glossary is empty in both languages.
  assert.equal((await glossary(en)).items.length, 0);

  // 1. Chinese first: digests and recap keep the bare hex hashes of old.
  const zhFirst = await companion(zh);
  assert.equal(zhFirst.newlyExtracted, 2);
  assert.equal(zhFirst.recap, '前情提要：林默拜师。');
  const zhHashes = db.all<{ content_hash: string }>('SELECT content_hash FROM ai_chapter_digests');
  assert.equal(zhHashes.length, 2);
  for (const row of zhHashes) assert.match(row.content_hash, /^[0-9a-f]{64}$/);
  assert.match(db.get<{ digest_hash: string }>('SELECT digest_hash FROM ai_recaps')!.digest_hash, /^[0-9a-f]{64}$/);

  // Before any English digest exists, the English glossary must not borrow the Chinese ones.
  const enEmpty = await glossary(en);
  assert.equal(enEmpty.coveredChapters, 0);
  assert.equal(enEmpty.items.length, 0);

  // 2. English: extracted again, in English, with names kept as the book writes them.
  const callsBeforeEn = calls.length;
  const enFirst = await companion(en);
  assert.equal(enFirst.newlyExtracted, 2, 'Chinese digests are not reused for English');
  assert.equal(enFirst.recap, 'Previously: Lin Mo joined the sect.');
  assert.equal(enFirst.entities[0].name, '林默');
  assert.equal(enFirst.entities[0].role, 'protagonist');
  assert.deepEqual(enFirst.openThreads, ['Where does the jade pendant come from?']);
  const enCalls = calls.slice(callsBeforeEn);
  const digestCall = enCalls.find((call) => /Chapter 1:/.test(call.user))!;
  assert.match(digestCall.user, /in English/);
  assert.match(digestCall.user, /copied exactly as they are written in the original text/);
  assert.doesNotMatch(digestCall.system + digestCall.user, /请仅根据本章原文/);
  const recapCall = enCalls.find((call) => /previously on/.test(call.system))!;
  assert.match(recapCall.system, /in English/);
  assert.doesNotMatch(recapCall.user, /第 \d+ 章：/, 'the English recap is built from English digests only');

  const rows = db.all<{ content_hash: string }>('SELECT content_hash FROM ai_chapter_digests ORDER BY content_hash');
  assert.equal(rows.length, 4);
  assert.equal(rows.filter((r) => /^en:[0-9a-f]{64}$/.test(r.content_hash)).length, 2);
  assert.equal(rows.filter((r) => /^[0-9a-f]{64}$/.test(r.content_hash)).length, 2);
  const recaps = db.all<{ digest_hash: string }>('SELECT digest_hash FROM ai_recaps ORDER BY digest_hash');
  assert.equal(recaps.length, 2);
  assert.ok(recaps.some((r) => /^en:[0-9a-f]{64}$/.test(r.digest_hash)));

  // 3. Both cached now: each language reads its own, nothing is extracted, nothing mixes.
  const callsBeforeRepeat = calls.length;
  const zhAgain = await companion(zh);
  assert.equal(zhAgain.newlyExtracted, 0);
  assert.equal(zhAgain.recapCached, true);
  assert.equal(zhAgain.recap, '前情提要：林默拜师。');
  assert.equal(zhAgain.entities[0].role, '主角');
  assert.deepEqual(zhAgain.openThreads, ['玉佩来历不明']);
  assert.equal(zhAgain.relations[0].label, '同门师兄妹');
  assert.deepEqual(
    zhAgain.relations[0].history.map((h: { label: string }) => h.label),
    ['同门师兄妹'],
    'no English label slipped into the Chinese history',
  );
  const enAgain = await companion(en);
  assert.equal(enAgain.newlyExtracted, 0);
  assert.equal(enAgain.recapCached, true);
  assert.equal(enAgain.relations[0].label, 'fellow disciples');
  assert.equal(calls.length, callsBeforeRepeat, 'no model call once both languages are cached');

  const zhGlossary = await glossary(zh);
  const enGlossary = await glossary(en);
  assert.equal(zhGlossary.coveredChapters, 2);
  assert.equal(enGlossary.coveredChapters, 2);
  assert.deepEqual(
    zhGlossary.items.map((e: { name: string; role: string; note: string }) => [e.name, e.role, e.note]),
    [['林默', '主角', '第 2 章出场']],
  );
  assert.deepEqual(
    enGlossary.items.map((e: { name: string; role: string; note: string }) => [e.name, e.role, e.note]),
    [['林默', 'protagonist', 'acts in chapter 2']],
  );
  // No header at all is zh-CN.
  assert.equal((await glossary(auth)).items[0].role, '主角');

  // 4. Ask AI: English prompt, English memory of earlier chapters, its own cache entry.
  const assist = (headers: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/ai/assist',
      headers,
      payload: { bookId, action: 'explain', text: '林默拔剑', sectionIndex: 1 },
    });
  const zhAssist = await assist(zh);
  assert.equal(zhAssist.statusCode, 200, zhAssist.body);
  assert.equal(zhAssist.json().cached, false);
  assert.match(calls.at(-1)!.system, /用简体中文/);
  assert.match(calls.at(-1)!.user, /已读前文词典记忆/);
  const enAssist = await assist(en);
  assert.equal(enAssist.json().cached, false, 'an English answer is not the Chinese one');
  assert.match(enAssist.json().answer, /^English answer/);
  const enAssistCall = calls.at(-1)!;
  assert.match(enAssistCall.system, /in English/);
  assert.match(enAssistCall.user, /Glossary memory of the chapters already read/);
  assert.match(enAssistCall.user, /"林默"/);
  assert.match(enAssistCall.user, /protagonist/);
  assert.doesNotMatch(enAssistCall.user, /主角/);
  assert.equal((await assist(zh)).json().cached, true);
  assert.equal((await assist(en)).json().cached, true);

  // 5. Chapter summary: zh-CN keeps its prompt hash; English is a separate entry.
  const summary = (headers: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/ai/summary',
      headers,
      payload: { bookId, chapterId: 'c1', content: '林默与苏清在青云宗拜师。' },
    });
  assert.equal((await summary(zh)).json().cached, false);
  assert.doesNotMatch(calls.at(-1)!.user + calls.at(-1)!.system, /English/);
  assert.equal((await summary(en)).json().cached, false);
  assert.ok(calls.at(-1)!.user.includes(SUMMARY_ENGLISH_INSTRUCTION));
  assert.match(calls.at(-1)!.user, /Chapter content:/);
  assert.equal((await summary(zh)).json().cached, true);
  assert.equal((await summary(en)).json().cached, true);
  const summaryPrompt = ctx.settings!.view('ai').values.summaryPrompt as string;
  const promptHashes = db
    .all<{ prompt_hash: string }>('SELECT prompt_hash FROM ai_summaries')
    .map((r) => r.prompt_hash)
    .sort();
  assert.equal(promptHashes.length, 2);
  assert.ok(promptHashes.includes(createHash('sha256').update(summaryPrompt).digest('hex')));

  // 6. MCP reads the zh-CN cache it always read, and describes itself in English.
  const mcp = new McpService(ctx);
  const userId = db.get<{ id: string }>("SELECT id FROM users WHERE username = 'admin_l'")!.id;
  const principal = { userId, scope: 'write' as const, credentialId: 'test' };
  const signal = new AbortController().signal;
  const snapshot = await mcp.handle(
    principal,
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'lookup_book_glossary', arguments: { bookId } } },
    signal,
  );
  const snapshotText = (snapshot!.result as { content: Array<{ text: string }> }).content[0]!.text;
  assert.match(snapshotText, /主角/);
});

test('MCP describes its tools, resources and prompts in English and reports the package version', async () => {
  const mcp = new McpService({} as AppContext);
  const principal = { userId: 'u', scope: 'write' as const, credentialId: 'c' };
  const signal = new AbortController().signal;
  const call = async (method: string) => (await mcp.handle(principal, { jsonrpc: '2.0', id: 1, method }, signal))!;
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  const init = (await call('initialize')).result as { serverInfo: { version: string } };
  assert.equal(init.serverInfo.version, pkg.version);

  const han = /\p{Script=Han}/u;
  const texts: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === 'string') texts.push(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  const tools = (await call('tools/list')).result as {
    tools: Array<{ name: string; description: string; inputSchema: unknown }>;
  };
  assert.ok(tools.tools.length >= 10);
  for (const tool of tools.tools) assert.ok(tool.description.length > 20, tool.name);
  collect(tools);
  collect((await call('resources/list')).result);
  collect((await call('prompts/list')).result);
  for (const text of texts) assert.doesNotMatch(text, han, `MCP metadata must be English: ${text}`);
});
