import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { MediaDatabase } from './read-database.ts';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.ts';
import { LocalMediaStorage } from './storage/local.ts';
import { OpenListMediaStorage, normalizeOpenList } from './storage/openlist.ts';
import type { OpenListConnection } from './storage/openlist.ts';
import type { MediaStorage } from './storage/types.ts';
import { DatabaseMediaAccounts } from './accounts.ts';
import type { MediaAccounts } from './accounts.ts';
import type { MediaAccountReferences } from './accounts.ts';

export type MediaLibraryKind = 'video' | 'music' | 'audiobook';
export interface MediaActor {
  id: string;
  role: 'admin' | 'member';
}
export interface MediaLibrary {
  id: string;
  name: string;
  kind: MediaLibraryKind;
  access: 'all' | 'restricted';
  storage: 'local' | 'openlist';
  createdAt: number;
  updatedAt: number;
}
export interface CreateMediaLibrary {
  name: string;
  kind: MediaLibraryKind;
  root: string;
  access: 'all' | 'restricted';
  requestId?: string;
  storage?: 'local' | 'openlist';
  openlist?: OpenListConnection;
}
interface OpenListRow {
  base_url: string;
  token: string;
  password: string;
}
interface LibraryRow {
  id: string;
  name: string;
  kind: MediaLibraryKind;
  root: string;
  access: 'all' | 'restricted';
  created_at: number;
  updated_at: number;
}

