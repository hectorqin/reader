import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { Db } from '../src/db/index.ts';
import { MediaArtwork } from '../src/media/artwork.ts';
import { MediaLibraries } from '../src/media/libraries.ts';
import { MEDIA_PROBE_VERSION } from '../src/media/probe.ts';
import { probeRemoteAudio, readRemotePicture, toTechnicalInfo } from '../src/media/remote-probe.ts';
import { MediaScanner } from '../src/media/scanner.ts';
import { OpenListMediaStorage } from '../src/media/storage/openlist.ts';
import { AppError } from '../src/lib/errors.ts';
import type { ByteRange, MediaStorage, StorageEntry } from '../src/media/storage/types.ts';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const uint32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
const frame = (id: string, ...parts: Array<Buffer | string>) => {
  const body = Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : part)));
  return Buffer.concat([Buffer.from(id), uint32(body.length), Buffer.alloc(2), body]);
};
const text = (id: string, value: string) => frame(id, '\0', value);
const chapter = (id: string, start: number, end: number, title: string) =>
  frame('CHAP', `${id}\0`, uint32(start), uint32(end), Buffer.alloc(8, 0xff), text('TIT2', title));
function id3(...frames: Buffer[]) {
  const body = Buffer.concat(frames);
  const size = Buffer.from([21, 14, 7, 0].map((shift) => (body.length >> shift) & 0x7f));
  return Buffer.concat([Buffer.from('ID3\x03\0\0', 'latin1'), size, body]);
}
/** MPEG-1 layer III frames of 44.1 kHz: 128 kbit/s, alternating with 160 kbit/s for VBR. */
const frames = (count: number, vbr = false) =>
  Buffer.concat(
    Array.from({ length: count }, (_, index) => {
      const high = vbr && index % 2 === 1;
      const bytes = Buffer.alloc(high ? 522 : 417);
      bytes.set([0xff, 0xfb, high ? 0xa0 : 0x90, 0]);
      return bytes;
    }),
  );
const tags = id3(
  text('TIT2', 'Remote title'),
  text('TPE1', 'Remote artist'),
  text('TPE2', 'Remote album artist'),
  text('TALB', 'Remote album'),
  text('TRCK', '3/9'),
  // Synchronized lyrics, timestamps in milliseconds
  frame('SYLT', '\0eng', Buffer.from([2, 1]), '\0', 'First\0', uint32(0), 'Second\0', uint32(1500)),
  frame('APIC', '\0image/jpeg\0', Buffer.from([3]), '\0', JPEG),
  chapter('c0', 0, 1000, 'One'),
  chapter('c1', 1000, 2000, 'Two'),
);

const unavailable = () => new AppError(502, 'MEDIA_OPENLIST_UNAVAILABLE', 'unavailable');

class MemoryStorage implements MediaStorage {
  readonly ranges: Array<[number, number]> = [];
  failure: Error | undefined;
  readonly requests: string[] = [];
  /** Files without range support. */
  readonly withoutRange = new Set<string>();
  /** Files which are listed, but can't be downloaded. */
  readonly unreachable = new Set<string>();
  /** Raise to report the files as changed. */
  modifiedAt = 1;
  constructor(private readonly files: Record<string, Buffer>) {}
  private entry(ref: string): StorageEntry {
    return {
      ref,
      name: ref.split('/').at(-1)!,
      size: this.files[ref]!.length,
      modifiedAt: this.modifiedAt,
      fileIdentity: null,
    };
  }
  async *list() {
    // The first folder stands for a mounted drive.
    for (const ref of Object.keys(this.files)) yield { ...this.entry(ref), source: ref.split('/')[0] };
  }
  async stat(ref: string) {
    return this.entry(ref);
  }
  async siblings(): Promise<StorageEntry[]> {
    return [];
  }
  async siblingNames() {
    return new Set<string>();
  }
  async open(ref: string, range?: ByteRange) {
    this.requests.push(ref);
    if (this.failure) throw this.failure;
    if (this.withoutRange.has(ref)) throw new AppError(502, 'MEDIA_OPENLIST_RANGE', 'no ranges');
    if (this.unreachable.has(ref)) throw unavailable();
    const file = this.files[ref]!,
      start = range?.start ?? 0,
      end = range?.end ?? file.length - 1;
    assert.ok(end < file.length, 'range is inside the file');
    this.ranges.push([start, end]);
    return { stream: Readable.from([file.subarray(start, end + 1)]), entry: this.entry(ref), start, end };
  }
  get bytes() {
    return this.ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0);
  }
}

