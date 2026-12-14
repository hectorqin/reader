import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ENTRYPOINT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'docker-entrypoint.sh');

async function runEntrypoint(options: {
  uid?: string;
  readerUid?: string;
  readerGid?: string;
  dirOwner?: string;
  dbOwner?: string;
  env?: Record<string, string | undefined>;
}) {
  const root = await mkdtemp(join(tmpdir(), 'reader-entrypoint-'));
  const bin = join(root, 'bin');
  const dataDir = join(root, 'data');
  const logFile = join(root, 'calls.log');
  await mkdir(bin);
  await mkdir(dataDir);
  if (options.dbOwner !== undefined) {
    await writeFile(join(dataDir, 'reader.db'), '');
  }
  const writeStub = async (name: string, body: string) => {
    const file = join(bin, name);
    await writeFile(file, `#!/bin/sh\n${body}\n`);
    await chmod(file, 0o755);
  };
  await writeStub(
    'id',
    `if [ "$1" = "-u" ] && [ "$2" = "reader" ]; then echo "${options.readerUid ?? '100'}"; exit 0; fi
if [ "$1" = "-g" ] && [ "$2" = "reader" ]; then echo "${options.readerGid ?? '101'}"; exit 0; fi
if [ "$1" = "-u" ]; then echo "${options.uid ?? '0'}"; exit 0; fi
exit 1`,
  );
  await writeStub(
    'stat',
    `if [ "$1" = "-c" ] && [ "$3" = "${dataDir}" ]; then echo "${options.dirOwner ?? '0:0'}"; exit 0; fi
if [ "$1" = "-c" ] && [ "$3" = "${dataDir}/reader.db" ]; then echo "${options.dbOwner ?? '0:0'}"; exit 0; fi
exit 1`,
  );
  await writeStub('chown', `echo "chown $*" >> "${logFile}"`);
  await writeStub('su-exec', `echo "su-exec $*" >> "${logFile}"`);
  await writeStub('fake-server', `echo "direct $*" >> "${logFile}"`);
  try {
    const env: Record<string, string> = {
      PATH: `${bin}:/usr/bin:/bin`,
      DATA_DIR: dataDir,
    };
    for (const [k, v] of Object.entries(options.env ?? {})) {
      if (v !== undefined) env[k] = v;
    }
    const result = await execFileAsync('sh', [ENTRYPOINT, 'fake-server', '--ok'], { env });
    const log = (await readFile(logFile, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
    return { code: 0, stdout: result.stdout, stderr: result.stderr, log, dataDir };
  } catch (error: unknown) {
    const err = error as { code?: number; stdout?: string; stderr?: string };
    const log = (await readFile(logFile, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean);
    return { code: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '', log, dataDir };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('docker-entrypoint defaults to reader user and only chowns when owner differs', async () => {
  const first = await runEntrypoint({ dirOwner: '0:0' });
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(first.log, [`chown -R 100:101 ${first.dataDir}`, 'su-exec 100:101 fake-server --ok']);

  const second = await runEntrypoint({ dirOwner: '100:101' });
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(second.log, ['su-exec 100:101 fake-server --ok']);
});

test('docker-entrypoint honors PUID and PGID and re-chowns DATA_DIR on switch', async () => {
  const switched = await runEntrypoint({
    dirOwner: '100:101',
    dbOwner: '100:101',
    env: { PUID: '1000', PGID: '100' },
  });
  assert.equal(switched.code, 0, switched.stderr);
  assert.deepEqual(switched.log, [`chown -R 1000:100 ${switched.dataDir}`, 'su-exec 1000:100 fake-server --ok']);
});

test('docker-entrypoint runs directly as root when PUID=0 and PGID=0', async () => {
  const rootRun = await runEntrypoint({ env: { PUID: '0', PGID: '0' } });
  assert.equal(rootRun.code, 0, rootRun.stderr);
  assert.deepEqual(rootRun.log, ['direct --ok']);
});

test('docker-entrypoint rejects non-numeric PUID/PGID and bypasses privilege drop when non-root', async () => {
  const badUid = await runEntrypoint({ env: { PUID: 'abc' } });
  assert.equal(badUid.code, 1);
  assert.match(badUid.stderr, /PUID must be a non-negative integer/);

  const badGid = await runEntrypoint({ env: { PGID: '-1' } });
  assert.equal(badGid.code, 1);
  assert.match(badGid.stderr, /PGID must be a non-negative integer/);

  const nonRoot = await runEntrypoint({ uid: '1000', env: { PUID: '1000', PGID: '1000' } });
  assert.equal(nonRoot.code, 0, nonRoot.stderr);
  assert.deepEqual(nonRoot.log, ['direct --ok']);
});
