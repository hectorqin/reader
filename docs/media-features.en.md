# Media feature controls and reading-only mode

[Documentation](README.md) · [简体中文](media-features.md) · **English**

Administrators can control media for the whole site, and each user's media permission, from the web UI immediately, without restarting the server.

## Site-wide switch

Open Me → Services and choose Feature modules (功能模块) under Category:

- **Enable the media module** (启用影音模块): on by default. Turning it off requires confirmation; afterwards every account (administrators included) switches to reading-only mode, media playback, scans and scraping jobs stop, and the media worker exits. On the next start the media database is not opened and the media worker is not started either. When it is turned back on, the startup status is shown; if startup fails, reading keeps working and you can turn it off and on again to retry.
- **Enable media for new users by default** (新用户默认启用影音): on by default. It only applies to accounts registered or created by an administrator afterwards and does not change existing users. Administrators can override the default when creating an account.

Turning media off does not delete media files, the media database, covers, favorites or play history. Turning it back on uses the original data; stopped scans or scraping jobs do not resume automatically and can be retried manually on the jobs page. Regular periodic automatic scans still follow the existing scan settings.

## Per-user switch

Open Me → Users. Every account has an Enable media / Disable media action, and administrators can change their own media permission too. Per-account permissions can still be configured while media is off site-wide, and they take effect once the site-wide switch is turned back on.

Media access requires all of the following: the site-wide switch is on, the current account's switch is on, and the existing library permissions allow it. Administrators have no privilege to bypass the global or per-user switch, but they can always reach user management and Services to restore permissions.

When a user's media is turned off, media navigation, Home recommendations, search results and playback preferences are no longer shown, and Reading time only shows reading. Old media links show a “Media is not enabled” notice. PDF, comics, books, sources, OPDS and book read-aloud TTS are not affected.

## When it takes effect, and its limits

- The server rechecks permissions on every request, so old sign-in tokens cannot bypass the new configuration, and nobody needs to sign out. Playback tickets and background playback authorization also check the account's latest permissions.
- Established server media streams check permissions every second and are cut off after revocation; other users are not affected. When media is turned off site-wide, media background jobs are stopped safely; if the worker exceeds its shutdown deadline it is terminated, and the existing job-recovery logic marks the jobs as interrupted.
- The current admin page refreshes capabilities immediately after saving; other open pages refresh at most about every 15 seconds, and also when the window regains focus or comes back online. How fast pages update does not affect the server rejecting new requests.
- When several server instances share the core database, the media lifecycle checks the site-wide configuration every two seconds; the global switch applies to every instance sharing that database, not to one container on its own.
- Data the browser has already cached cannot be taken back, and direct playback links already redirected to third-party storage are outside Reader's control, so revocation cannot immediately cut off that third-party connection. If you need strict, immediate blocking, use server-proxied playback and limit the lifetime of third-party direct links yourself.

The configuration is stored in the `modules` category of `business_settings` in the core database, and user permissions in `users.media_enabled`; neither depends on the media worker. On upgrade, existing users keep media permission by default. `/api/v1/instance` returns the site-wide `features.media`; the user object from `/api/v1/auth/me` returns `mediaEnabled`, the effective `features.media` and `mediaState`. While media is off, regular media endpoints return `403 / MEDIA_DISABLED`, and invalid playback tickets keep their existing ticket error responses.

Capability information is stored on the device with the current sign-in session, and offline restores reuse the last confirmed permissions; after switching servers or accounts it is confirmed again, never reusing the previous account's capabilities.
