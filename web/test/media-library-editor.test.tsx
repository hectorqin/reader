import { render } from '../src/shared/ui/render-root.ts';
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act } from 'react';

import { MediaLibraryEditor } from '../src/features/media/components/library-editor.tsx';
import type { Library, MediaApi } from '../src/features/media/api/media-api.ts';

const root = document.createElement('div');
document.body.append(root);
const library: Library = { id: 'lib', name: '音乐', kind: 'music', access: 'restricted' };
const config = { ...library, storage: 'local', root: '/media/长目录/音乐', userIds: [] };
afterEach(() => act(() => render(null, root)));
const button = (label: string) => [...root.querySelectorAll('button')].find((item) => item.textContent === label)!;

it('keeps saving disabled until configuration is read and retries only the read', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('网络中断')).mockResolvedValue(config);
  const api = { request } as unknown as MediaApi;
  await act(async () =>
    render(<MediaLibraryEditor api={api} library={library} onSaved={() => {}} onCancel={() => {}} />, root),
  );
  expect(button('保存修改').disabled).toBe(true);
  await vi.waitFor(() => expect(root.querySelector('[role=alert]')?.textContent).toContain('网络中断'));
  await act(async () => button('重试读取配置').click());
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('input[name=root]')?.value).toBe(config.root));
  expect(button('保存修改').disabled).toBe(false);
  expect(request.mock.calls.map((call) => call[1])).toEqual(['GET', 'GET']);
});

it('sends only the new name and keeps it available after a failed save', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(config)
    .mockRejectedValueOnce(new Error('保存失败'))
    .mockResolvedValue({ ...library, name: '改名' });
  const saved = vi.fn();
  await act(async () =>
    render(
      <MediaLibraryEditor
        api={{ request } as unknown as MediaApi}
        library={library}
        onSaved={saved}
        onCancel={() => {}}
      />,
      root,
    ),
  );
  await vi.waitFor(() => expect(button('保存修改').disabled).toBe(false));
  await act(async () => {
    const input = root.querySelector('input')!;
    input.value = ' 改名 ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('保存修改').click());
  expect(root.querySelector('input')?.value).toBe(' 改名 ');
  expect(saved).not.toHaveBeenCalled();
  await act(async () => button('保存修改').click());
  expect(request).toHaveBeenLastCalledWith('libraries/lib', 'PATCH', { name: '改名' }, expect.any(AbortSignal));
  expect(saved).toHaveBeenCalledWith({ ...library, name: '改名' }, false);
});

it('aborts a pending save and ignores its result after leaving the panel', async () => {
  let finish!: (value: Library) => void;
  const request = vi
    .fn()
    .mockResolvedValueOnce(config)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const saved = vi.fn();
  await act(async () =>
    render(
      <MediaLibraryEditor
        api={{ request } as unknown as MediaApi}
        library={library}
        onSaved={saved}
        onCancel={() => {}}
      />,
      root,
    ),
  );
  await vi.waitFor(() => expect(button('保存修改').disabled).toBe(false));
  await act(async () => button('保存修改').click());
  const signal = request.mock.calls[1]![3] as AbortSignal;
  act(() => render(null, root));
  expect(signal.aborted).toBe(true);
  await act(async () => finish(library));
  expect(saved).not.toHaveBeenCalled();
});

it('keeps saved OpenList credentials private and replaces only the entered token', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({
      ...config,
      storage: 'openlist',
      openlist: { baseUrl: 'https://openlist.example.com', hasToken: true, hasPassword: true },
    })
    .mockResolvedValue({ ...library, storage: 'openlist' });
  await act(async () =>
    render(
      <MediaLibraryEditor
        api={{ request } as unknown as MediaApi}
        library={library}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
      root,
    ),
  );
  await vi.waitFor(() => expect(root.querySelector('input[name=token]')).not.toBeNull());
  expect(root.querySelector<HTMLInputElement>('input[name=token]')!.value).toBe('');
  expect(root.querySelector<HTMLInputElement>('input[name=password]')!.value).toBe('');
  await act(async () => {
    const token = root.querySelector<HTMLInputElement>('input[name=token]')!;
    token.value = 'replacement-token';
    token.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('保存修改').click());
  expect(request).toHaveBeenLastCalledWith(
    'libraries/lib',
    'PATCH',
    { name: '音乐', openlist: { token: 'replacement-token' } },
    expect.any(AbortSignal),
  );
});

const type = async (selector: string, value: string) =>
  act(async () => {
    const input = root.querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const sheetButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role=alertdialog] button')].find(
    (item) => item.textContent === label,
  );

it('confirms a new directory before saving it and reports the rescan', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(config)
    .mockResolvedValue({ ...library, scan: { id: 'job' } });
  const saved = vi.fn();
  await act(async () =>
    render(
      <MediaLibraryEditor
        api={{ request } as unknown as MediaApi}
        library={library}
        onSaved={saved}
        onCancel={() => {}}
      />,
      root,
    ),
  );
  await vi.waitFor(() => expect(button('保存修改').disabled).toBe(false));
  await type('input[name=root]', ' /media/新目录 ');
  await act(async () => button('保存修改').click());
  // Nothing is sent until the rescan is confirmed; cancelling keeps the edit.
  expect(request).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role=alertdialog]')?.textContent).toContain('磁盘上的文件不会被移动或删除');
  await act(async () => sheetButton('继续编辑')!.click());
  expect(request).toHaveBeenCalledTimes(1);
  expect(root.querySelector<HTMLInputElement>('input[name=root]')!.value).toBe(' /media/新目录 ');
  await act(async () => button('保存修改').click());
  await act(async () => sheetButton('保存并重新扫描')!.click());
  expect(request).toHaveBeenLastCalledWith(
    'libraries/lib',
    'PATCH',
    { name: '音乐', root: '/media/新目录' },
    expect.any(AbortSignal),
  );
  await vi.waitFor(() => expect(saved).toHaveBeenCalledWith({ ...library, scan: { id: 'job' } }, true));
});

