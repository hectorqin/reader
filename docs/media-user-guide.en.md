# Media guide

[Documentation](README.md) · [User guide](user-guide.en.md) · [简体中文](media-user-guide.zh-CN.md)

Media covers movies, TV series, music and audiobooks. Opening the site lands on Home (`#/`), which gathers continue reading, continue watching/listening and your shelf. In the app navigation (the bottom tab bar on a phone, the left sidebar on wide screens), Media opens the Video channel (`#/media/video`) and Shelf returns to reading. On a phone, the segmented control at the top of a channel page switches between Video, Music and Audiobooks, and you can swipe left or right to switch categories; on wide screens, switch channels under Media in the sidebar. See the [navigation conventions (Chinese)](media-navigation.md) for details.

## Creating and managing media libraries

Administrators can turn media off site-wide under Me → Services → Feature modules (功能模块) to switch to reading-only mode, or enable and disable media for individual accounts under Users. Data is kept and comes back when media is turned on again; book read-aloud is not affected. See [media feature controls](media-features.en.md).

Administrators open Me → Media libraries (or More actions → Manage libraries on the video page), tap New library, and choose the content type, storage and access scope. Regular users only see libraries they are authorized for.

- **Server folder**: enter a path the Reader server can read. For Docker deployments, enter the path inside the container: for example, after mounting a host folder read-only at /media/music, enter /media/music.
- **OpenList**: enter the OpenList server URL, the absolute Remote folder, and an optional Access token and Folder password. The connection is verified before creation. Editing an existing library can update or clear the credentials, but not the server URL or root folder. See [OpenList setup](media-openlist.en.md).

A scan is submitted automatically after creation. If creation succeeded but the scan failed, open that library's jobs and retry the scan; there is no need to create the library again. If the response to a create request is lost, retrying from the same form with the configuration unchanged resumes the same creation; after refreshing or changing the configuration, first check whether the target library already exists.

Scans only read source files; they never move, rename or write tags back. If a folder or remote read fails, the published catalog and metadata are kept. Missing files can be inspected in the details; rescan after restoring them. Different playback versions must be chosen explicitly; they are not inferred to be the same version from file names.

The Media libraries page has Scan & scrape and New library at the top, and the list shows every library (regardless of which channel you came from). Each library card shows its missing-file count and its latest scan: the completion time, the progress of a running scan (percentage processed) with Cancel, or the failure reason with Retry and View details; a library that has never been scanned shows Start scan. The card's ⋯ menu offers Edit library, Access permissions and Scan history. Scanning & metadata holds four switches shared by all libraries, which also appear under Scan settings (扫描设置) in Me → Services:

- Auto-scan new files (自动扫描新文件, on by default): checks every library once an hour; unchanged files reuse their previous technical information.
- Scrape covers and descriptions (刮削封面与简介, off by default): after a scan finishes, runs one batch scrape with the configured TMDB or MusicBrainz for works that have no online metadata yet and have never been scraped; unmatched works are not retried on every scan.
- Read embedded subtitles and lyrics (读取内嵌字幕与歌词, on by default): when off, embedded subtitle streams in videos and lyrics in audio tags are no longer offered.
- Scan hidden folders (扫描隐藏文件夹, off by default): folders and files whose names start with “.” (such as macOS `._Movie.mp4`) are not scanned; such files picked up earlier are marked missing after the next scan, and turning the switch on and rescanning brings them back.

Edit library changes the name, the folder (the remote folder for OpenList libraries) and the OpenList credentials. A server folder must be an existing folder the server can read; it cannot be inside the data directory (DATA_DIR) or contain it, and it cannot contain or be contained by another library's folder. Changing the folder cancels that library's running scan and rescans immediately: files with the same path relative to the library in the new folder keep their existing works, manual organization and playback progress; files that only exist in the old folder are marked missing and can be removed with Clean up missing resources described below.

Delete library at the bottom of the same page, once confirmed, removes the library's works, organization results, scan history and access permissions, as well as every user's playback progress, queue and favorites in that library; running scans and scraping are cancelled first. Files on disk and on OpenList are not deleted, and you can later create a library from the same folder again (works and progress are regenerated by scanning; they are not restored).

## Series and multi-season naming

