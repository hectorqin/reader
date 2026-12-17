# Data backup and restore

[Documentation](README.md) · [Configuration](configuration.en.md) · [简体中文](backup.zh-CN.md)

The maintenance commands ship with the server build and cover the whole `DATA_DIR`: SQLite (including WAL), accounts, shelves, progress, notes, signing keys, media metadata, favorites and play history, downloads and caches. SQLite's shared-memory files are regenerated and are not part of the backup. **Original books in `BOOKS_DIR`, original media files, OpenList mount configuration, Compose configuration and environment variables must be backed up separately.** If the signing key is provided through an environment variable, keep that configuration as well.

This is an offline maintenance tool. Stop every server process that uses the data directory before running backup/restore; `--server-stopped` is the operator's confirmation and does not detect or stop the server by itself. Checksums detect accidental corruption; they do not prove that a backup came from a trusted source.

## Separate media database

On startup, the current server migrates media data from the old `reader.db` into `media.db` in the same `DATA_DIR`; reading and account data stay in `reader.db`. The first migration keeps the old media tables, but after the switch only `media.db` is updated; the old tables no longer reflect the latest favorites, progress or scan results.

Backups must include both databases and their WAL files from the whole data directory. Do not copy `reader.db` alone, mix two databases from different times, or delete `media.db` in an attempt to rescan. Once activated, a missing media database makes the migration refuse to run, so old data cannot overwrite later writes. The tool also verifies the integrity of both databases, media foreign keys and the pairing identity; a matching identity still cannot prove that two separately copied files come from the same moment, so you must still stop the server and back up everything together.

If the media migration or worker thread fails to start, the server logs the error and media endpoints return 503; reading keeps working. Repair the paired data and restart the server to bring media back; it never falls back to the old media tables automatically. This degraded mode does not mean the data is complete: while the database is missing, the backup tool still refuses to produce an incomplete two-database backup.

When restoring into a new directory, the pairing identity travels with the databases, so the original path records do not need to change. After restoring, besides checking reading, also check media libraries, favorites and media progress. Original media folders are not part of `DATA_DIR`; back them up separately and keep their mount paths available.

To roll back to a server version from before the split, use a complete backup taken before the split; you cannot simply swap in the old server program and keep reading the old media tables, or updates made after the switch will be invisible. The version-1 media migration marker, used only during development, is bound to the old path; before relocating, upgrade it to a pairing-identity marker with the current version at the original path.

## Creating and verifying

For a source install, first run `npm run build` in `server`, then:

```sh
node server/dist/maintenance/cli.js backup /absolute/data /absolute/backups/reader-20260923 --server-stopped
node server/dist/maintenance/cli.js verify /absolute/backups/reader-20260923
```

The target directory must not exist yet, and its parent must already exist; it cannot overlap with the data directory. The tool copies file by file while computing SHA-256, checks source and target again after copying, and checks SQLite integrity. It never overwrites an old backup.

Docker Compose (Linux/macOS shell below; first make sure the current image includes the maintenance commands):

```sh
mkdir -p ./backups
docker compose stop reader
docker compose run --rm --no-deps --user 0:0 --entrypoint node \
  -v "$(pwd)/backups:/backups" reader \
  dist/maintenance/cli.js backup /data /backups/reader-20260923 --server-stopped
docker compose run --rm --no-deps --user 0:0 --entrypoint node \
  -v "$(pwd)/backups:/backups" reader \
  dist/maintenance/cli.js verify /backups/reader-20260923
docker compose up -d reader
```

If backup or verification fails, deal with the error first and do not continue upgrading. Running only `verify` can check a separate backup directory while the original server is running, but do not modify the backup at the same time.

On Windows, source-install commands can use absolute paths such as `"D:/reader/data"`. For Docker bind mounts, replace `$(pwd)` with an absolute path.

## Restoring into a new directory

Verify the backup first, then restore into a new data directory that does not exist yet:

```sh
node server/dist/maintenance/cli.js restore /absolute/backups/reader-20260923 /absolute/data-restored --server-stopped
```

The Docker example uses a separate temporary container that does not mount the old data directory. Replace `READER_IMAGE` with the actual image tag that includes the maintenance commands:

```sh
docker compose stop reader
docker run --rm --user 0:0 --entrypoint node \
  -v "$(pwd)/backups:/backups" \
  -v "$(pwd):/restore" READER_IMAGE \
  dist/maintenance/cli.js restore /backups/reader-20260923 /restore/data-restored --server-stopped
# The maintenance container above writes as root; only fix ownership of the newly restored directory.
docker run --rm --user 0:0 --entrypoint chown \
  -v "$(pwd)/data-restored:/data" READER_IMAGE -R reader:reader /data
```

Once the restore succeeds and the ownership fix above is done, change the Compose data mount to `./data-restored:/data`, keep the book mount and environment variables, and start the same server version. The normal startup entrypoint only handles the `/data` root and does not recursively fix ownership of restored files; for source installs, likewise make sure the runtime account can read and write the whole restored directory.

Acceptance: the original accounts can sign in; shelves, progress, notes and source settings are correct; downloaded content is readable. Keep the old data directory until you have confirmed this; to roll back, stop the server and switch back to the old mount.

## Failures and limitations

- A failed target keeps `.reader-backup-incomplete`, and the server refuses to start from that directory. Do not delete the marker by hand to bypass verification; fix the cause and run the operation again into a new directory.
- `reader-backup.json` is the file manifest of a completed backup. A backup directory cannot be used directly as the runtime data directory; you must run restore.
- Only databases of the current Node version of reader are supported; old Java-version `/storage` data is not converted.
- Relative symlinks inside the directory are kept; absolute links, links pointing outside and special device files are rejected. Creating symlinks on Windows may require Developer Mode or the corresponding privilege.
- This tool does not guarantee consistency when copying while the server is running; stopping the server is a prerequisite. With many books a backup can be large, so make sure the target has enough space.
- Backups contain accounts and source and OpenList credentials; store them with restricted permissions.

- [OPDS server access and WebDAV backup upload](opds-webdav.en.md)
