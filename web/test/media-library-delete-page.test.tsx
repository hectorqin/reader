// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { MediaLibraryEditPage } from '../src/features/media/pages/MediaLibraryEditorPages.tsx';
import type { Library } from '../src/features/media/api/media-api.ts';

const root = document.createElement('div');
document.body.append(root);
const library: Library = { id: 'lib', name: '影视', kind: 'video', access: 'all' };

afterEach(() => {
  act(() => render(null, root));
  useAuthStore.setState({ session: null, verifiedUser: null });
});

function ListProbe({ client }: { client: QueryClient }) {
  const location = useLocation();
  const cached = client.getQueryData<{ items: Library[] }>(['media', 'scope', 'libraries']);
  return (
    <p data-list>
      {location.pathname}:{cached?.items.map((item) => item.name).join(',') ?? 'none'}
    </p>
  );
}

const button = (label: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label);

it('returns to the library list after deleting and re-fetches the libraries', async () => {
  useAuthStore.setState({ verifiedUser: { role: 'admin' } as never });
  let remaining = [library];
  const libraries = vi.fn(async () => ({ items: remaining }));
  const request = vi.fn(async (path: string, method = 'GET') => {
    if (method === 'DELETE') {
      remaining = [];
      return undefined;
    }
    if (path.endsWith('/configuration')) return { ...library, storage: 'local', root: '/media/影视', userIds: [] };
    throw new Error('unexpected ' + method + ' ' + path);
  });
  const runtime = { mediaApi: { preferenceScope: () => 'scope', libraries, request } } as never;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    render(
      <RuntimeContext.Provider value={runtime}>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/media/video/settings/libraries/lib/edit']}>
            <Routes>
              <Route path="/media/:channel/settings/libraries/:libraryId/edit" element={<MediaLibraryEditPage />} />
              <Route path="/media/:channel/settings/libraries" element={<ListProbe client={client} />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </RuntimeContext.Provider>,
      root,
    ),
  );
  await vi.waitFor(() => expect(button('删除媒体库', root)).toBeDefined());
  await act(async () => button('删除媒体库', root)!.click());
  const dialog = document.querySelector('[role=alertdialog]')!;
  await act(async () => button('删除媒体库', dialog)!.click());
  expect(request).toHaveBeenCalledWith('libraries/lib', 'DELETE', undefined, expect.any(AbortSignal));
  await vi.waitFor(() =>
    expect(root.querySelector('[data-list]')?.textContent).toBe('/media/video/settings/libraries:'),
  );
  // The list was fetched again after the deletion, not only edited in the cache.
  await vi.waitFor(() => expect(libraries.mock.calls.length).toBeGreaterThanOrEqual(2));
  expect(root.textContent).not.toContain('媒体库不存在');
});
