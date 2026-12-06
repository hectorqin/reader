import type { OpenListConnection } from './storage/openlist.ts';
import type { MediaActor, MediaLibraries, MediaLibrary } from './libraries.ts';
import type { MediaScanJob, MediaScanner } from './scanner.ts';
import { forbidden } from '../lib/errors.ts';

/** Background work that can be kept away from one library (scrape jobs, AI scans). */
interface Holdable {
  hold(libraryId: string): Promise<() => void>;
}
export interface MediaLibraryUpdate {
  name?: string;
  root?: string;
  openlist?: Pick<OpenListConnection, 'token' | 'password'>;
}

/**
 * Library changes that must coordinate with background work: deleting a
 * library and moving its root. Both first stop the library's scan (and wait
 * until it can no longer publish) and keep new scans out until they finish.
 */
export class MediaLibraryLifecycle {
  constructor(
    private readonly libraries: MediaLibraries,
    private readonly scanner: MediaScanner,
    private readonly background: Holdable[] = [],
  ) {}

  async remove(actor: MediaActor, id: string): Promise<void> {
    if (actor.role !== 'admin') throw forbidden('admin role required', 'ADMIN_REQUIRED');
    this.libraries.get(actor, id);
    // Every hold is taken synchronously before any of them waits, so no new scan,
    // scrape or AI scan of the library can start while another one is still stopping.
    const holds = [this.scanner.hold(id), ...this.background.map((work) => work.hold(id))];
    const settled = await Promise.allSettled(holds);
    try {
      const failure = settled.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      this.libraries.remove(actor, id);
    } finally {
      for (const result of settled) if (result.status === 'fulfilled') result.value();
    }
  }

  /** A changed root is rescanned at once; the job is returned so the client can follow it. */
  async update(
    actor: MediaActor,
    id: string,
    input: MediaLibraryUpdate,
  ): Promise<MediaLibrary & { scan?: MediaScanJob }> {
    let release: (() => void) | undefined;
    let result: MediaLibrary & { rootChanged: boolean };
    try {
      result = await this.libraries.update(actor, id, input, async (rootChanged) => {
        // A scan of the old root must not publish after the root has moved.
        if (rootChanged) release = await this.scanner.hold(id);
      });
    } catch (error) {
      release?.();
      throw error;
    }
    const { rootChanged, ...library } = result;
    // Release and start in the same synchronous step: no other scan can slip in
    // between, so a failure here is a real one and is reported, not swallowed.
    release?.();
    return rootChanged ? { ...library, scan: this.scanner.start(actor, id) } : library;
  }
}
