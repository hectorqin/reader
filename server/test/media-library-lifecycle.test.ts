import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { Db } from '../src/db/index.ts';
import { loadConfig } from '../src/config/index.ts';
import { UserService } from '../src/services/users.ts';
import { signAccessToken } from '../src/services/tokens.ts';
import type { AppContext } from '../src/http/context.ts';
import { registerMediaRoutes } from '../src/http/routes/media.ts';
import { registerErrorHandler } from '../src/http/errors.ts';
import { MediaLibraries } from '../src/media/libraries.ts';
import { MediaLibraryLifecycle } from '../src/media/library-lifecycle.ts';
import { MediaScanner } from '../src/media/scanner.ts';
import type { MediaProbe } from '../src/media/probe.ts';
import { MediaPlayback } from '../src/media/playback.ts';
import { MediaUserState } from '../src/media/user-state.ts';
import { MediaBackgroundGrants } from '../src/media/background-grants.ts';
import { MediaScraping } from '../src/media/scraping.ts';
import { MediaScrapeJobs } from '../src/media/scrape-jobs.ts';
import { ensureWatchTimeTable } from '../src/media/time-stats.ts';
import { AiService } from '../src/services/ai.ts';

const admin = { id: 'admin', role: 'admin' } as const,
  member = { id: 'member', role: 'member' } as const;
const ready: MediaProbe = async () => ({
  status: 'ready',
  info: { format: 'mp4', duration: 20, streams: [], tags: {}, chapters: [] },
});

async function setup(
  t: import('node:test').TestContext,
  probe: MediaProbe = ready,
  extra: Array<{ hold(libraryId: string): Promise<() => void> }> = [],
) {
  const base = await mkdtemp(join(tmpdir(), 'media-lifecycle-')),
    db = new Db(':memory:'),
    dataDir = join(base, 'data');
  await mkdir(dataDir);
  const libraries = new MediaLibraries(db, true, undefined, undefined, dataDir);
  const scanner = new MediaScanner(db, libraries, probe);
  new MediaPlayback(db, libraries);
  new MediaUserState(db, libraries, scanner.catalog);
  new MediaBackgroundGrants(db, libraries);
  ensureWatchTimeTable(db);
  const scraping = new MediaScraping(db, scanner.catalog, [
    {
      id: 'tmdb',
      label: 'fixture',
      kinds: ['movie'],
      configured: true,
      async search() {
        return [];
      },
      async detail() {
        throw new Error('unused');
      },
    },
  ]);
  const scrapeJobs = new MediaScrapeJobs(db, scanner.catalog, scraping);
  const ai = new AiService(db, () => ({}) as never);
  const lifecycle = new MediaLibraryLifecycle(libraries, scanner, [scrapeJobs, ai, ...extra]);
  for (const user of [admin, member])
    db.run(
      'INSERT INTO users(id,username,password_hash,role,created_at,updated_at) VALUES(?,?,?,?,0,0)',
      user.id,
      user.id,
      'unused',
      user.role,
    );
  t.after(async () => {
    await scanner.close();
    db.close();
    await rm(base, { recursive: true, force: true });
  });
  const folder = async (name: string, files: string[]) => {
    const root = join(base, name);
    for (const ref of files) {
      await mkdir(join(root, ref, '..'), { recursive: true });
      await writeFile(join(root, ref), 'fixture ' + ref);
    }
    await mkdir(root, { recursive: true });
    return root;
  };
  const scan = async (id: string) => {
    scanner.start(admin, id);
    await scanner.wait(id);
  };
  const count = (sql: string, ...params: string[]) => db.get<{ n: number }>(sql, ...params)!.n;
  return { base, db, dataDir, libraries, scanner, scrapeJobs, ai, lifecycle, folder, scan, count };
}