test('remote audio probe reads tags, lyrics, picture and chapters from a small part of the file', async () => {
  const file = Buffer.concat([tags, frames(10_000)]);
  const storage = new MemoryStorage({ 'a.mp3': file });
  const { status, info } = await probeRemoteAudio(storage, await storage.stat('a.mp3'));
  assert.equal(status, 'ready');
  assert.deepEqual(info!.tags, {
    title: 'Remote title',
    artist: 'Remote artist',
    album_artist: 'Remote album artist',
    album: 'Remote album',
    track: '3',
    lyrics: '[00:00.000]First\n[00:01.500]Second',
  });
  assert.deepEqual(info!.chapters, [
    { title: 'One', start: 0, end: 1 },
    { title: 'Two', start: 1, end: 2 },
  ]);
  assert.ok(Math.abs(info!.duration! - (10_000 * 1152) / 44_100) < 1);
  assert.deepEqual(
    info!.streams.map(({ index, codec, attachedPicture }) => ({ index, codec, attachedPicture })).slice(1),
    [{ index: 1, codec: 'mjpeg', attachedPicture: true }],
  );
  assert.ok(storage.bytes < 256 * 1024, `read ${storage.bytes} bytes`);
  assert.deepEqual(await readRemotePicture(storage, await storage.stat('a.mp3'), 1), JPEG);
});

test('remote audio probe estimates the duration of a VBR file without Xing header', async () => {
  const file = Buffer.concat([tags, frames(40_000, true)]);
  const storage = new MemoryStorage({ 'a.mp3': file });
  const { status, info } = await probeRemoteAudio(storage, await storage.stat('a.mp3'));
  assert.equal(status, 'ready');
  assert.equal(info!.tags.title, 'Remote title');
  const expected = (40_000 * 1152) / 44_100;
  assert.ok(Math.abs(info!.duration! - expected) < expected * 0.05, `duration ${info!.duration}`);
  assert.ok(storage.bytes < 2 * 1024 * 1024, `read ${storage.bytes} of ${file.length} bytes`);
});

test('remote audio probe reports an unreadable file, but rethrows storage failures', async () => {
  const storage = new MemoryStorage({ 'a.flac': Buffer.alloc(1000, 7) });
  const entry = await storage.stat('a.flac');
  assert.deepEqual(await probeRemoteAudio(storage, entry), { status: 'failed', info: null });
  storage.failure = unavailable();
  await assert.rejects(probeRemoteAudio(storage, entry), { code: 'MEDIA_OPENLIST_UNAVAILABLE' });
  await assert.rejects(probeRemoteAudio(storage, entry, AbortSignal.abort()), { name: 'AbortError' });
});

