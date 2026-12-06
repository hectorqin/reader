/**
 * Wire types mirroring `docs/api.md`.
 *
 * Hand-written rather than generated: the server only makes additive changes
 * (docs/architecture.md §7), so a client type that omits a newly added field
 * keeps working. Generating them would create churn on every server-side
 * addition without buying any safety.
 */

export interface Session {
  user: User;
  accessToken: string;
  accessTokenExpiresAt: number;
  resourceToken?: string;
  resourceTokenExpiresAt?: number;
  refreshToken: string;
  refreshTokenExpiresAt: number;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  createdAt: number;
  mediaEnabled?: boolean;
  features?: { media: boolean };
  mediaState?: 'disabled' | 'stopping' | 'starting' | 'ready' | 'failed' | 'closed';
}

export interface InstanceInfo {
  features?: { media: boolean };
  registrationMode?: 'closed' | 'open' | 'invite';
  invitationRequired?: boolean;
  name: string;
  apiVersion: number;
  registrationOpen: boolean;
  userCount: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  publisher: string;
  language: string;
  isbn: string;
  description: string;
  series: string;
  seriesIndex: number | null;
  tags: string[];
  pubdate: string;
  format: string;
  coverUrl: string | null;
  fileSize: number;
  pageCount: number | null;
  source: string;
  manualFields: string[];
  updatedAt: number;
  /**
   * When this account first saw the book.
   *
   * Carried to the client because the shelf sorts its *cached* list while offline
   * and must produce the same order the server would; without the key the two
   * would disagree exactly when the reader cannot check which is right.
   *
   * Optional so a client reading a server that predates the field keeps working —
   * the sort falls back to `updatedAt`.
   */
  addedAt?: number;
  /**
   * Whether *this* account's shelf holds the book.
   *
   * Present only when the list was asked for in **library** scope (`scope=library`,
   * which is what the browsing page asks): on the shelf every row is on the shelf by
   * definition, so the server leaves the field out rather than sending a constant the
   * client would eventually draw.
   *
   * It is what makes 「加入书架」 a statement about the book in front of the reader —
   * the browsing page's cards are drawn from the *index*, and whether each one is
   * already on the shelf is the one thing that decides whether it gets a control.
   */
  shelfState?: 'on' | 'off';
  /**
   * 在读 / 想读 / 已读 on this account's shelf (the shelf list only). A reader's mark
   * wins; otherwise the server derives it from progress, and 想读 gives way to 在读
   * once the book is read. `null`: not started and not marked.
   */
  readingState?: ReadingState | null;
}

export type ReadingState = 'reading' | 'want' | 'finished';