test('deleting a library removes its catalog and personal records, keeps other libraries and files', async (t) => {
  const { db, libraries, lifecycle, folder, scan, count } = await setup(t);
  const rootA = await folder('a', ['Movie A (2020)/Movie A.mp4', 'Movie B (2021)/Movie B.mp4']),
    rootB = await folder('b', ['Movie C (2022)/Movie C.mp4']);
  const a = await libraries.create(admin, { name: 'A', kind: 'video', root: rootA, access: 'restricted' }),
    b = await libraries.create(admin, { name: 'B', kind: 'video', root: rootB, access: 'all' });
  libraries.setAccess(admin, a.id, 'restricted', ['member']);
  await scan(a.id);
  await scan(b.id);
  const partOf = (libraryId: string) =>
    db.get<{ id: string; item_id: string }>(
      `SELECT p.id,e.item_id FROM media_parts p JOIN media_editions e ON e.id=p.edition_id
      JOIN media_assets s ON s.id=p.asset_id WHERE s.library_id=? ORDER BY s.ref LIMIT 1`,
      libraryId,
    )!;
  const partA = partOf(a.id),
    partB = partOf(b.id);
  for (const [user, part] of [
    ['admin', partA],
    ['member', partA],
    ['member', partB],
  ] as const) {
    db.run('INSERT INTO media_favorites VALUES(?,?,0)', user, part.item_id);
    db.run('INSERT INTO media_queue VALUES(?,?,?,0,0)', user + part.id, user, part.id);
    db.run('INSERT INTO media_progress VALUES(?,?,5,0,1,?,0)', user, part.id, 'session');
    db.run('INSERT INTO media_watch_time VALUES(?,?,0,30)', user, part.id);
  }
  db.run(
    "INSERT INTO media_playback_sessions(id,user_id,part_id,token_hash,expires_at,auth_version,created_at) VALUES('s1','member',?,'hash',9999999999999,0,0)",
    partA.id,
  );
  db.run("INSERT INTO media_background_sessions VALUES('s1','g1',9999999999999)");
  db.run(
    "INSERT INTO media_background_grants(id,user_id,token_hash,auth_version,expires_at,parts_json) VALUES('g1','member','h1',0,9999999999999,?),('g2','member','h2',0,9999999999999,?)",
    JSON.stringify([partA.id, partB.id]),
    JSON.stringify([partA.id]),
  );
  db.run(
    "INSERT INTO media_metadata_overrides VALUES(?,'title','\"手工\"',0),(?,'title','\"保留\"',0)",
    partA.item_id,
    partB.item_id,
  );

  await assert.rejects(lifecycle.remove(member, a.id), { code: 'ADMIN_REQUIRED' });
  await assert.rejects(lifecycle.remove(admin, 'missing'), { statusCode: 404 });
  await lifecycle.remove(admin, a.id);

  assert.throws(() => libraries.get(admin, a.id), { statusCode: 404 });
  for (const table of ['media_assets', 'media_items', 'media_scan_jobs', 'media_library_users'])
    assert.equal(count(`SELECT count(*) n FROM ${table} WHERE library_id=?`, a.id), 0, table);
  for (const table of ['media_queue', 'media_progress', 'media_watch_time', 'media_playback_sessions'])
    assert.equal(count(`SELECT count(*) n FROM ${table} WHERE part_id=?`, partA.id), 0, table);
  assert.equal(count('SELECT count(*) n FROM media_favorites WHERE item_id=?', partA.item_id), 0);
  assert.equal(count('SELECT count(*) n FROM media_metadata_overrides WHERE item_id=?', partA.item_id), 0);
  assert.equal(count('SELECT count(*) n FROM media_background_sessions'), 0);
  assert.deepEqual(
    db.all('SELECT id,parts_json,revoked FROM media_background_grants ORDER BY id').map((row) => ({ ...row })),
    [
      { id: 'g1', parts_json: JSON.stringify([partB.id]), revoked: 0 },
      { id: 'g2', parts_json: '[]', revoked: 1 },
    ],
  );
  // The other library and its personal state are untouched.
  assert.equal(libraries.get(member, b.id).name, 'B');
  assert.equal(count('SELECT count(*) n FROM media_progress WHERE part_id=?', partB.id), 1);
  assert.equal(count('SELECT count(*) n FROM media_favorites WHERE item_id=?', partB.item_id), 1);
  assert.equal(count('SELECT count(*) n FROM media_metadata_overrides WHERE item_id=?', partB.item_id), 1);
  // Nothing on disk is deleted.
  assert.equal(await readFile(join(rootA, 'Movie A (2020)/Movie A.mp4'), 'utf8'), 'fixture Movie A (2020)/Movie A.mp4');
  assert.equal(db.get('PRAGMA foreign_key_check'), undefined);
});

