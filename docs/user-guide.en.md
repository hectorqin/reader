# User guide

[Project home](../README.md) · [Documentation](README.md) · [Getting started](getting-started.en.md) · [简体中文](user-guide.zh-CN.md)

This page covers everyday use after installation. For deployment parameters see [configuration](configuration.en.md); for protocol details see the [API (Chinese)](api.md).

## Shelf and library

- The **Shelf** is the current account's reading list. You can filter, sort, change the density and see reading progress. At the top, filter by All books / Reading / Want to read / Finished (swipe left or right on a phone to switch); Groups filters by series or tag. Each book's “⋯” menu can mark it as want to read, reading or finished, clear the status, or remove it from the shelf. Without a manual status, a book counts as reading or finished based on its progress.
- The **Library** browses local books by mounted directory, and you can add books from it to your shelf.
- **Files** is for administrators to inspect disk directories. When the mount is writable and directory permissions allow it, you can upload, rename, move, delete and create folders.
- **Upload books**: regular members do not have Files. When an administrator turns on “Allow members to upload books” (允许成员上传书籍) under Me → Services → Library (书库) (on by default), members can tap Upload books at the top of the library browse page to upload books into the current folder. Members can only add book files: unsupported formats are skipped, `.zip/.cbz` files are saved as comic archives without unpacking, name clashes keep both files, and existing files cannot be overwritten.

Removing a book from the shelf only changes that account's shelf record; it does not delete the book file. Deleting in Files changes the disk, so follow the confirmation prompts. Renaming or moving a book updates the path under its existing identity and keeps reading records.

When an administrator uploads `.zip/.cbz`, it is unpacked as a collection, keeping the necessary folder levels. If you just want a CBZ scanned as a book, you can also put the file directly into the library directory on the host. Uploads with name clashes can keep both, skip, overwrite or reject the whole batch; see the [upload API (Chinese)](api.md) for the exact error semantics.

## Supported formats

| Format | Everyday use |
| --- | --- |
| EPUB | Keeps the publisher's layout, embedded fonts, table of contents, footnotes, vertical text, ruby annotations and more |
| MOBI / AZW3 / AZW | Kindle e-books (DRM-free): keeps styles, images, table of contents and in-book links, with the same reading experience as EPUB; chapter ranges can be downloaded for offline use |
| TXT | Detects UTF-8, GB18030, Big5 and UTF-16 automatically; supports switching the encoding manually and inferring chapters |
| CBZ / ZIP | Shows pages in natural order, with comic pagination |
| Image folders | Qualifying image folders become comic books, with volume structure |
| PDF | Two modes: Original pages (PDF.js, keeps the layout, bookmark-based contents, page-by-page search) and Reflowed text (extracts body text by bookmark and reflows it, so you can change the font size, read aloud, annotate and search like EPUB; illustrations, tables and formulas are cropped from the original page, and code is set as code blocks). Administrators set the default; the reader's Settings → PDF view switches a single book. See [PDF (Chinese)](pdf.md) |

Kindle books with DRM and `.kfx` are not supported: a DRM-protected book still appears in the library under its file name, and opening it explains why (see [Kindle formats (Chinese)](kindle-formats.zh-CN.md)). `.rar/.cbr` are not supported, nor are ZIP64, encrypted or multi-volume archives. reader does not provide general conversion between EPUB, TXT and PDF.

## Scanning and metadata

By default the library is checked for changes every 60 seconds, and also scanned once at server startup; administrators can change the interval (0 disables it) under Me → Services → Scan settings (扫描设置). A scan first compares size and modification time, then computes a content hash only when needed. Directories such as `.git`, `@eaDir` and `#recycle` are skipped, and symlinks are not followed.

Image folders are recognized from their images, volume folders and archive structure. A folder that contains other book files must not swallow those books into one comic folder; for folder recognition and paged-resource rules see [architecture (Chinese)](architecture.md) and the [API (Chinese)](api.md).

A book's identity depends on its content, not directly on its file path. Moving or renaming usually keeps the identity, and copies with identical content are merged; changing the file content may change how it is identified.

Manual metadata overrides are stored in the database and take precedence over in-book information and file-name parsing; rescans do not overwrite manual values. Undoing a manual field falls back to the extracted value. Local books currently have no built-in online metadata service; for matching media metadata see the [media guide](media-user-guide.en.md).

## Reading settings

Font size, theme and interface settings are saved per device; reading progress and notes sync with your account.

When you reopen a book, the local and server progress are compared and the more recently updated position wins; when offline or the server is temporarily unreachable, the local record is used. Moving to the background first saves any pending position and then tries to sync, though closing the page is still subject to the browser's lifecycle. If you see “Couldn't save your place”, keep the page open, check the device's free space and try again, so that a refresh does not lose unsaved records.