Video libraries identify episodes by combining folder rules, NFO, season folders and file names. S01E01, 1x02 and “第一季第二集” (season 1, episode 2) are supported; inside Season 01, S01, “第一季” (season 1) and Specials (season 0) folders, EP01, E01, “第01集” (episode 01) and 01.mp4 are also supported. Files without reliable season/episode information, or multi-episode files, stay as separate files and are marked for confirmation in the re-recognition preview; they are not split automatically.

Recommended folder structure:

```text
Series/
  The Road to the Far Hills/
    Season 01/
      The Road to the Far Hills S01E01.mkv
      The Road to the Far Hills S01E02.mkv
    Season 02/
      The Road to the Far Hills S02E01.mkv
```

Within a library, episodes are grouped by “series folder + series title”; when the parent folder is a season folder such as Season 01, S01 or “第一季”, the folder above it is used as the series folder. Seasons and episodes are sorted numerically, and different files for the same season and episode become different versions. Series with the same title in different folders are not merged automatically.

Under a season folder, the series folder's name is preferred so that Season 01 is not taken as the title. Resolution, codec, audio format, known fansub group and hash tags in file names are moved out of the display title, and the year is kept as metadata. Numbers that may belong to the title, such as 1917, 2001: A Space Odyssey or sequel numbers, are kept by default, and original file names are never changed.

NFO files in the same folder are looked up in the order “matching .nfo → movie.nfo → tvshow.nfo → album.nfo → audiobook.nfo”; the first valid record wins, and NFO fields take precedence over tags and file names. An episode NFO can state its place explicitly with showtitle, season and episode; video recognition also reads seasonnumber/season from season.nfo in the same folder, and looks upward for the series title and year in tvshow.nfo (up to 64 levels, never above the library root).

## Per-folder recognition rules and re-recognition

In the Video channel toolbar, administrators tap Open folders, go to the target folder and choose Recognition rules & preview from the ⋯ menu at the top right (video libraries only). Local and OpenList libraries use the same rules:

- **Inherit from parent**: deletes the current folder's own rule and uses the nearest parent rule.
- **Auto-detect**: explicitly restores automatic detection, and can also override a parent “ignore” rule.
- **Movies folder**: always treats the content as movies.
- **TV series folder**: sets the series title and an optional default season/version name; a season number stated in the file takes precedence over the default.
- **Specific season folder**: the current folder's season/version name is required. It can be a season number or a named group such as “Special Edition”, “4K” or “OVA”; the series title can be inherited from the parent series folder.
- **Ignore folder**: skips recognition of new files while keeping existing works; files that still exist are not marked missing just because they are ignored.

Rules apply to subfolders, and the nearest folder's own rule wins. Except for Ignore, you can also set a Filename parsing regex that is applied to every file in the current folder and its subfolders, with named groups such as name, year, season, episode, order and edition. An optional year overrides the automatic year; “Strip leading numbering from filenames” suits names like `001. Title`, is off by default, and when you turn it on, check the years and titles carefully. Folder rules cannot force a TMDB ID binding; online matching is still confirmed through each work's metadata match entry.

Saving a rule only affects later scans. Existing works are adjusted with Save & preview re-recognition: at most 500 available resources per run; beyond that, work through subfolders in batches. Low-confidence results and multiple files merged into one episode are unchecked by default. Manual organization, manual metadata, confirmed online metadata, and shared or multi-version works are kept, and nothing is changed automatically when the target series has been maintained manually.

Applying the confirmed preview never changes source files, and keeps resources, versions, playback part IDs, playback progress and queues. When versions of the same episode are merged, favorites are merged and kept. A normal rescan does not change which work existing items belong to. A preview is valid for 15 minutes; if the rule or the catalog database changes, preview again. Applying uses the NFO snapshot read during the preview; if you edited an NFO in the meantime, generate a new preview. Rules cannot be saved or results applied while a scan or batch scrape is running.

Scan recognition uses explainable rules and folder/NFO evidence and never calls a model. For complex naming, first correct it with folder rules, then confirm metadata manually from online candidates. The AI scan in Scan & scrape must first be enabled by an administrator under AI features (AI 功能) in Services; it runs in batches as a trackable job and records the classifications returned by the model for review. It does not change how existing works are recognized.

## Cleaning up missing resources by folder

Administrators open the channel's Folders, choose a library, go to the target folder, and choose Clean up missing resources from the ⋯ menu at the top right. The scope is the current folder and all subfolders; doing it at the library's root covers the whole library.