/** Independent, additive media schema. The reading tables are not migrated here. */
export class MediaLibraries {
  constructor(
    private readonly db: MediaDatabase,
    initialize = true,
    private readonly accounts: MediaAccounts = new DatabaseMediaAccounts(db),
    private readonly references?: MediaAccountReferences,
    /** Local roots must stay outside DATA_DIR (reader.db, media.db, signing keys). */
    private readonly dataDir?: string,
  ) {
    if (!initialize) return;
    db.transaction(() => {
      db.run(`CREATE TABLE IF NOT EXISTS media_libraries (
        id TEXT PRIMARY KEY, name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('video','music','audiobook')),
        storage TEXT NOT NULL DEFAULT 'local' CHECK(storage = 'local'),
        root TEXT NOT NULL,
        access TEXT NOT NULL CHECK(access IN ('all','restricted')),
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
      db.run(`CREATE TABLE IF NOT EXISTS media_library_users (
        library_id TEXT NOT NULL REFERENCES media_libraries(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(library_id,user_id))`);
      db.run(`CREATE TABLE IF NOT EXISTS media_library_creations (
        actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL, input_json TEXT NOT NULL,
        library_id TEXT NOT NULL REFERENCES media_libraries(id) ON DELETE CASCADE,
        PRIMARY KEY(actor_id,request_id))`);
      // An additive adapter table preserves legacy local-library constraints and all foreign keys.
      db.run(`CREATE TABLE IF NOT EXISTS media_library_openlist (
        library_id TEXT PRIMARY KEY REFERENCES media_libraries(id) ON DELETE CASCADE,
        base_url TEXT NOT NULL, token TEXT NOT NULL, password TEXT NOT NULL)`);
    });
  }

  private public(row: LibraryRow): MediaLibrary {
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      access: row.access,
      storage: this.openlist(row.id) ? 'openlist' : 'local',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  private openlist(id: string): OpenListRow | undefined {
    return this.db.get<OpenListRow>(
      'SELECT base_url,token,password FROM media_library_openlist WHERE library_id=?',
      id,
    );
  }

  private admin(actor: MediaActor): void {
    if (actor.role !== 'admin') throw forbidden('admin role required', 'ADMIN_REQUIRED');
  }

  list(actor: MediaActor): MediaLibrary[] {
    return this.db
      .all<LibraryRow>(
        `SELECT l.* FROM media_libraries l WHERE ? = 'admin'
      OR l.access = 'all' OR EXISTS (SELECT 1 FROM media_library_users u
        WHERE u.library_id=l.id AND u.user_id=?) ORDER BY l.created_at,l.id`,
        actor.role,
        actor.id,
      )
      .map((row) => this.public(row));
  }

  get(actor: MediaActor, id: string): MediaLibrary {
    return this.public(this.accessible(actor, id));
  }

  private accessible(actor: MediaActor, id: string): LibraryRow {
    const row = this.db.get<LibraryRow>(
      `SELECT l.* FROM media_libraries l WHERE l.id=? AND
      (?='admin' OR l.access='all' OR EXISTS (SELECT 1 FROM media_library_users u
        WHERE u.library_id=l.id AND u.user_id=?))`,
      id,
      actor.role,
      actor.id,
    );
    if (!row) throw notFound('media library not found');
    return row;
  }

  async create(actor: MediaActor, input: CreateMediaLibrary): Promise<MediaLibrary> {
    this.admin(actor);
    if (
      !input ||
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      input.name.length > 200 ||
      !['video', 'music', 'audiobook'].includes(input.kind) ||
      !['all', 'restricted'].includes(input.access) ||
      typeof input.root !== 'string' ||
      !['local', 'openlist'].includes(input.storage || 'local')
    ) {
      throw badRequest('invalid media library configuration');
    }
    if (
      input.requestId !== undefined &&
      (typeof input.requestId !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(input.requestId))
    ) {
      throw badRequest('invalid library creation request id');
    }
    const remote = input.storage === 'openlist' ? normalizeOpenList(input.openlist!, input.root) : undefined;
    if (!remote && (!isAbsolute(input.root) || input.openlist !== undefined))
      throw badRequest('invalid media library configuration');
    // Keep local receipts compatible; never duplicate remote credentials in receipt records.
    const fingerprint = remote
      ? createHash('sha256')
          .update(JSON.stringify([input.name.trim(), input.kind, remote, input.access]))
          .digest('hex')
      : JSON.stringify([input.name.trim(), input.kind, input.root, input.access]);
    const previous = () => {
      if (!input.requestId) return null;
      const receipt = this.db.get<{ input_json: string; library_id: string }>(
        'SELECT input_json,library_id FROM media_library_creations WHERE actor_id=? AND request_id=?',
        actor.id,
        input.requestId,
      );
      if (!receipt) return null;
      if (receipt.input_json !== fingerprint)
        throw conflict('creation request already used for different configuration', 'MEDIA_CREATION_CONFLICT');
      return this.get(actor, receipt.library_id);
    };
    const existing = previous();
    if (existing) return existing;
    if (remote) await new OpenListMediaStorage(remote.connection, remote.root).validate();
    else await LocalMediaStorage.create(input.root);
    const root = remote?.root ?? (await realpath(input.root));
    if (!remote) await this.assertOutsideData(root);
    return this.db.transaction(() => {
      // Another request can finish while the directory validation is awaiting I/O.
      const existing = previous();
      if (existing) return existing;
      const id = randomUUID(),
        now = Date.now();
      this.db.run(
        `INSERT INTO media_libraries(id,name,kind,root,access,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?)`,
        id,
        input.name.trim(),
        input.kind,
        root,
        input.access,
        now,
        now,
      );
      if (remote)
        this.db.run(
          'INSERT INTO media_library_openlist(library_id,base_url,token,password) VALUES(?,?,?,?)',
          id,
          remote.connection.baseUrl,
          remote.connection.token || '',
          remote.connection.password || '',
        );
      if (input.requestId)
        this.db.run(
          'INSERT INTO media_library_creations(actor_id,request_id,input_json,library_id) VALUES(?,?,?,?)',
          actor.id,
          input.requestId,
          fingerprint,
          id,
        );
      return this.get(actor, id);
    });
  }

  configuration(actor: MediaActor, id: string) {
    this.admin(actor);
    const row = this.accessible(actor, id);
    const remote = this.openlist(id);
    return {
      ...this.public(row),
      root: row.root,
      ...(remote
        ? { openlist: { baseUrl: remote.base_url, hasToken: !!remote.token, hasPassword: !!remote.password } }
        : {}),
      userIds: this.db
        .all<{ user_id: string }>('SELECT user_id FROM media_library_users WHERE library_id=? ORDER BY user_id', id)
        .map((u) => u.user_id),
    };
  }

  rename(actor: MediaActor, id: string, name: string): MediaLibrary {
    this.admin(actor);
    this.accessible(actor, id);
    if (typeof name !== 'string' || !name.trim() || name.length > 200) throw badRequest('invalid library name');
    this.db.run('UPDATE media_libraries SET name=?,updated_at=? WHERE id=?', name.trim(), Date.now(), id);
    return this.get(actor, id);
  }

  /**
   * Resolve and check a new local root: an existing, readable directory, outside
   * DATA_DIR and neither inside nor containing another local library's root.
   */
  private async localRoot(input: string, libraryId: string): Promise<string> {
    if (typeof input !== 'string' || !input.trim() || input.length > 4000 || input.includes('\0') || !isAbsolute(input))
      throw badRequest('服务器目录必须是绝对路径', 'MEDIA_ROOT_INVALID');
    let root: string;
    try {
      root = await realpath(input);
      if (!(await lstat(root)).isDirectory()) throw badRequest('服务器目录不是文件夹', 'MEDIA_ROOT_INVALID');
      await access(root, constants.R_OK | constants.X_OK);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw badRequest('服务器目录不存在或不可读取', 'MEDIA_DIRECTORY_UNAVAILABLE');
    }
    await this.assertOutsideData(root);
    this.assertNoOverlap(root, libraryId);
    return root;
  }

  /** Neither inside DATA_DIR nor an ancestor of it: a scan must never walk reader.db, media.db or keys. */
  private async assertOutsideData(root: string): Promise<void> {
    if (!this.dataDir) return;
    const data = await realpath(this.dataDir).catch(() => resolve(this.dataDir!));
    if (contains(data, root) || contains(root, data))
      throw badRequest('媒体库目录不能位于数据目录内，也不能包含数据目录', 'MEDIA_ROOT_IN_DATA_DIR');
  }

  private assertNoOverlap(root: string, libraryId: string): void {
    for (const other of this.db.all<{ id: string; name: string; root: string }>(
      `SELECT l.id,l.name,l.root FROM media_libraries l WHERE l.id<>?
      AND NOT EXISTS (SELECT 1 FROM media_library_openlist o WHERE o.library_id=l.id)`,
      libraryId,
    ))
      if (contains(other.root, root) || contains(root, other.root))
        throw conflict(`目录与媒体库“${other.name}”的目录重叠`, 'MEDIA_ROOT_OVERLAP');
  }

  /**
   * Name, OpenList credentials and the root directory. `rootChanged` tells the
   * caller to rescan; assets keep their identity by library-relative path.
   */
  async update(
    actor: MediaActor,
    id: string,
    input: { name?: string; root?: string; openlist?: Pick<OpenListConnection, 'token' | 'password'> },
    /** Runs after validation and before the write, e.g. to stop a scan of the old root. */
    beforeWrite?: (rootChanged: boolean) => Promise<void>,
  ): Promise<MediaLibrary & { rootChanged: boolean }> {
    this.admin(actor);
    const row = this.accessible(actor, id),
      old = this.openlist(id);
    if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200))
      throw badRequest('invalid library name');
    if (input.openlist !== undefined && !old) throw badRequest('this library is not connected to OpenList');
    if (input.root !== undefined && typeof input.root !== 'string') throw badRequest('invalid media library root');
    let root = row.root;
    if (input.root !== undefined && input.root !== row.root)
      root = old
        ? normalizeOpenList({ baseUrl: old.base_url }, input.root).root
        : input.root.trim() === row.root
          ? row.root
          : await this.localRoot(input.root.trim(), id);
    const rootChanged = root !== row.root;
    const next =
      old && (input.openlist !== undefined || rootChanged)
        ? normalizeOpenList(
            {
              baseUrl: old.base_url,
              token: input.openlist?.token ?? old.token,
              password: input.openlist?.password ?? old.password,
            },
            root,
          )
        : undefined;
    if (next) await new OpenListMediaStorage(next.connection, next.root).validate();
    await beforeWrite?.(rootChanged);
    return this.db.transaction(() => {
      // Validation awaited I/O: do not silently overwrite another administrator's concurrent change.
      const latest = this.db.get<{ root: string }>('SELECT root FROM media_libraries WHERE id=?', id);
      if (!latest) throw notFound('media library not found');
      if (latest.root !== row.root || JSON.stringify(this.openlist(id)) !== JSON.stringify(old))
        throw conflict('媒体库配置已变更，请刷新后重试', 'MEDIA_CONFIGURATION_CHANGED');
      if (next)
        this.db.run(
          'UPDATE media_library_openlist SET token=?,password=? WHERE library_id=?',
          next.connection.token || '',
          next.connection.password || '',
          id,
        );
      if (rootChanged) {
        if (!old) this.assertNoOverlap(root, id);
        this.db.run('UPDATE media_libraries SET root=?,updated_at=? WHERE id=?', root, Date.now(), id);
      }
      const library = input.name === undefined ? this.get(actor, id) : this.rename(actor, id, input.name);
      return { ...library, rootChanged };
    });
  }

  /**
   * Removes the library and every catalog/user record derived from it in one
   * transaction. Storage files are never touched. Callers stop scans and other
   * background work for the library first.
   */
  remove(actor: MediaActor, id: string): void {
    this.admin(actor);
    this.db.transaction(() => {
      this.accessible(actor, id);
      // Tables belong to optional collaborators; a bare setup may not have created them.
      const has = (table: string) => !!this.db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", table);
      const run = (table: string, sql: string) => {
        if (has(table)) this.db.run(sql, id);
      };
      const assets = 'SELECT id FROM media_assets WHERE library_id=?',
        items = 'SELECT id FROM media_items WHERE library_id=?',
        parts = `SELECT p.id FROM media_parts p JOIN media_assets a ON a.id=p.asset_id WHERE a.library_id=?`;
      if (has('media_parts')) {
        const partIds = new Set(this.db.all<{ id: string }>(parts, id).map((row) => row.id));
        // Personal state references parts without cascades; it goes first.
        for (const table of ['media_queue', 'media_progress', 'media_playback_sessions', 'media_watch_time'])
          run(table, `DELETE FROM ${table} WHERE part_id IN (${parts})`);
        if (partIds.size && has('media_background_grants'))
          for (const grant of this.db.all<{ id: string; parts_json: string }>(
            'SELECT id,parts_json FROM media_background_grants',
          )) {
            const all = JSON.parse(grant.parts_json) as string[],
              remaining = all.filter((part) => !partIds.has(part));
            if (remaining.length === all.length) continue;
            this.db.run(
              'UPDATE media_background_grants SET parts_json=?,revoked=CASE WHEN ?=0 THEN 1 ELSE revoked END WHERE id=?',
              JSON.stringify(remaining),
              remaining.length,
              grant.id,
            );
          }
        run('media_parts', `DELETE FROM media_parts WHERE asset_id IN (${assets})`);
      }
      run('media_scrape_job_items', `DELETE FROM media_scrape_job_items WHERE item_id IN (${items})`);
      run('media_editions', `DELETE FROM media_editions WHERE item_id IN (${items})`);
      // One statement: parent links inside the library are checked at its end.
      run('media_items', 'DELETE FROM media_items WHERE library_id=?');
      run('media_assets', 'DELETE FROM media_assets WHERE library_id=?');
      run('ai_scan_jobs', 'DELETE FROM ai_scan_jobs WHERE library_id=?');
      run('ai_scan_results', 'DELETE FROM ai_scan_results WHERE library_id=?');
      // Scan jobs/stage, grants, receipts, OpenList, rules and previews cascade.
      this.db.run('DELETE FROM media_libraries WHERE id=?', id);
    });
  }

  setAccess(actor: MediaActor, id: string, access: 'all' | 'restricted', userIds: string[]): void {
    this.admin(actor);
    this.accessible(actor, id);
    if (
      !['all', 'restricted'].includes(access) ||
      !Array.isArray(userIds) ||
      userIds.length > 1000 ||
      userIds.some((u) => typeof u !== 'string')
    ) {
      throw badRequest('invalid media library access');
    }
    this.db.transaction(() => {
      for (const userId of new Set(userIds)) {
        const user = this.accounts.get(userId);
        if (
          !user ||
          (user.disabled !== 0 &&
            !this.db.get('SELECT 1 FROM media_library_users WHERE library_id=? AND user_id=?', id, userId))
        ) {
          throw badRequest('unknown or disabled user');
        }
      }
      this.db.run('DELETE FROM media_library_users WHERE library_id=?', id);
      for (const userId of new Set(userIds)) {
        this.references?.ensure(userId);
        this.db.run('INSERT INTO media_library_users(library_id,user_id) VALUES(?,?)', id, userId);
      }
      this.db.run('UPDATE media_libraries SET access=?,updated_at=? WHERE id=?', access, Date.now(), id);
    });
  }

  /** Check permission at use time, including when opening a previously known resource. */
  async storage(actor: MediaActor, id: string): Promise<MediaStorage> {
    const row = this.accessible(actor, id),
      remote = this.openlist(id);
    return remote
      ? new OpenListMediaStorage({ baseUrl: remote.base_url, token: remote.token, password: remote.password }, row.root)
      : LocalMediaStorage.create(row.root);
  }
}

/** Whether `child` is `parent` or lies below it (both canonical absolute paths). */
function contains(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