export interface BookListPage {
  items: Book[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BookFile {
  rel_path: string;
  size: number;
  missing: number;
}

/** One addressable unit of a book: a chapter, a page, a volume. */
export interface ContentItem {
  sourceUrl?: string;
  id: string;
  seq: number;
  title: string;
  kind: 'chapter' | 'page';
  mediaType: string;
  /** Opaque, format-specific reference. Pass it back unchanged. */
  href: string;
  /** Versioned resource identity, separate from the stable locator href. */
  resourceRef?: string;
  format?: 'text' | 'html';
  /** Byte length when the format knows it cheaply. */
  size?: number;
  /** Carries on the chapter of the item before it (an EPUB chapter split over several files). */
  continues?: boolean;
  /** The volume a chapter belongs to; consecutive chapters sharing it sit under one heading. */
  volume?: string;
  /** A short line under the title, such as when the chapter was updated. */
  note?: string;
  /** For text read out of a PDF (增强解析): the page (1-based) this item's text begins on. */
  page?: number;
}

/** A group of items: a comic volume, or a window of chapters. */
export interface ContentGroup {
  id: string;
  seq: number;
  title: string;
  count: number;
  /**
   * Global `seq` of this group's first item.
   *
   * Present so a client holding one window can place it in the whole-book
   * ordering without re-reading every previous group's count — which is exactly
   * how a jump lands on the wrong chapter.
   */
  offset: number;
}

/**
 * The addressable structure of a book.
 *
 * `kind` tells the client how to render it; `group` is present only when the
 * request narrowed the items to one window.
 */
export interface BookContent {
  sourceName?: string;
  revision?: string;
  kind: 'reflowable' | 'paged' | 'text' | 'document' | 'single-image';
  total: number;
  groups: ContentGroup[];
  items: ContentItem[];
  group?: number;
  /** Something to tell the reader about how the book is shown (e.g. a PDF without a text layer shown as pages). */
  notice?: string;
}

/**
 * One entry of a book's own navigation.
 *
 * `href` is the same opaque reference the manifest's items carry, so a jump from
 * the contents panel is addressed the same way a saved position is.
 */
export interface TocEntry {
  href: string;
  title: string;
  level: number;
  spine?: number;
  volume?: string;
  note?: string;
}

export interface Manifest {
  revision?: string;
  book: Book;
  contentUrl: string;
  coverUrl: string | null;
  files: BookFile[];
  /**
   * The addressable structure, already narrowed to the first window.
   *
   * Present since the manifest took over `/items`, which is what makes opening a
   * book one round trip. Absent only for a format that exposes no structure at
   * all, in which case the client downloads the file.
   */
  content?: BookContent | null;
  kind?: BookContent['kind'];
  total?: number;
  groups?: ContentGroup[];
  items?: ContentItem[];
}

export interface Progress {
  bookId: string;
  locator: string;
  percentage: number;
  chapterTitle: string;
  device: string;
  updatedAt: number;
}

export type NoteType = 'note' | 'highlight' | 'bookmark';

export interface Note {
  id: string;
  bookId: string;
  type: NoteType;
  locator: string;
  text: string;
  comment: string;
  color: string;
  /** The chapter the note was made in. Absent on notes from before it was recorded. */
  chapterTitle?: string;
  /** The reader's own labels, edited in 读书笔记. */
  tags?: string[];
  updatedAt: number;
  deleted?: boolean;
}

export interface SyncPull {
  serverTime: number;
  hasMore?: boolean;
  progress: Progress[];
  notes: Note[];
}

export interface SyncPushResult extends SyncPull {
  accepted: number;
  rejected: number;
}

export interface Facets {
  authors: string[];
  series: string[];
  tags: string[];
  formats: string[];
}

/**
 * One row of the shelf's "继续阅读" strip.
 *
 * A whole `Book` with the progress flattened onto it — not a book-with-progress
 * *pair*, and not the progress record's own shape.
 *
 * That distinction is the bug this shape fixes. The server used to answer
 * `{ bookId, title, author, percentage, chapterTitle, updatedAt, coverUrl }`, i.e.
 * the *progress* row's naming, while this type asked for `Book`'s. Nothing failed
 * loudly: `title` and `coverUrl` are spelled the same in both, so the card drew,
 * and tapping it handed `openBook` an object with `id: undefined` — which routes to
 * `#/book/undefined`, 404s, and gets reported as "这本书不在书架上了". Two
 * hand-written types drifting on the two fields the tap path actually reads.
 *
 * Declaring it as an intersection is what makes the drift impossible to reintroduce
 * quietly: `id`, `addedAt` and `manualFields` are now *required* here, so a server
 * that answers the narrow shape fails this type instead of failing a tap.
 */
export interface ContinueReadingItem extends Book {
  percentage: number;
  chapterTitle: string;
  /** When the reader last turned a page here; `null` if progress was never pushed. */
  lastReadAt: number | null;
}

/**
 * One entry in the library tree, as the file-manager screen sees it.
 *
 * Carries the flags rather than the decisions: `hidden`, `hiddenByRule` and
 * `scanned` together let the UI explain *why* a book on disk is not on the shelf,
 * which is the one question no other screen can answer.
 */
export interface BrowseEntry {
  name: string;
  /** Library-relative path; the id every operation passes back. */
  path: string;
  type: 'dir' | 'file' | 'other';
  size: number;
  mtime: number;
  mode: number;
  hidden: boolean;
  hiddenByRule: boolean;
  /** The scanner indexes this path as a book of its own. */
  scanned: boolean;
  /**
   * Whether the caller's shelf holds the book at this path.
   *
   * `null` when the path is not an indexed book at all — a folder, a stray `.nfo`,
   * a page image inside an archive. The value is per-caller, because it describes
   * *their* shelf: the server resolves it against the authenticated user.
   */
  shelfState: 'on' | 'off' | null;
  ext: string;
  /** The index currently holds a row for this exact path. */
  indexed: boolean;
}

export interface BrowseListing {
  /** `''` is the library root. */
  path: string;
  crumbs: Array<{ name: string; path: string }>;
  parent: string | null;
  entries: BrowseEntry[];
  total: number;
  dirs: number;
  files: number;
  size: number;
  /** Whether the mount accepts writes; the UI hides its write controls when not. */
  writable: boolean;
  name: string;
}

/** One file that an upload put into the library. */
export interface UploadedItem {
  /** Library-relative path it now lives at. */
  path: string;
  /** The name the client sent, so a report can name what the user chose. */
  originalName: string;
  /** Name after the conflict policy ran; differs when a suffix was added. */
  name: string;
  size: number;
  /** `archive-entry` for a member of an uploaded zip. */
  kind: 'file' | 'archive-entry';
  /** Present once the incremental scan has indexed it. */
  bookId?: string;
  title?: string;
}

export interface UploadResult {
  uploaded: UploadedItem[];
  /** Files that were not stored, with the reason, rather than failing the batch. */
  skipped: Array<{ name: string; reason: string }>;
  /**
   * Files already on disk are kept rather than replaced.
   *
   * `rename` keeps both, `skip` keeps the one that was there, `overwrite`
   * replaces it — which is the only one of the four that can lose a book, so it
   * is not the default and the UI says so.
   */
  scan: {
    added: number;
    updated: number;
    removed: number;
    failed: number;
    startedAt: number | null;
    finishedAt: number | null;
  } | null;
}

/** The fields 编辑信息 may set: the server's allowlist for `PATCH /books/:id/metadata`. */
export type BookMetadataField =
  | 'title'
  | 'author'
  | 'publisher'
  | 'language'
  | 'isbn'
  | 'description'
  | 'series'
  | 'seriesIndex'
  | 'pubdate'
  | 'tags';

/** What one library scan found. Mirrors the server's `ScanResult`. */
export interface LibraryScanResult {
  scanned: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  failed: number;
  lastError: string | null;
  durationMs: number;
}

/** Outcome of a batch operation. Mirrors the server's `BatchResult`. */
export interface BatchResult {
  /** Rows changed; a folder counts once per book inside it. */
  applied: number;
  books: string[];
  /** Paths that could not be acted on, with the reason. */
  failed: Array<{ path: string; reason: string }>;
}

export type ConflictPolicy = 'rename' | 'skip' | 'overwrite' | 'fail';

export type ShelfAction = 'add' | 'remove' | 'hide' | 'unhide';

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export interface ManagedUser extends User {
  disabled: boolean;
}
export interface RegistrationInvite {
  id: string;
  label: string;
  maxUses: number;
  usedCount: number;
  expiresAt: number;
  disabled: boolean;
  createdAt: number;
}
export interface RegistrationSettings {
  mode: 'closed' | 'open' | 'invite';
  invites: RegistrationInvite[];
}

export interface BookSearchPage {
  hits: Array<{
    title: string;
    excerpt: string;
    anchor: { sectionId: string; start: number; end: number; quote: string; prefix: string; suffix: string };
  }>;
  scanned: number;
  total: number;
  limited: boolean;
  nextCursor?: string;
  failures: Array<{ title: string; code: string }>;
}

export interface ReadingOverrides {
  version: number;
  corrections: Array<{
    id: string;
    anchor: { sectionId: string; start: number; end: number; quote: string; prefix: string; suffix: string };
    replacement: string;
  }>;
  headingPrefix: string;
}
