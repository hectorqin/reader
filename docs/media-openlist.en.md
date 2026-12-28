# OpenList media libraries

[Documentation](README.md) · [简体中文](media-openlist.md) · **English**

New library in Media supports server folders and OpenList. OpenList is connected through a read-only backend adapter and reuses the existing scanned catalog, work details, permissions, favorites and playback progress; the reading module is not changed.

## Configuration

- **OpenList server URL**: an OpenList HTTP/HTTPS address the Reader server can reach, such as `http://nas:5244`. If OpenList is deployed under a sub-path, include the prefix, such as `https://nas.example/openlist`; do not enter `/api/fs/list` or a download URL.
- **Remote folder**: the absolute path as seen by the OpenList API, such as `/Movies` or `/Music`, separated by `/`. If the OpenList user has a base path configured, enter the path from that user's point of view.
- **Access token** (API token): enter it exactly as OpenList's Authorization value, without adding Bearer. It can be left empty for folders guests may read; for other folders use credentials that can read the target folder.
- **Folder password**: only needed when the target folder has an access password.
- **Content type and access scope**: still controlled by Reader independently. Having permission in OpenList does not mean every Reader user can access the library.

The folder is checked for readability before creation; a failure never creates an empty library. After a successful creation, import with the usual scan actions. Existing libraries can update the token and folder password: left blank and unchanged means keep, and an explicit clear means use empty credentials. The server URL and root folder cannot be changed on an existing library, so that old works and progress are never bound to a different source by mistake.

Credentials are stored only in the `media_library_openlist` table of the server's media database, and configuration responses only return `hasToken` / `hasPassword`. When you back up the media database, protect that backup too. The receipt for a create request only stores a summary of the remote configuration, never a second copy of the plaintext credentials. Library responses for regular users do not include the server URL, root folder or credentials.

## What is supported

- Folders are read recursively page by page, with the existing file extensions and file-name grouping rules for movies, series, music and audiobooks.
- External NFO, covers, artist information, LRC lyrics and subtitles are read. Sidecar matching keeps the actual letter case of paths returned by the listing.
- The default is automatic mode: after the playback ticket is authenticated, Reader resolves a temporary download URL and uses a 307 redirect so the browser connects directly. The admin token and folder password are never sent to the browser; the temporary download URL is visible to it. The resolved URL is reused for at most 30 seconds within the same session, and every redirect is still authenticated. You can choose automatic, direct or proxy under Me → Services → Media playback (媒体播放); see [business settings](business-settings.en.md#openlist-playback).
- Embedded tags, covers, lyrics, duration and chapters of music and audiobooks can be read during the scan, with a few ranged requests per new or changed file. This is off by default, because it makes scans slower and uses requests on the cloud drive; set `MEDIA_REMOTE_AUDIO_METADATA=true` on the server to enable it.
- If a folder read or sidecar network read fails, the scan fails and keeps the previous works, availability and metadata, rather than treating a network outage as every resource having disappeared.
- One scan reuses its folder snapshot, caching at most 64 folders with 20,000 entries in total, and merges identical folder requests already in flight; failures are not cached, and the next scan creates a new adapter and reads again.
- Editing credentials verifies the new connection first; on failure the old credentials are kept. Only administrators can add, edit and scan.

## Current limitations

- No transcoding. The browser must still support the media container and codec.
- Remote files are not handed to the local ffprobe. Embedded metadata of videos, including subtitles, is not read; that of music and audiobooks only with `MEDIA_REMOTE_AUDIO_METADATA=true`. External NFO/images/lyrics/subtitles always work, and the player learns an unknown duration once playback loads.
- Enabling embedded metadata later updates titles, covers, duration and chapters on the next scan, but does not move tracks that are already in the library to another album or artist.
- An audio file that cannot be downloaded is imported by its file name, or keeps its known metadata, and is read again by the next scan. When 8 files in a row cannot be downloaded, or the credentials are refused, the scan fails and keeps the old snapshot. When 3 files in a row of one mount do not support Range, the rest of that scan does not read embedded metadata from that mount; other mounts are not affected.
- `.m3u8` playlists, TVBox, JAR and cloud-drive sign-in flows are not handled by this adapter. OpenList handles access to and credentials for its mounted services.
- If an OpenList driver needs special download request headers, enable **Web proxy** for that mount in OpenList. Reader never forwards the OpenList API token to the download source. The proxy or direct-link upstream must support Range correctly; ignoring Range or answering it wrongly fails explicitly rather than returning the wrong segment.
- Creation checks and each API request take at most 15 seconds; download connections and streams wait at most 15 seconds without data in a row, while playback that keeps transferring data has no overall time limit. The remote service must be reachable from the Reader server; HTTPS is recommended in production.
- 200 entries are read per page, with at most 100,000 entries per folder, 10,000 folders per scan and a depth of 64 levels. Exceeding these limits reports the scan as failed and keeps the old snapshot. Scans use OpenList's cached listings (`refresh:false`); when an external mount changes, refresh it in OpenList first, then scan in Reader.
- Only OpenList services explicitly configured by a user are connected; download URLs and redirects come from that service, which should be an instance the administrator trusts.

## API

`POST /api/v1/media/libraries` remains compatible with the existing local-library parameters. OpenList example:

```json
{
  "name": "Family movies",
  "kind": "video",
  "storage": "openlist",
  "root": "/Movies",
  "access": "restricted",
  "openlist": {
    "baseUrl": "http://nas:5244",
    "token": "YOUR_OPENLIST_TOKEN",
    "password": ""
  }
}
```

`PATCH /api/v1/media/libraries/:id` accepts `name` and/or `openlist:{token?,password?}`; omitted fields are kept, and an empty string means clear. `GET /api/v1/media/libraries/:id/configuration` is readable by administrators only, contains `storage`, `root` and `openlist:{baseUrl,hasToken,hasPassword}`, and uses `private, no-store`.

Connection errors return the sanitized `MEDIA_OPENLIST_AUTH` or `MEDIA_OPENLIST_UNAVAILABLE`; a bad Range is `MEDIA_OPENLIST_RANGE`, and a folder change during a scan is `MEDIA_OPENLIST_CHANGED`. Scan jobs summarize these as `openlist-auth-failed` / `openlist-unavailable`, without upstream paths, download signatures or error bodies.

## Official contract sources and verification

Based on the OpenList v4 source code, checked at revision `54ae9d7451707d76b4c92f0e946a407fb6bb4481`:

- [fsread.go](https://github.com/OpenListTeam/OpenList/blob/54ae9d7451707d76b4c92f0e946a407fb6bb4481/server/handles/fsread.go): `path/password/page/per_page/refresh` for `POST /api/fs/list`, which returns `content/total`; `POST /api/fs/get` returns file information and `raw_url`.
- [router.go](https://github.com/OpenListTeam/OpenList/blob/54ae9d7451707d76b4c92f0e946a407fb6bb4481/server/router.go): authentication and fs endpoints.
- [down.go](https://github.com/OpenListTeam/OpenList/blob/54ae9d7451707d76b4c92f0e946a407fb6bb4481/server/handles/down.go): download redirects and Web proxy behavior.

Automated tests use a temporary HTTP service implementing the same contract, covering pagination/subfolders, rejection of out-of-bounds paths, incomplete scans, case-sensitive sidecars, credential updates and permission revocation, NFO/covers/lyrics, Range, credential isolation across redirects, and read timeouts. The tests are not the same as real-world testing of every OpenList cloud-drive driver.