| Setting | Purpose |
| --- | --- |
| Page flow: Pages / Scroll | Turn page by page or read continuously |
| Font size, Line spacing, Margins, Alignment | Adjust the body text; some settings can keep the book's own values |
| Font | Puts the chosen font in front of the original font stack |
| Paper | Follow the theme, or choose White, Sepia, Pale Green, Gray or Night; you can switch to the theme's dark page when the app is dark |
| Theme | App theme or Monochrome; Light/dark can follow the system, or be light or dark |
| Brightness | Dims with an overlay in the interface; it does not change the device's system brightness |
| Image fit | Show fixed-layout content Whole or fit to Width |
| Reading direction | Comics and other fixed-layout content can switch between left-to-right and right-to-left |
| TXT encoding | Choose manually when auto-detection gets it wrong |

Tap the middle of the text to toggle the toolbars, and the left or right areas to turn pages (you can swap them in Settings → Tap zones); in paged mode on a phone you can also swipe: the page follows your finger and turns when you flick quickly or drag past about 30% of the width and let go. You can also jump between chapters from the Contents. The toolbars, contents and settings panels overlay the text, so showing or hiding them does not reflow the page. On a computer, the arrow keys and PageUp/PageDown work; on Android, the shell can turn pages with the volume keys.

EPUB chapters load on demand; for long books the contents and the transfer window are handled separately, and jumping outside the window fetches the relevant chapter first. Icons are Lucide SVGs; see the [UI guidelines (Chinese)](ui.md) for layout and interaction rules.

## Read aloud

There are three voice sources: Android system `TextToSpeech`, browser `speechSynthesis`, or an HTTP speech service configured by an administrator.

- Start from the current position or a selection; it reads sentence by sentence with highlighting.
- Previous sentence, next sentence, pause, resume and stop are supported.
- You can adjust the rate and choose an available voice; pitch and other options depend on the engine.
- At the end of a chapter it can continue to the next chapter or stop.

