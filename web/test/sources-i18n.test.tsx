// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { initI18n, setLocalePreference, t } from '../src/shared/i18n/index.ts';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { useSettingsStore } from '../src/shared/stores/settings.store.ts';
import { DEFAULT_APP_SETTINGS } from '../src/store/settings.ts';
import { SourceExplore, describeScan } from '../src/features/sources/components/SourceExplore.tsx';
import { PluginManager } from '../src/features/sources/components/PluginManager.tsx';
import { SourceBookDetailSheet } from '../src/features/sources/components/SourceBookDetailSheet.tsx';

const root = document.createElement('div');
document.body.append(root);

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const paint = async (runtime: object, node: ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    render(
      <RuntimeContext.Provider value={runtime as never}>
        <QueryClientProvider client={client}>
          <MemoryRouter>{node}</MemoryRouter>
        </QueryClientProvider>
      </RuntimeContext.Provider>,
      root,
    ),
  );
  await settle();
};

const texts = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].map((node) => node.textContent);

beforeEach(async () => {
  await setLocalePreference('en');
});

afterEach(async () => {
  act(() => render(null, root));
  useAuthStore.setState({ session: null, verifiedUser: null });
  useSettingsStore.getState().replace({ ...DEFAULT_APP_SETTINGS });
  localStorage.clear();
  await initI18n();
});

describe('sources in English', () => {
  it('describes a library scan with English plurals', () => {
    const base = {
      scanned: 0,
      added: 0,
      updated: 0,
      unchanged: 0,
      removed: 0,
      failed: 0,
      lastError: null,
      durationMs: 0,
    };
    expect(describeScan(base)).toBe('Library is up to date');
    expect(describeScan({ ...base, added: 2, removed: 1 })).toBe('Library updated: 2 books added, 1 file gone');
    expect(describeScan({ ...base, updated: 1, failed: 3 })).toBe(
      'Library updated: 1 book updated; 3 files couldn’t be read',
    );
  });

  it('labels Discover’s tools and books in English', async () => {
    useAuthStore.setState({
      verifiedUser: { id: 'u', username: 'a', displayName: 'A', role: 'admin', createdAt: 0 } as never,
    });
    const runtime = {
      api: {
        baseUrl: 'https://reader.example.com',
        sourceCatalog: vi.fn(async () => ({
          title: '',
          items: [
            { ref: 'on', title: 'Dune', metadata: { publicationId: 'on' } },
            { ref: 'off', title: 'Solaris', authors: ['Lem'] },
          ],
        })),
        uploadProbe: async () => ({ allowed: true, writable: true }),
        coverBytes: async () => new Uint8Array(),
      },
      updateSettings: async () => {},
    };
    const local = { id: 'lib', pluginId: 'reader.local', sourceType: 'local', name: 'Library', enabled: true };
    await paint(runtime, <SourceExplore sources={[local] as never} />);
    expect(root.querySelector('.explore-trail strong')?.textContent).toBe('Discover');
    expect(root.querySelector('.explore-tools label')?.textContent).toBe('Upload books');
    expect(texts('.explore-layout button')).toEqual(['List', 'Grid']);
    expect(texts('.explore-book small')).toEqual(['Unknown author', 'Lem']);
    expect(texts('.explore-book-actions button')).toEqual(['Details', 'Read', 'Details', 'Add to shelf']);
    await act(async () => {
      await setLocalePreference('zh-CN');
    });
    expect(root.querySelector('.explore-trail strong')?.textContent).toBe('发现');
  });

  it('uses singular and plural forms for the acquired-books hint', () => {
    expect(t('sources.explore.acquiredHint', { count: 1 })).toBe(
      'You’ve acquired 1 book from this source. Read or manage it in the “Acquired” view.',
    );
    expect(t('sources.explore.acquiredHint', { count: 2 })).toBe(
      'You’ve acquired 2 books from this source. Read or manage them in the “Acquired” view.',
    );
  });

  it('manages plugins in English', async () => {
    const runtime = {
      api: {
        baseUrl: 'https://reader.example.com',
        plugins: async () => [
          { pluginId: 'reader.local', name: 'Local', version: '1.0.0', enabled: true, builtin: true },
          { pluginId: 'demo', enabled: false },
        ],
      },
    };
    await paint(runtime, <PluginManager />);
    expect(root.querySelector('.sources-list-heading h2')?.textContent).toBe('Installed plugins 2');
    expect(root.querySelector('.source-add')?.textContent).toBe('Install plugin');
    expect(texts('.source-default-badge')).toEqual(['Built-in']);
    expect(texts('.source-state')).toEqual(['Enabled', 'Disabled']);
    expect(texts('.source-entry-info small')).toEqual(['v1.0.0 · reader.local', 'Unknown version']);
    expect(root.querySelector('.source-entry-actions [aria-label]')?.getAttribute('aria-label')).toBe(
      'Actions for demo',
    );
  });

  it('switches a source result’s detail sheet when the language changes', async () => {
    await paint(
      { api: { baseUrl: 'https://reader.example.com' } },
      <SourceBookDetailSheet
        detail={{ ref: 'r', title: '', authors: ['A', 'B'] } as never}
        pending={false}
        error={null}
        acquiring={false}
        onAcquire={() => {}}
        onClose={() => {}}
      />,
    );
    const sheet = () => document.body.textContent ?? '';
    expect(sheet()).toContain('Book details');
    expect(sheet()).toContain('A, B');
    expect(sheet()).toContain('No description');
    expect(sheet()).toContain('Add to shelf');
    await act(async () => {
      await setLocalePreference('zh-CN');
    });
    expect(sheet()).toContain('书籍详情');
    expect(sheet()).toContain('A、B');
    expect(sheet()).toContain('加入书架');
  });
});
