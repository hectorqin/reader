# OPDS server and WebDAV backup

[Documentation](README.md) · [简体中文](opds-webdav.zh-CN.md) · **English**

## Opening your Reader shelf in other reading apps

1. Sign in to Reader and open Me → External readers (you can also tap Connect external readers in the shelf settings at the top right of the shelf page, or under Me → Preferences → Shelf).
2. Enter a client name and tap Create OPDS credential. Copy the Catalog URL, OPDS username and OPDS password into a reading app that supports OPDS 1.2 / HTTP Basic.
3. The password is shown only once and is valid for one year. If you lose it, revoke it and create a new one; your Reader sign-in password is never used.

The Catalog URL is usually `https://your-domain/opds`. If your reverse proxy adds a path prefix, set the public URL to the full external address under Me → Services → Login and service access (登录与服务访问) (the old `PUBLIC_URL` environment variable is only imported on first initialization), and make sure the reverse proxy forwards the OPDS routes and the Authorization header. Public deployments must use HTTPS.

The first version offers the file books on the current account's non-hidden shelf, search, 50 books per page, covers, and original-file downloads with Range support. Chapter books and folder comics are not published yet. Catalog and download requests both re-verify the client credential and the account status, and are marked private/no-store. After a credential is revoked or the account is disabled, new requests fail immediately; files already downloaded to an external device cannot be deleted remotely.

Read-only app credentials are stored as SHA-256 digests and cannot be used for Reader's regular API or for writes. Each account can have at most 20 clients. Support varies among third-party clients: this round was tested against Reader's built-in OPDS client, and Calibre, iOS and e-ink clients have not yet been tested one by one.

Endpoints:

| Endpoint | Authentication | Purpose |
| --- | --- | --- |
| GET/POST `/api/v1/opds/credentials` | Reader Bearer | List/create your own client credentials; creation returns a one-time password |
| DELETE `/api/v1/opds/credentials/:id` | Reader Bearer | Revoke your own credential |
| GET `/opds?search=keyword&page=1` | OPDS Basic | Atom acquisition feed |
| GET `/opds/search.xml` | OPDS Basic | OpenSearch description |
| GET `/opds/books/:id/content`, `/cover` | OPDS Basic | Original file/cover; both check the account's shelf permission |

## Uploading a consistent backup to WebDAV

Administrators can upload a completed backup directory from Me → Services → WebDAV backup (WebDAV 备份) or from the CLI; this does not sync the running DATA_DIR directly, and it is not Legado progress interoperability. First, as described in the [backup guide](backup.en.md), stop every related server process and create and verify a backup. Reader can be started again for the upload phase; the backup directory stays unchanged.

Run this in the compiled server directory:

```sh
# First save the WebDAV destination, username and password under Me → Services → WebDAV backup; DATA_DIR points to the running instance's data directory
node dist/maintenance/webdav-cli.js /backups/reader-20260924 reader-20260924.zip
```

The target WebDAV collection must already exist, and the account needs HEAD, PUT, GET, MOVE and DELETE permissions. Only HTTPS is accepted (HTTP is allowed for loopback testing), and credentials are never forwarded through redirects. Original files and the final ZIP are limited to 2 GiB by default; you can set the upload limit on the WebDAV settings page. The ZIP32 limit is under 4 GiB, with at most 60000 directory records. Packing uses local temporary disk, so the server needs enough space.

The flow is: verify the directory → stream it into a ZIP → verify the directory again → check for a target with the same name → upload to a random temporary file → download it and check size/SHA-256 → publish with `MOVE` and `Overwrite: F`. Transient PUT errors are tried at most three times; authentication failures, verification failures or a final MOVE error never force an overwrite. If the final publish result is uncertain, check the remote side; MOVE is not retried automatically.

Cancellation or failure tries to delete this run's random temporary file; under persistent network failures `.reader-upload-*.zip` may be left behind, and administrators should check and clean it up. The first version does not delete old backups automatically or schedule jobs. The password is stored in the instance database and is never echoed to the page or written to logs; backups contain these credentials, so restrict access to them.

To restore, download the ZIP and extract it into a new empty directory (on Linux, keeping permissions and internal symlinks), run `maintenance/cli.js verify`, and once it passes, restore into a new DATA_DIR as described in the backup guide. Use a trusted tool to extract; backups contain account data and token.secret, so use private WebDAV storage with controlled download permissions.
