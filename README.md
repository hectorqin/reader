# reader

**One home for your books, movies, series, music, and audiobooks.**

A self-hosted reading and media library for browsers and Android, with EPUB and Kindle (MOBI/AZW3) typography, comic reading, media playback, and per-user progress sync.

**English** · [简体中文](README.zh-CN.md)

[Get started](docs/getting-started.en.md) · [Reading guide](docs/user-guide.en.md) · [Media guide](docs/media-user-guide.en.md) · [Configuration](docs/configuration.en.md) · [Documentation](docs/README.md)

## Why reader

- **Your own libraries**: mount existing directories, connect OPDS book catalogs, or add OpenList media directories. Books and media are organized separately; indexes, covers, and user state live in the data directory.
- **Built for reading**: preserve publisher styles in EPUB and DRM-free Kindle books (MOBI/AZW3), detect TXT encodings and chapters, and enjoy comics, paged or scrolling reading, themes, fonts, and text-to-speech.
- **Native MCP Server & Spoiler-Free AI Companion**: connect Claude Code, Claude Desktop, Cursor, or OpenClaw directly to your private library and notes via Streamable HTTP (`/mcp`) with revocable read/write tokens and lazy FTS5 cross-book search; inside the reader, get 30-second recaps, an interactive character relationship graph, a Kindle X-Ray-style book glossary (characters, items, places, organizations, terms) with clickable inline underlines, and incremental or one-click backfill — all physically bounded by your current reading progress (`section_seq <= current`).
- **Media browsing**: browse movies and series, artists and albums, or audiobooks and narrators. Filter by library, search, save favorites, and manage playback history and queues.
- **Metadata and organization**: read local tags, NFO, artwork, lyrics, and subtitles. Configure TMDB and MusicBrainz for online matching, review candidates, or edit metadata and editions manually.
- **Continue across devices**: accounts have independent shelves, notes, reading and playback progress. Web video uses Artplayer; audio includes lyrics, speed controls, and a sleep timer. Android supports native background playback.
- **English and Simplified Chinese**: the interface follows your system language or can be switched by hand between 简体中文 and English, on the sign-in page or under Me → Preferences → Appearance. AI recaps, chapter summaries and Ask AI answer in the interface language, MCP tools describe themselves in English, and the Android shell (notifications, playback controls, shortcuts) follows the system language.
- **Simple hosting**: one Docker container serves the backend and Web UI. Media scanning only reads source files, with separate databases and service threads for reading and media.

## Supported content

| Type | Support |
| --- | --- |
| EPUB / TXT | Publisher typography, contents, footnotes; TXT encoding detection and inferred chapters |
| MOBI / AZW3 | DRM-free Kindle books, with the same styles, images, and contents as EPUB |
| CBZ / ZIP / image directories | Natural page ordering, comic paging, and volumes |
| PDF | Original pages (PDF.js, bookmarks, page search) or 增强解析: text reflowed into chapters by bookmarks, read like EPUB |
| OPDS | Browse, search, and acquire books; publish a read-only catalog to external readers |
| Movies / series | Artwork, metadata, seasons, episodes, editions, subtitles, and progress |
| Music | Artists, albums, tracks, lyrics, queues, and continuous playback |
| Audiobooks | Narrators, descriptions, chapters, playback speed, and sleep timers |
| OpenList | Scan remote media and sidecar metadata, then play through Reader's authorized streaming API |

## Get started

Prepare Docker, Docker Compose, a book directory, and a separate data directory. Open `http://<your-host>:5888` after starting the service. The first registered account becomes the administrator. Release images are published on Docker Hub as `hectorqin/reader-pro` (amd64 / arm64). Follow the [getting started guide](docs/getting-started.en.md).

Reader opens on Home, where you can resume reading and playback. The bottom navigation (a sidebar on wide screens) has four tabs: Home, Shelf, Media, and Me. On phones, swipe sideways to move between shelf states and media categories; the wide-screen sidebar has a search box covering both books and media. Me gathers every setting: language and appearance (one theme shared by reading and media, with a separate reading paper colour), shelf display, media browsing, playback, and account.

As an administrator, open Me → Media libraries, or More actions → Manage libraries on the video page, to add a server directory or OpenList library. Mount local media into Docker first and enter its container path. Library creation starts a scan. Services and Scan & scrape are also under Me → Administration. See the [media guide](docs/media-user-guide.en.md) and [OpenList setup](docs/media-openlist.en.md).

## Documentation

| I want to… | Start here |
| --- | --- |
| Deploy reader and add books or media | [Getting started](docs/getting-started.en.md) |
| Use shelves, reading, OPDS, and text-to-speech | [Reading guide](docs/user-guide.en.md) |
| Manage media, match metadata, and play content | [Media guide](docs/media-user-guide.en.md) |
| Turn media off site-wide or per user for a reading-only setup | [Feature switches](docs/media-features.en.md) |
| Connect OpenList / NAS / cloud storage mounts | [OpenList setup](docs/media-openlist.en.md) |
| Install as an app, start offline, and update | [PWA guide](docs/pwa.en.md) |
| Configure HTTPS, metadata tools, or TTS | [Configuration](docs/configuration.en.md), [business settings](docs/business-settings.en.md) |
| Publish an OPDS catalog or upload backups to WebDAV | [OPDS and WebDAV](docs/opds-webdav.en.md) |
| Back up accounts, reading, and media state | [Backup and restore](docs/backup.en.md) |
| Develop, test, or build Android | [Development](docs/development.en.md), [media validation (中文)](docs/media-validation.md) |

## Current limits

- No audio/video transcoding. Playback depends on the browser or device's container and codec support.
- OpenList supports sidecar NFO, artwork, lyrics, and subtitles; embedded tags, artwork, lyrics, and chapters of remote music and audiobooks are read with `MEDIA_REMOTE_AUDIO_METADATA=true`. Some drivers require OpenList Web proxy and correct Range support.
- No TVBox/JAR, media offline downloads, or direct cloud account login. OpenList manages cloud storage mounts.
- PDF viewing is basic; `.rar/.cbr` and general book conversion are unsupported. Offline reading depends on content cached on the current device.
- Web and Android clients are available. There are no standalone iOS or desktop clients; use a browser on desktop.

## Contributing

Bug reports, documentation improvements, and code contributions are welcome. Include reproduction steps, your environment, and redacted logs. See the [development guide](docs/development.en.md).

## License

[GNU Affero General Public License v3.0](LICENSE).