const admin = { id: 'admin', role: 'admin' } as const;
/** An OpenList music library of which the files are held in memory. */
async function remoteLibrary(t: TestContext, enabled: boolean, files: Record<string, Buffer>) {
  const previous = process.env.MEDIA_REMOTE_AUDIO_METADATA;
  const enable = (value: boolean) => {
    if (value) process.env.MEDIA_REMOTE_AUDIO_METADATA = 'true';
    else delete process.env.MEDIA_REMOTE_AUDIO_METADATA;
  };
  enable(enabled);
  const db = new Db(':memory:'),
    libraries = new MediaLibraries(db),
    scanner = new MediaScanner(db, libraries);
  t.after(async () => {
    await scanner.close();
    db.close();
    if (previous === undefined) delete process.env.MEDIA_REMOTE_AUDIO_METADATA;
    else process.env.MEDIA_REMOTE_AUDIO_METADATA = previous;
  });
  const storage = new MemoryStorage(files);
  t.mock.method(OpenListMediaStorage.prototype, 'validate', async () => {});
  t.mock.method(libraries, 'storage', async () => storage);
  const library = await libraries.create(admin, {
    name: 'Remote',
    kind: 'music',
    root: '/music',
    access: 'all',
    storage: 'openlist',
    openlist: { baseUrl: 'http://list.example' },
  });
  const scan = async () => {
    const job = scanner.start(admin, library.id);
    await scanner.wait(library.id);
    return scanner.job(admin, job.id);
  };
  const titles = (kind: string) =>
    db
      .all<{ title: string }>('SELECT title FROM media_items WHERE kind=? ORDER BY title', kind)
      .map((row) => row.title);
  const assets = () => scanner.assets(admin, library.id).items;
  return { db, libraries, storage, enable, scan, titles, assets };
}
const song = Buffer.concat([tags, frames(1000)]);

for (const enabled of [false, true])
  test(`scanning a new remote library ${enabled ? 'reads embedded metadata once per unchanged file' : 'reads no file by default'}`, async (t) => {
    const { db, libraries, storage, scan } = await remoteLibrary(t, enabled, { 'folder/file.mp3': song });
    assert.equal((await scan()).state, 'complete');
    const album = db.get<{ id: string; title: string }>("SELECT id,title FROM media_items WHERE kind='album'")!;
    if (!enabled) {
      assert.equal(album.title, 'folder');
      assert.equal(storage.ranges.length, 0);
      return;
    }
    assert.equal(album.title, 'Remote album');
    const requests = storage.ranges.length;
    assert.equal((await scan()).state, 'complete');
    assert.equal(storage.ranges.length, requests);
    const cover = await new MediaArtwork(db, libraries).cover(admin, album.id);
    assert.equal(cover.contentType, 'image/jpeg');
    assert.deepEqual(cover.bytes, JPEG);
  });

test('a remote file which cannot be downloaded is imported by name and read by a later scan', async (t) => {
  const { storage, scan, titles, assets } = await remoteLibrary(t, true, { 'a/bad.mp3': song, 'b/good.mp3': song });
  storage.unreachable.add('a/bad.mp3');
  assert.equal((await scan()).state, 'complete');
  assert.deepEqual(titles('track'), ['Remote title', 'bad']);
  storage.unreachable.clear();
  assert.equal((await scan()).state, 'complete');
  assert.deepEqual(titles('track'), ['Remote title', 'Remote title']);
  // A changed file keeps its known metadata while it can't be downloaded, and is read again afterwards.
  storage.modifiedAt = 2;
  storage.unreachable.add('a/bad.mp3');
  assert.equal((await scan()).state, 'complete');
  assert.deepEqual(titles('track'), ['Remote title', 'Remote title']);
  assert.equal(assets().find((asset) => asset.ref === 'a/bad.mp3')!.probe.status, 'failed');
  storage.unreachable.clear();
  assert.equal((await scan()).state, 'complete');
  assert.ok(assets().every((asset) => asset.probe.status === 'ready'));
});

test('a remote scan fails without publishing when the storage goes down or refuses the credentials', async (t) => {
  const files = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`folder/${index}.mp3`, song]));
  const { storage, scan, titles } = await remoteLibrary(t, true, files);
  storage.failure = unavailable();
  assert.equal((await scan()).error, 'openlist-unavailable');
  assert.deepEqual(titles('track'), []);
  storage.failure = new AppError(502, 'MEDIA_OPENLIST_AUTH', 'refused');
  assert.equal((await scan()).error, 'openlist-auth-failed');
});

