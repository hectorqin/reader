# Business settings

[Documentation](README.md) · [Configuration](configuration.en.md) · [简体中文](business-settings.zh-CN.md)

Administrators edit the instance's business settings under Me → Administration → Services, switching between categories with Category. Regular users cannot read or change service credentials.

Category and field names on this page come from the server and are currently shown in Chinese even when the interface language is English; this guide gives an English description followed by the on-screen Chinese label in parentheses.

Each user's media permission, including the administrator's own, is set under Me → Users, and can be managed while media is off site-wide. Media can only be used when both the global switch and the personal switch are on. For the lifecycle, shared databases and direct playback links, see [media feature controls and reading-only mode](media-features.en.md).

| Category | What you can change |
| --- | --- |
| Feature modules (功能模块) | Enable media site-wide and enable media for new users by default, both on by default; turning media off site-wide switches to reading-only mode and keeps media data |
| AI features (AI 功能) | Enable AI, AI scan, AI summary and the AI selection assistant (translates, explains or answers questions about selected text while reading, with a configurable translation and answer language); OpenAI-compatible endpoint URL, API Key and model (the model list can be fetched once the URL and key are filled in), scan and summary prompts, scan batch size, and maximum summary input characters |
| Media playback (媒体播放) | OpenList automatic (direct first), browser direct, or server proxy; automatic by default |
| TMDB | Enable, read access token, API Key and metadata language; the token takes precedence over the API Key |
| MusicBrainz | Enable, plus application identifier and contact address, such as `Reader/0.1 (mailto:admin@example.com)` |
| HTTP speech (HTTP 朗读) | Enable, synthesis endpoint, Bearer token, voice list endpoint, timeout and cache limit; supports testing the connection, fetching voices, previewing and clearing the cache |
| Scan settings (扫描设置) | Automatic check interval for the reading library (seconds, default 60, 0 disables it), number of media libraries scanned at once, and concurrency for remote file processing; for media libraries, auto-scan new files (checked hourly), scrape covers and descriptions after scans, read embedded subtitles and lyrics, and scan hidden folders |
| Advanced scraping (刮削高级设置) | Request timeout and retry count; MusicBrainz's provider rate limit is always enforced |
| Login and service access (登录与服务访问) | Public URL, allowed browser origins, and access token and sign-in renewal lifetimes |
| WebDAV backup (WebDAV 备份) | HTTPS folder, username, password, upload limit, connection test, and upload of verified offline backups |
| Library (书库) | Allow members to upload books (允许成员上传书籍, on by default). When on, members can only add book files in supported formats from the library page; archives are not unpacked and existing files are not overwritten. When off, members do not see the upload button. Renaming, moving, deleting and creating folders are always administrator-only. Automatically add new books to every account's shelf (新书自动加入所有账号的书架, off by default): when off, newly scanned or uploaded books only go into the library and readers add them to their shelves themselves; when on, new books are added to every account's shelf, and new accounts also get every book in the library |

The registration policy is managed in the same panel under Registration & invites; OpenList, media library folders and permissions are managed under Me → Media libraries. The four media scan switches also appear on the Media libraries page, and both places change the same configuration. Personal voice, speech rate and reading styles are not part of the instance configuration.

## Saving and when changes apply

- Settings are stored in `reader.db` and are backed up and restored with the complete DATA_DIR. Backups contain credentials, so restrict access to them.
- Credentials are never echoed back. Left untouched they are kept, filling them in replaces them, and clicking clear then saving deletes them; turning a feature off can keep its credentials.
- After saving, new requests use the new settings; read-aloud requests, scan file processing and batch scraping that have already started keep the old settings. Changes to the number of libraries scanned at once apply when the queue is scheduled.
- Automatic reading scans are merged into one timer; saving restarts the countdown without triggering two identical scans. The library is still checked once at startup.
- Changes to sign-in lifetimes only affect tokens issued afterwards, not tokens already issued. The public URL for OPDS updates immediately.
- Connection tests and previews use the current form; success does not mean it has been saved. Reloading discards unsaved edits.
- Each category uses a version number to avoid overwriting another administrator's changes; on a conflict, reload and edit again.

## Migrating old configuration

When each category is initialized for the first time on upgrade, the existing `AI_BASE_URL`/`AI_API_KEY`/`AI_MODEL`, `MEDIA_TMDB_*`, `MEDIA_MUSICBRAINZ_USER_AGENT`, `TTS_*`, `PUBLIC_URL`, `CORS_ORIGINS`, sign-in lifetime and `WEBDAV_*` environment variables are imported. For the old `SCAN_INTERVAL` and `WATCH_INTERVAL`, the smaller of the enabled values is used; if both are disabled, automatic checks are disabled. An existing registration policy takes precedence over `ALLOW_REGISTRATION`.

Once initialized, environment variables no longer override saved settings, and clearing a credential does not make the old variable take effect again. Deployments can remove these business environment variables. The listening port, DATA_DIR, BOOKS_DIR, WEB_DIR, signing key, log level and external program paths remain deployment parameters.

## OpenList playback

Automatic mode first verifies the Reader playback ticket, then hands the browser the OpenList download URL through a 307 temporary redirect. The admin token and folder password are never sent to the browser; the temporary download URL does appear in the browser's network requests, its expiry is controlled upstream, and an issued URL cannot be revoked immediately by Reader. Within one playback session, the resolved URL is reused for at most 30 seconds, and every redirect still checks access permission. If OpenList itself has Web proxy enabled, the traffic may still go through OpenList.

When the browser reports that a regular direct connection failed, automatic mode first tries one anonymous CORS direct connection to work around ORB blocking; if the upstream does not allow CORS or it still fails, it tries the Reader proxy once. It also tries the proxy when no media metadata has been read after 20 seconds of direct connection. A user pause, a page that is only restored without autoplay, or the browser refusing autoplay does not trigger the fallback; once the user resumes playback manually, recovery is enabled again. The error prompt offers Retry through the server, which switches the current session without changing the global setting. When an HTTPS instance accesses an HTTP download source, automatic mode uses the proxy directly. Fixed direct mode never falls back automatically; choose server proxy for resources that only the server can reach or that need a proxy. There is no transcoding, so if the browser does not support the container or codec, the proxy cannot fix it either.

The player opens immediately and shows the connecting/buffering state. The server log entries `media playback source ready/failed` record the session, transport, preparation time and error code, never signed URLs or credentials; `Server-Timing` in the network panel shows resolve/upstream preparation time.

## WebDAV backup

This configures the backup destination; it does not provide online database snapshots. First stop the server and make a complete, verified backup as described in the [offline backup guide](backup.en.md), then start the server and upload from the WebDAV page by entering a backup directory the server can reach and a `.zip` file name. Inside a container, only mounted directories are reachable.

The upload first verifies the local manifest, uploads to a temporary file and checks the remote content, then publishes the final file; it never overwrites a backup with the same name. The connection test uses `PROPFIND` to check folder access and does not guarantee upload quota or write permission.

The command line still works: `node dist/maintenance/webdav-cli.js <backup-directory> <name.zip>` reads the WebDAV settings already saved for the instance that DATA_DIR belongs to, and no longer reads destination credentials from environment variables.
