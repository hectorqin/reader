# PWA installation and offline use

[Documentation](README.md) · [简体中文](pwa.zh-CN.md) · **English**

The production build (`cd web && npm run build`) generates the app manifest, home-screen icons and the Service Worker automatically. They are deployed with the existing Web server; no extra service is needed.

- Use HTTPS; on the local machine `localhost` / `127.0.0.1` can use HTTP. Plain HTTP over a LAN IP still works for online reading, but the browser will not enable the PWA offline cache.
- Chrome / Edge: install from the install icon in the address bar or the browser menu's install app option.
- iPhone / iPad: in Safari, choose “Share → Add to Home Screen”.
- After the first online visit, wait for the page resources to finish caching before using it offline. Book text has to be downloaded beforehand from the reader's Tools → Offline (Offline copies); the page cache does not download the whole library automatically.
- Offline, as long as you stay signed in, you can open the cached shelf and downloaded books. First sign-in, content that was not downloaded, and features that need the server still require a connection.
- New versions are checked on visit, on returning to the page and when the connection comes back, and every hour on pages that stay open. Once downloaded, Update now appears; tapping it first saves local reading progress, then activates the new version and reloads the current page, with no need to restart Chrome or close other windows. If saving fails, the page stays and you can retry. Other open pages are not forced to reload.
- The first upgrade from an old version that has no update prompt still requires closing every page and standalone app window of the site and opening it again once; after that, Update now works.
- The Service Worker only caches the app's static resources, never API responses, tokens or book responses; books and reading data keep using the existing per-account storage.

## Icons, launch screens and standalone windows

- The manifest's `background_color` / `theme_color`, the first-paint background and `theme-color` in `index.html`, and the background of the iOS launch images all use `--color-bg` `#FDF9F6` of the default theme (Terracotta, light). If the three disagree, you will see two colors in turn on launch. Once running, `ThemeController` rewrites `theme-color` for the current theme.
- Icons: `icon-192.png` / `icon-512.png` (`purpose: any`, rounded square) and `maskable-512.png` (`purpose: maskable`, background fills the whole tile, artwork inside the central 80% safe zone). Without a maskable icon, Android launchers shrink the rounded square and put it inside a white circle.
- After changing `public/icons/reader.svg` or the background color, run `node web/tools/pwa/branding.mjs` to regenerate the maskable icon, the APK launcher icons and the iOS launch images in one go.
- `display_override` only lists `standalone`, not `window-controls-overlay`: the page does not draw a title-bar area (no `env(titlebar-area-*)` and no `app-region: drag`), so with it enabled the desktop window could not be dragged and the window buttons would cover the page's top-right corner.
- The manifest **does not set `orientation`**. Chrome on Android maps `"any"` to fully following the motion sensor, so the installed app would ignore the phone's auto-rotate switch; without the field, the app follows the system setting.
- The Service Worker uses **network first** for `manifest.webmanifest` (the cache only when offline), while other static resources stay cache first. Chrome rereads the manifest to update installed apps (orientation, icons, colors); with cache first, installed apps would stay on the first cached manifest until the reader tapped Update now. Installed apps only update once Chrome itself notices the manifest change; to apply it immediately, uninstall and reinstall.
- The iOS status bar style is `default` (see `docs/ui.md` §3.1 for why). How headers, bottom bars and sidebars that touch the screen edge handle safe areas on phones is described in the same section.

The dev server does not register a Service Worker; the native Android WebView keeps using local assets. Clearing site data deletes both the offline pages and the local reading cache.

Verification: `cd web && npm run build && node tools/pwa/smoke.mjs`. The test needs Playwright's Chromium, which you can install with `npx playwright install chromium`.
