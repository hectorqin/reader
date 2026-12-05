import type { OpenListConnection } from './storage/openlist.ts';
import type { MediaActor, MediaLibraries, MediaLibrary } from './libraries.ts';
import type { MediaScanJob, MediaScanner } from './scanner.ts';
import { forbidden } from '../lib/errors.ts';

interface Stoppable {
  stopLibrary(libraryId: string): Promise<void>;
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
    private readonly background: Stoppable[] = [],
  ) {}

  async remove(actor: MediaActor, id: string): Promise<void> {
    if (actor.role !== 'admin') throw forbidden('admin role required', 'ADMIN_REQUIRED');
    this.libraries.get(actor, id);
    const release = await this.scanner.hold(id);
    try {
      await Promise.all(this.background.map((work) => work.stopLibrary(id)));
      this.libraries.remove(actor, id);
    } finally {
      release();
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
    } finally {
      release?.();
    }
    const { rootChanged, ...library } = result;
    if (!rootChanged) return library;
    try {
      return { ...library, scan: this.scanner.start(actor, id) };
    } catch {
      // An automatic scan of the new root may have started first; it serves the same purpose.
      return library;
    }
  }
}
