// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';
import { CJK } from './helpers/cjk-scan.ts';
import { scanFeedback } from '../src/features/media/components/scan-feedback.ts';
import { MediaLibraryList, scanTime } from '../src/features/media/components/library-list.tsx';
import { MediaLibraryCreate } from '../src/features/media/components/library-create.tsx';
import { MediaLibraryEditor } from '../src/features/media/components/library-editor.tsx';
import { MediaPermissions } from '../src/features/media/components/permissions.tsx';
import { ScanJobs } from '../src/features/media/components/scan-jobs.tsx';
import { AiScanJobs } from '../src/features/media/components/ai-scan-jobs.tsx';
import { ScrapeJobs } from '../src/features/media/components/scrape-jobs.tsx';
import { MetadataEditor } from '../src/features/media/components/metadata-editor.tsx';
import { MetadataMatcher } from '../src/features/media/components/metadata-matcher.tsx';
import { MetadataSources } from '../src/features/media/components/metadata-sources.tsx';
import { MediaMetadataPage } from '../src/features/media/components/metadata-page.tsx';
import { MissingEdition } from '../src/features/media/components/missing-edition.tsx';
import { EditionDetails } from '../src/features/media/components/edition-details.tsx';
import { EditionOrder } from '../src/features/media/components/edition-order.tsx';
import { EditionOrganizer } from '../src/features/media/components/edition-organizer.tsx';
import { EditionAssignment } from '../src/features/media/components/edition-assignment.tsx';
import { ResourceInfo } from '../src/features/media/components/resource-info.tsx';
import { ResourcePanel } from '../src/features/media/components/resource-panel.tsx';
import { MediaFolders } from '../src/features/media/components/folders.tsx';
import { VideoHierarchyEditor } from '../src/features/media/components/video-hierarchy-editor.tsx';
import { MusicParentEditor } from '../src/features/media/components/parent-editor.tsx';
import { MediaLibrariesPage } from '../src/features/media/pages/MediaLibrariesPage.tsx';
import { MediaTasksPage } from '../src/features/media/pages/MediaTasksPage.tsx';
import type { Detail, Edition, Library, MediaApi, ScanJob } from '../src/features/media/api/media-api.ts';

/** Batch 6b of the i18n migration (docs/i18n.md §5): media admin screens in English. */
const root = document.createElement('div');
document.body.append(root);

beforeAll(() => {
  window.matchMedia ??= () =>
    ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
});

afterEach(async () => {
  await act(async () => render(null, root));
  useAuthStore.setState({ session: null, verifiedUser: null });
  localStorage.clear();
  await initI18n();
});

const sampleEdition: Edition = {
  id: 'ed1',
  label: 'Standard',
  revision: 'rev1',
  parts: [
    { id: 'p1', assetId: 'a1', title: 'Chapter 1', start: 0, end: 120, available: true },
    { id: 'p2', assetId: 'a2', title: 'Chapter 2', start: 0, end: null, available: false },
  ],
};

const sampleDetail: Detail = {
  id: 'item1',
  libraryId: 'lib1',
  kind: 'audiobook',
  title: 'Dune',
  parentId: null,
  metadata: { year: 1965, author: 'Frank Herbert', sources: { title: 'filename', author: 'tag' } },
  overrides: { title: 'Dune (Edited)' },
  editions: [sampleEdition],
  children: [],
};

const sampleLibrary: Library = {
  id: 'lib1',
  name: 'Movies',
  kind: 'video',
  access: 'restricted',
  storage: 'openlist',
};

