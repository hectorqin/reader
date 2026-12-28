# Configuration

[Project home](../README.md) · [Documentation](README.md) · [简体中文](configuration.zh-CN.md)

For a first installation, follow [getting started](getting-started.en.md). This page covers configuration, maintenance, and troubleshooting.

## Directories and permissions

- `BOOKS_DIR` contains your books. Use `:ro` for read-only access, or `:rw` plus filesystem write permissions for administrator file management.
- `DATA_DIR` stores SQLite, accounts, reading records, keys, covers, scan state, upload staging, downloaded files, and media metadata. It must always be writable.
- `DATA_DIR` must not be the same directory as, or a child of, `BOOKS_DIR`. Startup rejects that configuration.
- By default the image entrypoint runs as the `reader` user and updates `/data` ownership when it does not match; it never changes ownership of the book directory. On NAS devices (such as UGREEN or Synology) where mounted shares report `EACCES` on `/books`, set `PUID` and `PGID` to the host UID/GID that can access the share.

Read-only books do not prevent account or progress updates in the data directory. To enable uploads, check host ACLs and directory permissions as well as changing the mount to `:rw`.

## Business settings in the UI

Me → Services → 功能模块 (Feature modules) controls media globally and the default media permission for new users (both enabled by default). Me → Users controls each account, including administrators. Both switches must allow media. These are database settings, not environment variables; instances sharing the core database share the global switch. Disabling media preserves its data and leaves reading and book TTS available. See [media feature controls](media-features.en.md).

Administrators configure AI features, media playback mode, HTTP speech, scanning, scraping, login lifetimes, public URL, browser origins, TMDB, MusicBrainz and WebDAV under Me → Services. Registration is set under Me → Registration & invites. Values persist in reader.db and apply without restarting.

On first upgrade, legacy business environment variables are imported once. Existing database values, including cleared credentials, always win. See [business settings](business-settings.en.md).

The variables imported once are: `PUBLIC_URL`, `CORS_ORIGINS`, `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL` (login and service access); `SCAN_INTERVAL`, `WATCH_INTERVAL` (the scan interval becomes the smaller of the two that is above 0); `ALLOW_REGISTRATION=true` (registration starts open); `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`; `MEDIA_TMDB_TOKEN`, `MEDIA_TMDB_API_KEY`, `MEDIA_MUSICBRAINZ_USER_AGENT`; `TTS_URL`, `TTS_TOKEN`, `TTS_VOICES_URL`, `TTS_TIMEOUT_MS`, `TTS_CACHE_BYTES`; `WEBDAV_URL`, `WEBDAV_USERNAME`, `WEBDAV_PASSWORD`, `WEBDAV_MAX_BYTES`. New deployments do not need them.

## Interface language and AI output language