If no Chinese voice is available, first check the voice packs installed on the device and the current engine. For server-side speech, see [HTTP text-to-speech](configuration.en.md#http-text-to-speech).

## OPDS catalogs

Open the source center from the Sources entry on the shelf; administrators add OPDS server URLs on its Sources tab (Add source). If authentication is required, set credentials for your current account. Opening a source lets you browse, search and acquire books, which are added to your shelf once downloaded. You can also offer Reader's file books to external readers through the [read-only OPDS server](opds-webdav.en.md).

## Media

Opening the site lands on Home, where you can resume recent reading and playback. The bottom navigation (left sidebar on wide screens) has four tabs: Home, Shelf, Media and Me; on wide screens the sidebar search box searches books and media together. Inside Media, switch between Video, Music and Audiobooks channels; on a phone, swipe left or right to switch categories. Personal preferences all live on one page, Me → Preferences: Appearance (shared by reading and media), Shelf, Media browsing and Playback. Changes take effect immediately.

Administrators can add local folders or OpenList media libraries and configure permissions, scanning and scraping; users browse and play the content they are authorized for. For creating libraries, lyrics, subtitles, queues, playback speed and the sleep timer, see the [media guide](media-user-guide.en.md).

## Multiple users and offline use

The first account is the administrator; further members are normally created by the administrator. Each account has its own shelf, progress, notes and highlights. Reader display settings belong to the current device and do not override other devices' settings through the account.

Reading progress across devices follows the last write. If another device, or a mistapped contents entry, has taken you somewhere else, tap the book title at the top of the reader to open Book info; under Reading history you can see recently visited positions (chapter, progress, device, time) and tap one to go back. Reading history is not available offline.

Offline, you can use content that is already cached, and reading status syncs once you are back online. In the reader, Tools → Offline (Offline copies) can download a chosen chapter range of TXT and Kindle books (MOBI/AZW3), or download whole EPUB, PDF and CBZ files; offline Kindle books fall back to the reader font, and TXT books with custom contents download the whole file. Downloads can be paused, resumed and cancelled; closing the panel pauses them, and downloaded content is kept. The default per-device, per-account quota is 256 MiB, which you can adjust or clear book by book; nothing is evicted automatically, and original books, progress and notes are never deleted. The server cache and this device's cache are independent: only content downloaded on this device is guaranteed to be readable without a network. Image folders cannot yet be downloaded as a whole book.

## Further reading

- [Configuration and troubleshooting](configuration.en.md)
- [API: contents, resources, progress, uploads and sources (Chinese)](api.md)
- [Data boundaries and implementation decisions (Chinese)](architecture.md)

## Reading tools: search, notes and text fixes

- **Search in book**: open Tools → Search, type some text and it searches chapter by chapter, showing up to 200 hits; you can stop it. Tap a result to jump to it and highlight the original text; reopening Tools lets you return to where you were before searching. Supports EPUB, Kindle (MOBI/AZW3) and TXT; scanned PDFs and images get no OCR. Chapters that are not cached need a connection.
- **Highlights and annotations**: select text in the body first, then open Tools → Notes, choose a color and save. Adding annotation text turns it into a note; with no selection you can save a bookmark at the current position. Notes can be edited, deleted and tapped to return to the text, and sync with your account when online. If the original text changes so that a position is no longer unique, the position is not guessed.
- **AI selection assistant**: once an administrator enables it under Me → Services → AI features (AI 功能), select text in the body and tap Ask AI in the toolbar to translate or explain the passage, or ask a question about it. The selected text and its paragraph are sent to the AI service the administrator configured; answers are about that passage only, no conversation is kept, and answers may be wrong.
- **Image viewer**: tap an illustration in the text to view it full screen; swipe left or right for other images in the chapter, double-tap or pinch to zoom, drag when zoomed in, and tap outside the image or ✕ to close. In comics a tap turns the page, so long-press the current page to zoom it full screen the same way.
- **Focus mode** (optional): in scroll mode, turn on Focus mode in Settings; the paragraph you are reading stays sharp and the rest of the text fades. On a computer, `↑` / `↓` move paragraph by paragraph. Off by default and saved per device.
- **Notes page**: Me → Notes collects the highlights, annotations and bookmarks for every book on the current account. Filter by keyword (quote or annotation), type and book; tap a note to open that book at the quoted text. After the jump that spot becomes the new reading position, and the previous one can be found again under Book info → Reading history. The tag button to the right of each note adds tags (up to 10), and tapping a tag below a note shows only notes with that tag. When one book is selected in the book filter, you can write a review of it above the list (saving needs a connection). Export exports what the current filters show, and reviews come with their books: Markdown is grouped by book and chapter, includes tags and leaves out bookmarks, for note-taking apps; JSON includes bookmarks and positions, for backups. Inside the Android app, copying replaces downloading. Notes are still added and edited in the reader under Tools → Notes. A book that still has notes keeps its records and notes even if its file is moved away and it is no longer on the shelf.
- **Save AI answers as notes**: after selecting text and tapping Ask AI, once a translation, explanation or answer comes back you can tap Save as note; the answer, together with what was asked, is saved as an annotation on that passage and shows up on the Notes page.
- **Footnotes**: tap a note marker in the text (a superscript number, `[1]`, `①` and so on) and the note pops up in place without moving your reading position; tap Go to footnote if you want to go there. Endnotes at the back of the book are also shown in place.
- **Keyboard shortcuts** (desktop browsers): arrow keys, Space and PageUp/PageDown turn pages, `[` / `]` go to the previous / next chapter, `T` opens the contents, `F` the tools, `B` toggles a bookmark, `S` reads aloud, `H` highlights the selected text, and `Esc` hides the toolbars.
- **Nested contents**: EPUB nav/NCX keeps three or more levels and in-chapter anchors; entries with children can be expanded and collapsed, and choosing a chapter closes the panel.
- **Text fixes**: select text first, then enter a replacement under Tools → Edit (Text fixes); leave it empty to filter out the selection. Changes are stored as a personal overlay in SQLite under the server's DATA_DIR and never modify the book file. You can remove items one by one and undo the last change; if saves from different devices conflict, reopen the book. Saving needs a connection; cached rules still apply offline.
- **TXT chapter rule** (Tools → Edit): choose the Chinese “chapter” style, Chapter, or bracket templates, or enter a custom heading prefix, preview it and apply; leave it empty to restore automatic detection. The rule matches heading lines of at most 80 characters and never runs arbitrary regular expressions. After re-splitting, the book opens at the first chapter; old notes are kept but may need to be repositioned. The preview needs the complete TXT file.
- **Speech test** (Tools → Speech): plays a sample with the current engine. The HTTP engine actually requests a synthesis first and reports “not configured”, authentication failure, timeout, non-audio and empty audio separately. Closing the panel or tapping stop releases the sample; the browser may still ask you to allow sound.

## Reading time

Me → Reading time records time actually spent reading, watching and listening (the page is visible and there was a page turn, scroll or read-aloud in the last few minutes). Each device reports separately, with nothing counted twice.

- **Bar chart**: by day for a month, by month for a year, or by year for the last six years; tap a bar to list the works from that period. The types above it (Reading, Watching, Audiobooks, Music) are both the legend and the filter.
- **Reading calendar**: one cell per day for the past year; the darker the color, the longer the time (five fixed levels: under 15 min, 15 min, 30 min, 1 h, and 2 h or more; the levels do not change with your busiest day). The line above shows active days, total time, the current streak and the longest streak; not having read yet today does not break the streak. Tap a day and the bar chart jumps to that month with the day selected. The calendar follows the type filter above.
- Administrators see every user's time for the current period at the bottom of the page.

## E-ink devices

Apply e-ink preset in the reading settings switches to light, paged and no page animation, on the current device only; other options can still be adjusted. The preset does not control full refreshes or ghosting on e-ink hardware. For the browser acceptance scope and the follow-up OPDS/WebDAV boundaries, see the [ecosystem roadmap (Chinese)](ecosystem-roadmap.zh-CN.md).