describe('media-admin helpers in English', () => {
  it('words scanFeedback and scanTime in English and follows locale switches', async () => {
    const now = new Date(2026, 9, 20, 15, 0).getTime();
    await setLocalePreference('en');
    expect(scanFeedback('directory-unavailable')).toContain('Media folder is unavailable');
    expect(scanFeedback('openlist-auth-failed')).toContain('OpenList authentication failed');
    expect(scanFeedback('unknown-code')).toContain('Check server logs');
    expect(scanTime(new Date(2026, 9, 20, 9, 12).getTime(), now)).toBe('Today 09:12');
    expect(scanTime(new Date(2026, 9, 19, 21, 40).getTime(), now)).toBe('Yesterday 21:40');
    expect(scanTime(new Date(2026, 2, 8, 9, 5).getTime(), now)).toBe('Mar 8 09:05');

    await setLocalePreference('zh-CN');
    expect(scanTime(new Date(2026, 9, 20, 9, 12).getTime(), now)).toBe('今天 09:12');
    expect(scanFeedback('cancelled')).toBe('扫描已取消，原有资料已保留。');
  });
});

describe('media library management in English', () => {
  it('renders MediaLibraryList, MediaLibraryCreate, MediaLibraryEditor and MediaPermissions without Chinese', async () => {
    await setLocalePreference('en');
    const request = vi.fn(async (path: string) => {
      if (path === 'library-summaries') {
        return {
          items: [{ id: 'lib1', root: '/Videos', counts: { movie: 1, series: 2 }, chapters: 0, missingFiles: 1 }],
        };
      }
      if (path.endsWith('/configuration')) {
        return {
          id: 'lib1',
          name: 'Movies',
          kind: 'video',
          storage: 'openlist',
          root: '/Videos',
          access: 'restricted',
          userIds: ['u1'],
          openlist: { baseUrl: 'https://ol.example', hasToken: true, hasPassword: false },
        };
      }
      return {};
    });
    const api = {
      request,
      users: vi.fn(async () => ({
        users: [
          { id: 'u1', username: 'alice', displayName: 'Alice', role: 'user', disabled: false },
          { id: 'a1', username: 'admin', displayName: 'Admin', role: 'admin', disabled: false },
        ],
      })),
    } as unknown as MediaApi;
    const jobs: ScanJob[] = [
      { id: 'j1', libraryId: 'lib1', state: 'running', inspected: 3, total: 10, error: null, finishedAt: null },
    ];

    await act(async () =>
      render(
        <MediaLibraryList
          api={api}
          libraries={[sampleLibrary]}
          busy={false}
          position={{ query: '', page: 0 }}
          onPosition={() => {}}
          onEdit={() => {}}
          onScan={() => {}}
          onPermissions={() => {}}
          jobs={jobs}
          onCancel={() => {}}
          onDetails={() => {}}
        />,
        root,
      ),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('1 movie'));
    expect(root.textContent).toContain('1 missing file');
    expect(root.textContent).toContain('Scanning · 30%');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <MediaLibraryCreate api={api} channel="video" disabled={false} onCreated={() => {}} onJobs={async () => {}} />,
        root,
      ),
    );
    expect(root.textContent).toContain('New video library');
    expect(root.textContent).toContain('Create & scan');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <MediaLibraryEditor
          api={api}
          library={sampleLibrary}
          onSaved={() => {}}
          onCancel={() => {}}
          onDeleted={() => {}}
        />,
        root,
      ),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('Credentials'));
    expect(root.textContent).toContain('Delete library');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(<MediaPermissions api={api} library={sampleLibrary} onSaved={() => {}} onCancel={() => {}} />, root),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('Save permissions'));
    expect(root.textContent).toContain('Always has access');
    expect(CJK.test(root.textContent ?? '')).toBe(false);
  });

  it('renders MediaLibrariesPage and MediaTasksPage in English', async () => {
    await setLocalePreference('en');
    useAuthStore.setState({
      session: { accessToken: 't' } as never,
      verifiedUser: { id: 'a1', username: 'admin', displayName: 'Admin', role: 'admin', disabled: false } as never,
    });
    const runtime = {
      api: { aiCapabilities: vi.fn(async () => ({ summary: true, scan: true })) },
      mediaApi: {
        preferenceScope: () => 'test-scope',
        libraries: vi.fn(async () => ({ items: [sampleLibrary] })),
        request: vi.fn(async (path: string) => {
          if (path === 'libraries') return { items: [sampleLibrary] };
          if (path === 'library-summaries') return { items: [] };
          if (path.startsWith('scan-jobs')) return { items: [] };
          if (path.startsWith('scrape-jobs')) return { items: [] };
          if (path === 'metadata/providers') return { items: [] };
          return { items: [] };
        }),
        aiScanJobs: vi.fn(async () => ({ items: [] })),
        businessSettingsRequest: vi.fn(async () => ({ groups: [] })),
      },
    } as never;

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () =>
      render(
        <RuntimeContext value={runtime}>
          <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/media/video/settings/libraries']}>
              <Routes>
                <Route path="/media/:channel/settings/libraries" element={<MediaLibrariesPage />} />
                <Route path="/media/:channel/settings/tasks" element={<MediaTasksPage />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </RuntimeContext>,
        root,
      ),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('1 library'));
    expect(root.textContent).toContain('Scans & scraping');
    expect(root.textContent).toContain('New library');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(null, root));
    const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () =>
      render(
        <RuntimeContext value={runtime}>
          <QueryClientProvider client={client2}>
            <MemoryRouter initialEntries={['/media/video/settings/tasks']}>
              <Routes>
                <Route path="/media/:channel/settings/tasks" element={<MediaTasksPage />} />
              </Routes>
            </MemoryRouter>
          </QueryClientProvider>
        </RuntimeContext>,
        root,
      ),
    );
    await vi.waitFor(() => {
      expect(root.textContent).toContain('AI scan');
      expect(root.textContent).toContain('Scan all libraries');
    });
    expect(root.textContent).toContain('Library scans');
    expect(root.textContent).toContain('Scraping');
    expect(CJK.test(root.textContent ?? '')).toBe(false);
  });
});