test('deleting a library cancels its running scan before removing it', async (t) => {
  let started!: () => void;
  const probing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const blocking: MediaProbe = (_path, signal) =>
    new Promise((_resolve, reject) => {
      started();
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const { libraries, scanner, lifecycle, folder, count } = await setup(t, blocking);
  const root = await folder('slow', ['Film (2020)/Film.mp4']);
  const library = await libraries.create(admin, { name: 'slow', kind: 'video', root, access: 'all' });
  scanner.start(admin, library.id);
  await probing;
  assert.equal(scanner.isScanning(library.id), true);
  const removal = lifecycle.remove(admin, library.id);
  // While the removal waits for the scan, no new scan can start.
  assert.throws(() => scanner.start(admin, library.id), { code: 'MEDIA_LIBRARY_BUSY' });
  await removal;
  assert.equal(scanner.isScanning(library.id), false);
  assert.equal(count('SELECT count(*) n FROM media_libraries WHERE id=?', library.id), 0);
  assert.equal(count('SELECT count(*) n FROM media_assets'), 0);
  assert.equal(count('SELECT count(*) n FROM media_scan_stage'), 0);
});

test('changing a local root validates the directory and rescans keeping identity by relative path', async (t) => {
  const { base, db, dataDir, libraries, lifecycle, scanner, folder, scan, count } = await setup(t);
  const old = await folder('old', ['Movie A (2020)/Movie A.mp4', 'Gone (2019)/Gone.mp4']);
  const other = await folder('other', ['Movie C (2022)/Movie C.mp4']);
  const library = await libraries.create(admin, { name: 'A', kind: 'video', root: old, access: 'all' });
  await libraries.create(admin, { name: '其他', kind: 'video', root: other, access: 'all' });
  await scan(library.id);
  const before = db.get<{ asset: string; part: string }>(
    `SELECT a.id asset,p.id part FROM media_assets a JOIN media_parts p ON p.asset_id=a.id WHERE a.ref=?`,
    'Movie A (2020)/Movie A.mp4',
  )!;
  db.run('INSERT INTO media_progress VALUES(?,?,12,0,1,?,0)', 'member', before.part, 'session');

  await writeFile(join(base, 'file.mp4'), 'x');
  await mkdir(join(dataDir, 'media'));
  await mkdir(join(other, 'nested'));
  const reject = async (root: string, code: string) =>
    assert.rejects(lifecycle.update(admin, library.id, { root }), { code }, root);
  await reject('relative/path', 'MEDIA_ROOT_INVALID');
  await reject(join(base, 'missing'), 'MEDIA_DIRECTORY_UNAVAILABLE');
  await reject(join(base, 'file.mp4'), 'MEDIA_ROOT_INVALID');
  await reject(dataDir, 'MEDIA_ROOT_IN_DATA_DIR');
  await reject(join(dataDir, 'media'), 'MEDIA_ROOT_IN_DATA_DIR');
  await reject(join(other, 'nested'), 'MEDIA_ROOT_OVERLAP');
  // An ancestor of DATA_DIR would scan reader.db, media.db and keys.
  await reject(base, 'MEDIA_ROOT_IN_DATA_DIR');
  const group = await folder('group/inner', ['Film (2020)/Film.mp4']);
  await libraries.create(admin, { name: '分组', kind: 'video', root: group, access: 'all' });
  await reject(join(base, 'group'), 'MEDIA_ROOT_OVERLAP');
  await assert.rejects(libraries.create(admin, { name: '数据', kind: 'video', root: base, access: 'all' }), {
    code: 'MEDIA_ROOT_IN_DATA_DIR',
  });
  await assert.rejects(libraries.create(admin, { name: '数据', kind: 'video', root: dataDir, access: 'all' }), {
    code: 'MEDIA_ROOT_IN_DATA_DIR',
  });
  await assert.rejects(lifecycle.update(member, library.id, { root: other }), { code: 'ADMIN_REQUIRED' });
  assert.equal(libraries.configuration(admin, library.id).root, old);

  // The same root (also through "..") is not a change and does not rescan.
  const same = await lifecycle.update(admin, library.id, { root: join(old, 'Gone (2019)', '..') });
  assert.equal(same.scan, undefined);

  // Move the collection: same relative path for one file, the other is gone.
  const moved = join(base, 'moved');
  await mkdir(moved);
  await rename(join(old, 'Movie A (2020)'), join(moved, 'Movie A (2020)'));
  const updated = await lifecycle.update(admin, library.id, { root: moved, name: '新名称' });
  assert.equal(updated.name, '新名称');
  assert.ok(updated.scan);
  await scanner.wait(library.id);
  assert.equal(scanner.job(admin, updated.scan.id).state, 'complete');
  assert.equal(libraries.configuration(admin, library.id).root, moved);
  const after = db.get<{ asset: string; part: string; available: number }>(
    `SELECT a.id asset,p.id part,a.available FROM media_assets a JOIN media_parts p ON p.asset_id=a.id WHERE a.ref=?`,
    'Movie A (2020)/Movie A.mp4',
  )!;
  assert.deepEqual({ ...after }, { ...before, available: 1 });
  assert.equal(count('SELECT count(*) n FROM media_progress WHERE part_id=?', before.part), 1);
  assert.equal(
    db.get<{ available: number }>('SELECT available FROM media_assets WHERE ref=?', 'Gone (2019)/Gone.mp4')!.available,
    0,
  );
});

test('changing a root cancels a scan of the old root', async (t) => {
  let started!: () => void;
  const probing = new Promise<void>((resolve) => {
    started = resolve;
  });
  let block = true;
  const probe: MediaProbe = (path, signal) =>
    block
      ? new Promise((_resolve, reject) => {
          started();
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        })
      : ready(path, signal);
  const { libraries, scanner, lifecycle, folder } = await setup(t, probe);
  const old = await folder('old', ['Film (2020)/Film.mp4']),
    next = await folder('next', ['Film (2020)/Film.mp4']);
  const library = await libraries.create(admin, { name: 'A', kind: 'video', root: old, access: 'all' });
  const first = scanner.start(admin, library.id);
  await probing;
  block = false;
  const updated = await lifecycle.update(admin, library.id, { root: next });
  assert.equal(scanner.job(admin, first.id).state, 'cancelled');
  await scanner.wait(library.id);
  assert.equal(scanner.job(admin, updated.scan!.id).state, 'complete');
});

test('media HTTP deletes libraries and changes roots for administrators only', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'media-lifecycle-http-')),
    root = join(base, 'assets'),
    next = join(base, 'next');
  await mkdir(join(root, 'Film (2020)'), { recursive: true });
  await writeFile(join(root, 'Film (2020)/Film.mp4'), 'x');
  await mkdir(next);
  await mkdir(join(base, 'books'));
  process.env.BOOKS_DIR = join(base, 'books');
  process.env.DATA_DIR = join(base, 'data');
  process.env.READER_TOKEN_SECRET = 'media-lifecycle-test-secret';
  const config = loadConfig(),
    db = new Db(':memory:'),
    users = new UserService(db, config),
    app = Fastify({ logger: false });
  for (const user of [admin, member])
    db.run(
      'INSERT INTO users(id,username,password_hash,role,created_at,updated_at) VALUES(?,?,?,?,0,0)',
      user.id,
      user.id,
      'unused',
      user.role,
    );
  registerErrorHandler(app);
  registerMediaRoutes(app, { db, config, users } as AppContext, { metadataProviders: [] });
  t.after(async () => {
    await app.close();
    db.close();
    await rm(base, { recursive: true, force: true });
  });
  const headers = (user: typeof admin | typeof member) => ({
    authorization: 'Bearer ' + signAccessToken(config, user).token,
  });
  const created = await app.inject({
    method: 'POST',
    url: '/api/v1/media/libraries',
    headers: headers(admin),
    payload: { name: '影视', kind: 'video', root, access: 'all' },
  });
  assert.equal(created.statusCode, 201);
  const id = created.json<{ id: string }>().id,
    url = '/api/v1/media/libraries/' + id;
  assert.equal((await app.inject({ method: 'PATCH', url, payload: { root: next } })).statusCode, 401);
  assert.equal(
    (await app.inject({ method: 'PATCH', url, headers: headers(member), payload: { root: next } })).statusCode,
    403,
  );
  const invalid = await app.inject({
    method: 'PATCH',
    url,
    headers: headers(admin),
    payload: { root: config.dataDir },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json<{ error: { code: string } }>().error.code, 'MEDIA_ROOT_IN_DATA_DIR');
  const moved = await app.inject({ method: 'PATCH', url, headers: headers(admin), payload: { root: next } });
  assert.equal(moved.statusCode, 200);
  assert.equal(moved.json<{ scan: { libraryId: string } }>().scan.libraryId, id);
  assert.equal(
    (await app.inject({ url: url + '/configuration', headers: headers(admin) })).json<{ root: string }>().root,
    next,
  );

  assert.equal((await app.inject({ method: 'DELETE', url })).statusCode, 401);
  assert.equal((await app.inject({ method: 'DELETE', url, headers: headers(member) })).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url, headers: headers(admin) })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url, headers: headers(admin) })).statusCode, 404);
  assert.deepEqual((await app.inject({ url: '/api/v1/media/libraries', headers: headers(admin) })).json(), {
    items: [],
  });
  assert.equal(await readFile(join(root, 'Film (2020)/Film.mp4'), 'utf8'), 'x');
});

