import { subscribeLocale, t, type MessageKey } from '../shared/i18n/index.ts';

const APP = 'reader';

/** First match wins, so the specific paths come before the sections that contain them. */
const TITLES: Array<[RegExp, MessageKey & `nav.title.${string}`]> = [
  [/^\/$/, 'nav.title.home'],
  [/^\/shelf$/, 'nav.title.shelf'],
  [/^\/search$/, 'nav.title.search'],
  [/^\/library\/files$/, 'nav.title.files'],
  [/^\/library(\/|$)/, 'nav.title.library'],
  [/^\/sources(\/|$)/, 'nav.title.sources'],
  [/^\/book\//, 'nav.title.reader'],
  [/^\/me$/, 'nav.title.me'],
  [/^\/me\/settings$/, 'nav.title.settings'],
  [/^\/me\/stats$/, 'nav.title.stats'],
  [/^\/me\/account$/, 'nav.title.account'],
  [/^\/me\/opds$/, 'nav.title.opds'],
  [/^\/me\/admin\/users$/, 'nav.title.adminUsers'],
  [/^\/me\/admin\/registration$/, 'nav.title.adminRegistration'],
  [/^\/me\/admin\/services$/, 'nav.title.adminServices'],
  [/^\/media\/search$/, 'nav.title.mediaSearch'],
  [/^\/media\/([^/]+\/)?favorites$/, 'nav.title.favorites'],
  [/^\/media\/([^/]+\/)?queue$/, 'nav.title.queue'],
  [/^\/media\/[^/]+\/history$/, 'nav.title.history'],
  [/^\/media\/[^/]+\/settings\/libraries/, 'nav.title.mediaLibraries'],
  [/^\/media\/[^/]+\/settings\/tasks$/, 'nav.title.mediaTasks'],
  [/^\/media\/[^/]+\/folders(\/|$)/, 'nav.title.folders'],
  [/^\/media\/[^/]+\/player(\/|$)/, 'nav.title.nowPlaying'],
  [/^\/media\/video(\/|$)/, 'nav.title.video'],
  [/^\/media\/music(\/|$)/, 'nav.title.music'],
  [/^\/media\/audiobook(\/|$)/, 'nav.title.audiobook'],
  [/^\/media(\/|$)/, 'nav.title.media'],
];

/**
 * The tab's title for a route: "书架 · reader".
 *
 * The app is one HTML document, so without this every history entry, bookmark and
 * tab is called "reader" and the browser's own back-list cannot tell them apart.
 * It names the place, not the item: a page that knows something better (the reader
 * and its book) may set `document.title` itself after this runs.
 */
export function pageTitle(pathname: string): string {
  const match = TITLES.find(([pattern]) => pattern.test(pathname));
  return match ? `${t(match[1])} · ${APP}` : APP;
}

let applied: { pathname: string; title: string } | null = null;
let unsubscribe: (() => void) | null = null;

/**
 * Sets the tab's title for a route and keeps it in the interface language: after a
 * switch the title is rewritten, unless a page has since put its own there.
 */
export function applyPageTitle(pathname: string): void {
  const title = pageTitle(pathname);
  document.title = title;
  applied = { pathname, title };
  unsubscribe ??= subscribeLocale(() => {
    if (!applied || document.title !== applied.title) return;
    const next = pageTitle(applied.pathname);
    document.title = next;
    applied = { pathname: applied.pathname, title: next };
  });
}
