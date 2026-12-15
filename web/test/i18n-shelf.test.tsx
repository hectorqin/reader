// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '../src/shared/ui/render-root.ts';
import { RuntimeContext } from '../src/app/providers/runtime-context.tsx';
import { useAuthStore } from '../src/shared/stores/auth.store.ts';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';

/** 书架 in English (docs/i18n.md §5, batch 1): the page's own text, sort chips, ⋯ menu and remove dialog. */
const book = { id: 'b1', title: 'Night Ferry', author: 'A', coverUrl: null, format: 'epub', readingState: 'reading' };
vi.mock('../src/features/shelf/queries/shelf.queries.ts', () => ({
  useShelf: () => ({ data: { items: [book], total: 1, pageSize: 60 }, isPending: false, error: null }),
  useShelfGroups: () => ({ data: undefined, isPending: false, error: null }),
}));
const { ShelfPage } = await import('../src/features/shelf/pages/ShelfPage.tsx');

const root = document.createElement('div');
document.body.append(root);
if (typeof ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
const runtime = {
  api: { baseUrl: 'https://reader.example.com', currentSession: () => null, coverBytes: async () => new Uint8Array() },
  offline: { progressFor: () => undefined },
  updateSettings: async () => undefined,
} as never;
const paint = () =>
  act(() =>
    render(
      <RuntimeContext.Provider value={runtime}>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/shelf']}>
            <Routes>
              <Route path="/shelf" element={<ShelfPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </RuntimeContext.Provider>,
      root,
    ),
  );
afterEach(async () => {
  act(() => render(null, root));
  useAuthStore.setState({ session: null, verifiedUser: null });
  await initI18n();
});

it('speaks English on the page, the sort chips, the ⋯ menu and the remove dialog, and switches in place', async () => {
  paint();
  const sorts = () => [...root.querySelectorAll('.shelf-sort button')].map((button) => button.textContent);
  expect(sorts()).toEqual(['最近阅读', '最近入库', '书名', '作者']);
  await act(() => setLocalePreference('en'));
  expect(sorts()).toEqual(['Recent', 'Added', 'Title', 'Author']);
  expect(root.querySelector('.shelf-title')?.textContent).toBe('Shelf');
  expect(root.querySelector('.shelf-count')?.textContent).toBe('1 book');
  expect(root.querySelector('.book-state')?.textContent).toBe('Reading');
  expect([...root.querySelectorAll('.shelf-status button')].map((button) => button.textContent)).toEqual([
    'All',
    'Reading',
    'Want to read',
    'Finished',
  ]);
  expect(root.querySelector('.shelf-head-text')?.textContent).not.toMatch(/[一-鿿]/);
  await act(() => root.querySelector<HTMLButtonElement>('.book-more')!.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role^=menuitem]')];
  expect(options.map((option) => option.textContent)).toEqual([
    'Mark as Want to read',
    'Mark as Finished',
    'Clear status',
    'Remove from shelf',
  ]);
  await act(() => options.at(-1)!.click());
  expect(document.body.textContent).toContain(
    '“Night Ferry” will leave your shelf. The library file is not affected, and you can add it back from the library later.',
  );
});