test('a drive without range support is skipped after a few files, other drives are still read', async (t) => {
  const names = (drive: string) => Array.from({ length: 20 }, (_, index) => `${drive}/${index}.mp3`);
  const files = Object.fromEntries([...names('a'), ...names('b')].map((ref) => [ref, song]));
  const { storage, scan, titles } = await remoteLibrary(t, true, files);
  // A single file does not make the rest of its drive skipped.
  storage.withoutRange.add('a/0.mp3');
  assert.equal((await scan()).state, 'complete');
  const tagged = () => titles('track').filter((title) => title === 'Remote title').length;
  assert.equal(tagged(), 39);
  storage.modifiedAt = 2;
  for (const ref of names('a')) storage.withoutRange.add(ref);
  storage.requests.length = 0;
  const job = await scan();
  assert.equal(job.state, 'complete');
  const requested = (drive: string) => new Set(storage.requests.filter((ref) => ref.startsWith(`${drive}/`))).size;
  assert.ok(requested('a') < 8, `${requested('a')} files of the drive without range support`);
  assert.equal(requested('b'), 20);
  assert.deepEqual(
    job.diagnostics!.logs.filter(({ message }) => message.includes('Range')).map(({ message }) => message.slice(-2)),
    ['/a'],
  );
  assert.equal(tagged(), 39, 'known metadata is kept');
});

test('a remote cover is read without sampling the duration, up to 5 MiB', async () => {
  const cover = (bytes: number) => frame('APIC', '\0image/jpeg\0', Buffer.from([3]), '\0', JPEG, Buffer.alloc(bytes));
  const vbr = frames(40_000, true);
  const storage = new MemoryStorage({
    'a.mp3': Buffer.concat([tags, vbr]),
    'large.mp3': Buffer.concat([id3(cover(5 * 1024 * 1024)), frames(100)]),
  });
  assert.deepEqual(await readRemotePicture(storage, await storage.stat('a.mp3'), 1), JPEG);
  assert.ok(storage.requests.length <= 2, `${storage.requests.length} requests`);
  await assert.rejects(readRemotePicture(storage, await storage.stat('large.mp3'), 1), /too large/);
});

test('an empty remote file is not requested', async () => {
  const storage = new MemoryStorage({ 'a.mp3': Buffer.alloc(0) });
  assert.deepEqual(await probeRemoteAudio(storage, await storage.stat('a.mp3')), { status: 'failed', info: null });
  assert.equal(storage.requests.length, 0);
});

test('invalid durations and chapters of remote files are left out', () => {
  const chapters = [
    { title: 'One', start: 0, timeScale: 1000 },
    { title: 'No time scale', start: 5, timeScale: 0 },
    { title: 'x'.repeat(40_000), start: 2000, end: Number.NaN, timeScale: 1000 },
    { title: undefined, start: 3000, end: 4000, timeScale: 1000 },
  ];
  const info = toTechnicalInfo({
    common: { chapters },
    format: { duration: Number.POSITIVE_INFINITY },
  } as unknown as Parameters<typeof toTechnicalInfo>[0]);
  assert.equal(info.duration, null);
  assert.deepEqual(info.chapters, [
    { title: 'One', start: 0, end: 2 },
    { title: 'x'.repeat(32_000), start: 2, end: 3 },
    { title: '', start: 3, end: 4 },
  ]);
});

test('metadata of unchanged remote files survives a probe upgrade while it cannot be read', async (t) => {
  const { db, storage, enable, scan, titles, assets } = await remoteLibrary(t, true, { 'folder/file.mp3': song });
  await scan();
  const legacy = { ...assets()[0]!.probe.info!, schemaVersion: 0 };
  db.run('UPDATE media_assets SET technical_json=?', JSON.stringify(legacy));
  enable(false);
  assert.equal((await scan()).state, 'complete', 'option turned off');
  assert.deepEqual(assets()[0]!.probe, { status: 'ready', info: legacy });
  enable(true);
  storage.unreachable.add('folder/file.mp3');
  assert.equal((await scan()).state, 'complete', 'file unreachable');
  assert.deepEqual(assets()[0]!.probe, { status: 'ready', info: legacy });
  storage.unreachable.clear();
  assert.equal((await scan()).state, 'complete');
  assert.equal(assets()[0]!.probe.info!.schemaVersion, MEDIA_PROBE_VERSION);
  assert.deepEqual(titles('track'), ['Remote title']);
});