The library scan must complete successfully before you preview the cleanup count. Only file records the scan has marked missing are cleaned up; resources that are temporarily unplayable because of an unsupported codec, a failed probe, or authentication or network errors are not touched. You cannot clean up during a scan or batch scrape; if the latest scan failed or was cancelled, rescan successfully first.

The confirmation lists the resources, playback parts, empty versions and empty works/categories, and the number of affected favorites, playback progress entries and queue entries across all users. Once confirmed, these database records and the related playback sessions are removed atomically; versions, works and parent categories that still have resources are kept, and the original local and OpenList files are not deleted. If the folder or related scope changes after the preview, preview again.

Cleanup cannot be undone. Once files are restored they can be rescanned into the library, but removed progress and manual metadata do not come back. If a folder is temporarily unmounted or a cloud-drive mount is misbehaving, restore it and rescan first instead of cleaning up. If the current folder becomes empty after cleanup, you are taken to the nearest parent folder that still has records.

## Metadata, scraping and organization

Local libraries first read file tags, NFO files and cover images in the same folder; ffprobe is used to probe codecs, duration and chapters, and ffmpeg to extract some embedded resources. Neither of them means transcoding. OpenList supports external NFO, covers, lyrics and subtitles. Embedded tags, covers, lyrics and chapters of remote music and audiobooks are read when the server sets `MEDIA_REMOTE_AUDIO_METADATA=true`.

Administrators open Me → Services and set the token, API key or application identifier in the TMDB and MusicBrainz categories; they take effect once saved. Administrators match metadata from a work's menu (Online match), review the candidates and confirm; they can also start batch jobs from the Scraping tab of Me → Scan & scrape and retry unfinished items. Network, credential or cover-download failures at the source are reported separately.

The Resource info menu in the details shows files and technical information and lets you manage editions. Manual metadata, work assignment, and splitting or merging versions are kept across rescans and never modify the original files. Moving a version does not carry favorites over, nor does it copy the original work's manual metadata; after changing series, season or episode relationships, reconfirm the affected online matches.

## Browsing, searching and favorites

Library filters sit on the left of the list, and sorting and other actions on the right. The narrators directory also supports filtering by library. Global search supports channels and content types; permissions and pagination are enforced on the server.

Favorites all live at #/media/favorites, without channel tabs. The filter on the right chooses the content type; filters and pagination are written to the address and survive a refresh. Artists, albums, series and audiobooks each open their own detail routes, and Back returns to the page you actually came from.

## Playback and resuming

Video uses Artplayer's built-in controls, and the player page toolbar also offers Episodes, Subtitles & audio (subtitles, audio tracks, versions), Fullscreen (tries to lock landscape on a phone) and more options. The audio page provides the cover, progress, queue, lyrics, Speed, Sleep timer and Play mode (In order, Shuffle, Repeat one; the button is greyed out when the player does not support it). Closing the mini player stops the current playback. Chapters and tracks follow the real order of the current version, and an unavailable resource never silently switches to another version.

The player address contains the work ID and playback part ID, and a refresh reloads the session and authorization. The server saves playback progress; when permission is revoked, a resource becomes unavailable or sessions conflict, follow the page's prompts. Browser autoplay restrictions may require you to tap play again.

For native Android background playback and conditional resume, see [background playback (Chinese)](media-background-auth.md). Resuming stays paused and never overwrites another device's progress with an old snapshot.

## Deployment, backup and limitations

Media data lives in DATA_DIR/media.db, while reading and accounts use reader.db. Back up the whole data directory with the server stopped, and restore the databases and signing key as a pair; see [backup and restore](backup.en.md). Media starts asynchronously, so a successful reading health check does not mean media is ready: MEDIA_STARTING means it is still preparing, and MEDIA_UNAVAILABLE means you should check the logs.

TVBox/JAR, transcoding, offline media downloads and cloud-drive account sign-in are not included. OpenList handles access to its mounted drivers, and the Reader server must be able to reach OpenList and the download sources; some drivers need OpenList's Web proxy enabled. Which codecs actually play depends on the browser or device.

More: [navigation conventions (Chinese)](media-navigation.md), [architecture (Chinese)](media-implementation.md), [acceptance media pack (Chinese)](media-acceptance-pack.md), [validation (Chinese)](media-validation.md).