it('deletes the library only after confirmation and keeps the editor on failure', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(config)
    .mockRejectedValueOnce(new Error('媒体库正在修改，请稍后重试'))
    .mockResolvedValue(undefined);
  const deleted = vi.fn();
  await act(async () =>
    render(
      <MediaLibraryEditor
        api={{ request } as unknown as MediaApi}
        library={library}
        onSaved={() => {}}
        onCancel={() => {}}
        onDeleted={deleted}
      />,
      root,
    ),
  );
  await vi.waitFor(() => expect(button('删除媒体库')).toBeDefined());
  await act(async () => button('删除媒体库').click());
  const dialog = document.querySelector('[role=alertdialog]')!;
  expect(dialog.textContent).toContain('不会删除磁盘或 OpenList 上的任何文件');
  await act(async () => sheetButton('取消')!.click());
  expect(document.querySelector('[role=alertdialog]')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);

  await act(async () => button('删除媒体库').click());
  await act(async () => sheetButton('删除媒体库')!.click());
  await vi.waitFor(() => expect(root.querySelector('[role=alert]')?.textContent).toContain('媒体库正在修改'));
  expect(deleted).not.toHaveBeenCalled();

  await act(async () => button('删除媒体库').click());
  await act(async () => sheetButton('删除媒体库')!.click());
  expect(request).toHaveBeenLastCalledWith('libraries/lib', 'DELETE', undefined, expect.any(AbortSignal));
  await vi.waitFor(() => expect(deleted).toHaveBeenCalledTimes(1));
});

it('offers deletion only where the page can handle it', async () => {
  const request = vi.fn().mockResolvedValue(config);
  await act(async () =>
    render(
      <MediaLibraryEditor
        api={{ request } as unknown as MediaApi}
        library={library}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
      root,
    ),
  );
  await vi.waitFor(() => expect(button('保存修改').disabled).toBe(false));
  expect(button('删除媒体库')).toBeUndefined();
});
