import type { ReaderApi } from '../api/client.ts';
import type { Manifest } from '../api/types.ts';
import { OFFLINE_FILE, PublicationCache } from '../store/publications.ts';
import { renditionRef } from '../ui/rendition.ts';
import { t } from '../shared/i18n/index.ts';

/**
 * Formats downloaded chapter by chapter, in a range the reader picks. A Kindle book
 * is one of them: the server reads the container, and each chapter is fetched in its
 * self-contained form (`offline:` — stylesheet and images inside it) so it renders
 * with no network. See docs/kindle-formats.zh-CN.md.
 */
export const RANGED_FORMATS: readonly string[] = ['chapters', 'txt', 'mobi'];

/**
 * Whether this book downloads by chapter range. A PDF does when it is read as text
 * (增强解析): its chapters are the server's; read as pages, the file is the book.
 */
export function downloadsByChapter(manifest: Pick<Manifest, 'book' | 'content'>): boolean {
  return (
    RANGED_FORMATS.includes(manifest.book.format) ||
    (manifest.book.format === 'pdf' && manifest.content?.kind === 'reflowable')
  );
}
const SELF_CONTAINED_FORMATS: readonly string[] = ['mobi'];
/** Marks a chapter stored in its self-contained form; one read online is not. */
const selfContainedKey = (ref: string): string => `offline-ready:${ref}`;

export interface DownloadState {
  status: 'idle' | 'running' | 'paused' | 'cancelled' | 'complete' | 'error';
  completed: number;
  total: number;
  from: number;
  to: number;
  message: string;
  revision?: string | undefined;
}
export class OfflineDownload {
  state: DownloadState = { status: 'idle', completed: 0, total: 0, from: 1, to: 1, message: '' };
  private run: AbortController | null = null;
  private pending: Promise<void> = Promise.resolve();
  constructor(
    private readonly api: ReaderApi,
    private readonly cache: PublicationCache,
    private readonly manifest: Manifest,
    private readonly changed: (state: DownloadState) => void,
  ) {}

  async load(): Promise<void> {
    const raw = await this.cache.task(this.manifest.book.id);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as DownloadState;
      if (saved.revision !== this.manifest.content?.revision) return;
      this.state = saved;
      if (this.state.status === 'running') this.state.status = 'paused';
      this.changed({ ...this.state });
    } catch {
      /* A missing task never invalidates cached chapters. */
    }
  }
  async pause(cancel = false): Promise<void> {
    this.run?.abort();
    this.run = null;
    await this.pending;
    await this.update({
      status: cancel ? 'cancelled' : 'paused',
      message: t(cancel ? 'common.download.cancelled' : 'common.download.paused'),
    });
  }
  async start(
    from = 1,
    to = downloadsByChapter(this.manifest) ? (this.manifest.content?.total ?? 1) : 1,
  ): Promise<void> {
    if (this.run) return;
    const run = (this.run = new AbortController());
    this.pending = this.download(run, from, to).finally(() => {
      if (this.run === run) this.run = null;
    });
    await this.pending;
  }
  private async update(patch: Partial<DownloadState>): Promise<void> {
    this.state = { ...this.state, ...patch };
    this.changed({ ...this.state });
    await this.cache.putTask(this.manifest.book.id, JSON.stringify(this.state));
  }
  private async download(run: AbortController, from: number, to: number): Promise<void> {
    const book = this.manifest.book,
      signal = run.signal;
    const overrides = await this.cache.overrides(book.id);
    const chapters =
      downloadsByChapter(this.manifest) &&
      !!this.manifest.content &&
      !(book.format === 'txt' && overrides?.headingPrefix);
    const selfContained = SELF_CONTAINED_FORMATS.includes(book.format);
    const total = chapters ? (this.manifest.content?.total ?? 0) : 1;
    try {
      if (book.format === 'image' && this.manifest.files.length > 1) throw new Error(t('error.download.imageFolder'));
      if (!['chapters', 'epub', 'txt', 'pdf', 'cbz', 'zip', 'image', 'mobi'].includes(book.format))
        throw new Error(t('error.download.unsupportedFormat'));
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > total)
        throw new Error(t('error.download.badRange'));
      await this.update({
        status: 'running',
        from,
        to,
        total: to - from + 1,
        completed: 0,
        message: t('common.download.running'),
        revision: this.manifest.content?.revision,
      });
      await this.cache.putManifest(book.id, this.manifest);
      if (!chapters) {
        // Complete EPUB archives carry CSS/fonts/images, unlike isolated chapter HTML.
        const bytes =
          (await this.cache.resource(book.id, OFFLINE_FILE)) ?? (await this.api.bookBytes(book.id, { signal }));
        signal.throwIfAborted();
        await this.cache.putResource(book.id, OFFLINE_FILE, bytes);
        await this.update({ completed: 1 });
      } else {
        const content = this.manifest.content!;
        const items = [];
        for (let group = 0; group < Math.max(1, content.groups.length); group++) {
          signal.throwIfAborted();
          const shape = content.groups[group];
          if (shape && (shape.offset >= to || shape.offset + shape.count < from)) continue;
          const window = group === (content.group ?? 0) ? content : await this.api.items(book.id, group, { signal });
          await this.cache.putWindow(book.id, group, window);
          items.push(...window.items.filter((item) => item.seq >= from - 1 && item.seq < to));
        }
        if (items.length !== to - from + 1) throw new Error(t('error.download.tocChanged'));
        for (const item of items) {
          signal.throwIfAborted();
          const ref = renditionRef(item);
          // A self-contained chapter replaces the plain one reading cached under the same
          // key; the marker says which one is there, so a resumed download skips it.
          const ready = selfContained
            ? !!(await this.cache.resource(book.id, selfContainedKey(ref)))
            : !!(await this.cache.resource(book.id, ref));
          if (!ready) {
            const blob = await this.api.asset(book.id, selfContained ? `offline:${ref}` : ref, { signal });
            signal.throwIfAborted();
            await this.cache.putResource(book.id, ref, new Uint8Array(await blob.arrayBuffer()));
            if (selfContained) await this.cache.putResource(book.id, selfContainedKey(ref), new Uint8Array([1]));
          }
          signal.throwIfAborted();
          await this.update({ completed: this.state.completed + 1 });
        }
      }
      // A PDF read as text draws its figures from the PDF itself, so the file comes along.
      if (chapters && book.format === 'pdf' && !(await this.cache.resource(book.id, OFFLINE_FILE))) {
        await this.update({ message: t('common.download.pdfOriginal') });
        const bytes = await this.api.bookBytes(book.id, { signal });
        signal.throwIfAborted();
        await this.cache.putResource(book.id, OFFLINE_FILE, bytes);
      }
      signal.throwIfAborted();
      await this.update({
        status: 'complete',
        message: t(chapters ? 'common.download.chaptersReady' : 'common.download.bookReady'),
      });
    } catch (error) {
      if (!signal.aborted)
        await this.update({
          status: 'error',
          message: error instanceof Error ? error.message : t('common.download.failed'),
        });
    }
  }
}