The interface language needs no server configuration and no environment variable. Each device chooses System, 简体中文 or English (see [getting started](getting-started.en.md#3-start-and-sign-in)); the choice is stored in the browser, not in reader.db.

- The Web client sends the interface language as the `Accept-Language` header on every API request. AI recaps, chapter summaries, the companion glossary and Ask AI answer in that language; a missing header or an unsupported language falls back to Simplified Chinese. Reverse proxies normally pass this header through unchanged; do not strip or overwrite it.
- Ask AI in Chinese still uses the `assistLanguage` setting (翻译与解答语言, default 简体中文) under Me → Services → AI 功能; in English it always answers in English.
- AI caches are kept per language. Switching languages never shows output written in the other language, and existing Chinese caches stay valid; the first English request for a chapter calls the model again, which counts against your AI quota.
- Group and field names on the Services page are defined by the server and are currently shown in Chinese in both interface languages.
- The Android shell's own texts (notifications, playback controls, launcher shortcuts) follow the Android system language.

## Deployment environment variables

These are defaults when running the server directly. The Docker image additionally sets `DATA_DIR=/data`, `WEB_DIR=/app/web`, `BOOKS_DIR=/books`, and `MEDIA_FFPROBE_PATH=/usr/bin/ffprobe`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `BOOKS_DIR` | `/books` | Book directory |
| `DATA_DIR` | `data` under the current working directory | Server state and caches |
| `HOST` | `0.0.0.0` | Listen address |
| `PORT` | `5888` | Listen port |
| `TRUST_PROXY` | `false` | Trusted reverse-proxy IPs/CIDRs, comma-separated; `loopback` for a proxy on the same host. `true` (trust everyone) is rejected |
| `READER_TOKEN_SECRET` | Generated | Signing secret, at least 16 characters (the old name `JWT_SECRET` still works); if unset, generated and stored in `DATA_DIR/token.secret` |
| `LOG_LEVEL` | `info` | Logging level |
| `PUID` / `PGID` | Built-in `reader` user | Docker image only: UID/GID to run the server process as, to match host/NAS share permissions |
| `MEDIA_FFPROBE_PATH` | `ffprobe` | Local media probe executable; without it media is still indexed, but duration, tags, and chapters may be incomplete |
| `MEDIA_FFMPEG_PATH` | `ffmpeg` | Embedded artwork and subtitle extraction; no transcoding |
| `MEDIA_REMOTE_AUDIO_METADATA` | `false` | `true` reads embedded tags, covers, lyrics, duration and chapters of OpenList music and audiobooks while scanning, with a few ranged requests per new or changed file |
| `WEB_DIR` | `web` under the current working directory | Built Web client directory |

Run `docker compose up -d` after changing environment variables. Keep the signing secret stable to preserve sessions. Accounts, progress, and notes cannot be recovered by rescanning book files.

`X-Forwarded-*` headers from clients are not trusted by default. Behind a reverse proxy, list the proxy addresses in `TRUST_PROXY` and have the proxy overwrite the forwarded headers. Otherwise rate limits aggregate on the proxy's own IP and same-origin HTTPS detection cannot see the forwarded protocol and host. Never list networks that clients can reach directly as trusted proxies.

Authentication endpoints are rate limited: login 60 per IP per minute, and at most 10 attempts per IP and username per minute (reset by a successful login); registration 5 per IP per 10 minutes; refresh 240 per IP per minute; password change and admin reset 20 per IP per 10 minutes. At most 4 password-hashing operations run at once. Limits return `429` with `Retry-After`. State is in-process memory: a restart clears it, and multi-replica deployments need shared limiting at the gateway.

## HTTPS and reverse proxies

Use `http://<server-ip>:5888` on your LAN. Use HTTPS for public access to protect login credentials and access tokens.

For Caddy running on the same host as reader:

```caddyfile
reader.example.com {
    reverse_proxy 127.0.0.1:5888
}
```

Set the public URL to `https://reader.example.com` in Me → Service configuration → Login and service access (登录与服务访问). If Caddy also runs in a container, use reader's service address on the container network instead.

For separately hosted frontends, set allowed browser origins in Login and service access to the Web client's actual origin. Source search uses Streamable HTTP: proxies must forward `text/event-stream` incrementally rather than buffer the entire response. A VPN or tunnel can provide access when you have no public IP.

## HTTP text-to-speech

Use Android system speech or browser `speechSynthesis` when available. To enable an HTTP speech service, configure a compatible upstream in the administrator UI:

Configure the synthesis URL, token, voices URL, timeout and cache limit in Me → Service configuration → HTTP speech (HTTP 朗读). Test the connection and preview audio before saving.

reader proxies speech requests and does not include a synthesis model. The upstream must implement the expected request protocol; a service's name alone does not establish compatibility. See the [TTS API (中文)](api.md). The address must be reachable from the reader container; `localhost` inside a container refers to that container.

## Troubleshooting

### Data directory is not writable at startup

Check `docker compose logs --tail=100 reader`. For `EACCES` on `/data/token.secret`, the database, or caches:

1. Confirm `/data` is writable and has free space.
2. If you set `user:`, `--user`, or replace the entrypoint, ensure that user can write the data directory.
3. Run `docker compose run --rm --no-deps --entrypoint id reader reader` to inspect the image's `reader` UID/GID, then correct host directory ownership or ACLs. If you use a custom runtime user, use that user's identity instead.
4. NFS, SMB, and NTFS may need their own permission configuration rather than `chown` alone.

Setting `READER_TOKEN_SECRET` only avoids writing the secret file. It does not remove the need for writable database and cache storage.

### File management returns `READ_ONLY_MOUNT`

Check whether the mount uses `:ro`. After switching to `:rw` and recreating the container, verify the server process can write the target directory. Administrators upload from the file-management page and members upload book files from the library page; renaming, moving, deleting and creating directories are administrator-only.

### The UI opens but books are missing

Check that the mounted files are readable and supported, then wait for the next automatic check (every 60 seconds by default, see Scan settings); administrators can also call `POST /api/v1/library/scan` to scan immediately. The scanner skips directories such as `.git`, `@eaDir`, and `#recycle` and does not follow symlinks. Use the library file page to inspect the actual directory.

## Media libraries

Mount local movie, series, music, and audiobook directories separately (read-only is recommended), then enter their container paths under Me → Media libraries (我的 → 媒体库). For a native server, use absolute local paths. Do not use DATA_DIR as a media root. Users see authorized libraries; administrators manage scans, matching, and metadata.

The official image includes ffprobe and ffmpeg. For native runs, put them on PATH or set MEDIA_FFPROBE_PATH / MEDIA_FFMPEG_PATH to executable paths. They probe metadata and extract embedded resources; they do not enable transcoding.

Configure TMDB credentials and MusicBrainz contact information under Me → Service configuration. Changes apply without restarting. Local tags and NFO work without online credentials.

Configure OpenList in the library creation form; no local mount is needed. Reader must reach OpenList and its download upstreams. Embedded metadata of remote music and audiobooks is read only with `MEDIA_REMOTE_AUDIO_METADATA=true`, and some drivers require OpenList Web proxy. See [OpenList setup](media-openlist.en.md).

Media uses media.db; reading and accounts use reader.db. Back up the complete DATA_DIR and restore both together. See [backup and restore (中文)](backup.zh-CN.md).

### Media unavailable or playback fails

A healthy reading endpoint does not imply media readiness. Retry MEDIA_STARTING after initialization; inspect server logs and data storage for MEDIA_UNAVAILABLE. For scan failures, inspect task errors and fix paths, permissions, or OpenList connectivity before rescanning.

If metadata appears but playback fails, check browser codec/container support, upstream connectivity, and Range responses. Transcoding is not provided. Drivers requiring special download headers may need OpenList Web proxy. Do not delete media.db as a recovery step.