test('deleting keeps new scans, scrapes and AI scans of the library out until it is gone', async (t) => {
  let finishSlow!: () => void;
  let slowStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    slowStarted = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    finishSlow = resolve;
  });
  // A collaborator that takes longer to stop than the others.
  const slow = {
    async hold() {
      slowStarted();
      await gate;
      return () => {};
    },
  };
  const { db, libraries, scanner, scrapeJobs, ai, lifecycle, folder, scan, count } = await setup(t, ready, [slow]);
  const root = await folder('a', ['Movie A (2020)/Movie A.mp4']);
  const library = await libraries.create(admin, { name: 'A', kind: 'video', root, access: 'all' });
  await scan(library.id);
  const movie = db.get<{ id: string }>("SELECT id FROM media_items WHERE kind='movie'")!.id;
  const removal = lifecycle.remove(admin, library.id);
  await started;
  // The scan, scrape and AI holds already returned; the slow one is still waiting.
  assert.throws(() => scanner.start(admin, library.id), { code: 'MEDIA_LIBRARY_BUSY' });
  assert.throws(() => scrapeJobs.start(admin, 'tmdb', [movie]), { code: 'MEDIA_LIBRARY_BUSY' });
  assert.throws(() => ai.startJob(library.id, '', ['Movie A (2020)/Movie A.mp4']), { code: 'MEDIA_LIBRARY_BUSY' });
  // A second deletion is refused (it settles once the slow collaborator does).
  const second = assert.rejects(lifecycle.remove(admin, library.id), { code: 'MEDIA_LIBRARY_BUSY' });
  finishSlow();
  await removal;
  await second;
  assert.equal(count('SELECT count(*) n FROM media_libraries'), 0);
  assert.equal(count('SELECT count(*) n FROM media_scrape_jobs'), 0);
  assert.equal(count('SELECT count(*) n FROM ai_scan_jobs'), 0);
  // Released: another library can be scanned and new libraries work normally.
  const other = await libraries.create(admin, {
    name: 'B',
    kind: 'video',
    root: await folder('b', ['Film (2021)/Film.mp4']),
    access: 'all',
  });
  await scan(other.id);
  assert.equal(count('SELECT count(*) n FROM media_assets WHERE library_id=?', other.id), 1);
});

test('a failing rescan after a root change is reported, not hidden', async (t) => {
  const { libraries, scanner, lifecycle, folder } = await setup(t);
  const old = await folder('old', ['Film (2020)/Film.mp4']),
    next = await folder('next', ['Film (2020)/Film.mp4']);
  const library = await libraries.create(admin, { name: 'A', kind: 'video', root: old, access: 'all' });
  scanner.start = () => {
    throw new Error('disk I/O error');
  };
  await assert.rejects(lifecycle.update(admin, library.id, { root: next }), /disk I\/O error/);
  // The root was saved; a manual scan can follow.
  assert.equal(libraries.configuration(admin, library.id).root, next);
  assert.equal(scanner.isScanning(library.id), false);
});