describe('tasks, folders, metadata, editions and hierarchy in English', () => {
  it('renders ScanJobs, AiScanJobs and ScrapeJobs without Chinese', async () => {
    await setLocalePreference('en');
    const api = {
      request: vi.fn(async (path: string) => {
        if (path === 'metadata/providers')
          return { items: [{ id: 'tmdb', label: 'TMDB', configured: true, kinds: ['movie'] }] };
        if (path.startsWith('scrape-jobs')) return { items: [] };
        return { items: [] };
      }),
      items: vi.fn(async () => ({
        items: [{ id: 'm1', title: 'Alien', kind: 'movie', libraryId: 'lib1', metadata: {}, overrides: {} }],
        total: 1,
      })),
      aiScanBatches: vi.fn(async () => ({ items: [] })),
    } as unknown as MediaApi;

    await act(async () =>
      render(
        <ScanJobs
          jobs={[
            {
              id: 's1',
              libraryId: 'lib1',
              state: 'complete',
              inspected: 1,
              total: 1,
              error: null,
              finishedAt: Date.now(),
            },
          ]}
          libraries={[sampleLibrary]}
          libraryName="Library"
          busy={false}
          onCancel={() => {}}
        />,
        root,
      ),
    );
    expect(root.textContent).toContain('1 file checked');
    expect(root.textContent).toContain('Completed');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <AiScanJobs
          api={api}
          jobs={[
            {
              id: 'ai1',
              libraryId: 'lib1',
              path: '',
              state: 'complete',
              processedPaths: 2,
              totalPaths: 2,
              batchCount: 1,
              resultCount: 1,
              startedAt: Date.now() - 1200,
              finishedAt: Date.now(),
              error: null,
            },
          ]}
          libraries={[sampleLibrary]}
          busy={false}
          onDelete={() => {}}
        />,
        root,
      ),
    );
    expect(root.textContent).toContain('Entire library');
    expect(root.textContent).toContain('1 result');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(<ScrapeJobs api={api} libraries={[sampleLibrary]} navigate={() => {}} />, root));
    await vi.waitFor(() => expect(root.textContent).toContain('Start batch match'));
    expect(root.textContent).toContain('1 item total');
    expect(CJK.test(root.textContent ?? '')).toBe(false);
  });

  it('renders folders, metadata, editions, resources and hierarchy editors without Chinese', async () => {
    await setLocalePreference('en');
    const api = {
      request: vi.fn(async (path: string) => {
        if (path === 'metadata/providers')
          return { items: [{ id: 'tmdb', label: 'TMDB', configured: true, kinds: ['audiobook'] }] };
        if (path.endsWith('/matches')) return { items: [] };
        if (path.startsWith('assets/')) {
          return {
            size: 1024 * 1024 * 12,
            available: true,
            probe: {
              status: 'ready',
              info: { format: 'm4b', duration: 125, streams: [{ index: 0, type: 'audio', codec: 'aac', channels: 2 }] },
            },
          };
        }
        if (path.includes('/folders')) return { path: '', items: [], total: 0 };
        return { items: [], total: 0 };
      }),
      items: vi.fn(async () => ({ items: [], total: 0 })),
    } as unknown as MediaApi;

    await act(async () => render(<MetadataSources item={sampleDetail} />, root));
    expect(root.textContent).toContain('Sources:');
    expect(root.textContent).toContain('Manual edit');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(<MetadataEditor api={api} item={sampleDetail} onUpdated={() => {}} />, root));
    expect(root.textContent).toContain('Edit metadata');
    expect(root.textContent).toContain('Revert manual edit');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(<MetadataMatcher api={api} item={sampleDetail} onUpdated={() => {}} layout="page" />, root),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('Search candidates'));
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <MediaMetadataPage api={api} item={sampleDetail} initialView="edit" onUpdated={() => {}} onBack={() => {}} />,
        root,
      ),
    );
    expect(root.textContent).toContain('Online match');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <EditionDetails
          api={api}
          item={sampleDetail}
          edition={sampleEdition}
          busy={false}
          onPlay={() => {}}
          onQueue={() => {}}
          onUpdated={() => {}}
          onAssigned={() => {}}
          onRename={() => {}}
        />,
        root,
      ),
    );
    expect(root.textContent).toContain('2 parts · 1 available');
    expect(root.textContent).toContain('1 part is missing');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(<EditionOrder api={api} edition={sampleEdition} onUpdated={() => {}} />, root));
    expect(root.textContent).toContain('Save chapter order');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(<EditionOrganizer api={api} item={sampleDetail} edition={sampleEdition} onUpdated={() => {}} />, root),
    );
    expect(root.textContent).toContain('Split into new edition');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(<EditionAssignment api={api} item={sampleDetail} edition={sampleEdition} onAssigned={() => {}} />, root),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('Move “Standard” to another item'));
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(<MissingEdition label="Standard" busy={false} onRefresh={() => {}} />, root));
    expect(root.textContent).toContain('This edition’s files are missing');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () => render(<ResourceInfo api={api} assetId="a1" expanded />, root));
    await vi.waitFor(() => expect(root.textContent).toContain('2m 5s'));
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <ResourcePanel api={api} summary="1 file" assets={[{ id: 'a1', title: 'Chapter 1' }]} openPanel="files" />,
        root,
      ),
    );
    expect(root.textContent).toContain('Resource info');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    await act(async () =>
      render(
        <MediaFolders
          api={api}
          libraryId="lib1"
          video
          admin
          onPlay={async () => {}}
          onQueue={async () => {}}
          onDetail={() => {}}
        />,
        root,
      ),
    );
    await vi.waitFor(() => expect(root.textContent).toContain('Library root'));
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    const episode: Detail = { ...sampleDetail, kind: 'episode', ordinal: 1 };
    await act(async () => render(<VideoHierarchyEditor api={api} item={episode} onUpdated={() => {}} />, root));
    expect(root.textContent).toContain('Change season & episode number');
    expect(CJK.test(root.textContent ?? '')).toBe(false);

    const track: Detail = { ...sampleDetail, kind: 'track' };
    await act(async () => render(<MusicParentEditor api={api} item={track} onUpdated={() => {}} />, root));
    expect(root.textContent).toContain('Change album');
    expect(CJK.test(root.textContent ?? '')).toBe(false);
  });
});
