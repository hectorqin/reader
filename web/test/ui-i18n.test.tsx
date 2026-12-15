// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../src/shared/ui/render-root.ts';
import { initI18n, setLocalePreference } from '../src/shared/i18n/index.ts';
import { DialogView } from '../src/ui/dialog.tsx';
import { ConfirmSheet } from '../src/ui/sheet.tsx';
import { DENSITY_LABELS, SHELF_SORTS, ShelfSettingsSheet } from '../src/ui/shelf-settings.tsx';
import { OpdsAccess } from '../src/ui/opds-access.tsx';
import { McpAccess } from '../src/ui/mcp-access.tsx';
import { BusinessSettings } from '../src/ui/business-settings.tsx';
import { Pager } from '../src/ui/pager.tsx';
import { CatalogFeedback } from '../src/ui/catalog-feedback.tsx';
import { UserManagement } from '../src/ui/system-settings.tsx';
import { dismissAllNotices, notify } from '../src/ui/notifications.ts';
import { DEFAULT_APP_SETTINGS } from '../src/store/settings.ts';

const root = document.createElement('div');
document.body.append(root);

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const paint = async (node: ReactNode) => {
  await act(async () => render(node, root));
  await settle();
};
const switchTo = async (locale: 'en' | 'zh-CN') => {
  await act(async () => {
    await setLocalePreference(locale);
  });
  await settle();
};
const buttons = () => [...root.querySelectorAll('button')].map((button) => button.textContent?.trim());
const labels = (selector: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].map((node) => node.getAttribute('aria-label'));

beforeEach(async () => {
  await setLocalePreference('en');
});

afterEach(async () => {
  act(() => render(null, root));
  dismissAllNotices();
  localStorage.clear();
  await initI18n();
});

describe('shared sheets and dialogs', () => {
  it('words a prompt dialog in English and re-words it on a switch', async () => {
    await paint(
      <DialogView
        dialog={{ kind: 'prompt', title: 'Rename', value: 'a.epub', resolve() {} }}
        destructive="Delete"
        onClose={() => {}}
      />,
    );
    expect(buttons()).toEqual(expect.arrayContaining(['Cancel', 'OK']));
    expect(labels('.sheet-close')).toEqual(['Close']);
    await switchTo('zh-CN');
    expect(buttons()).toEqual(expect.arrayContaining(['取消', '确定']));
    expect(labels('.sheet-close')).toEqual(['关闭']);
  });

  it('gives a confirmation sheet English defaults', async () => {
    await paint(<ConfirmSheet text="Sure?" onConfirm={() => {}} onCancel={() => {}} />);
    expect(root.querySelector('h2')?.textContent).toBe('Confirm');
    expect(buttons()).toEqual(expect.arrayContaining(['Cancel', 'Confirm']));
    await switchTo('zh-CN');
    expect(root.querySelector('h2')?.textContent).toBe('确认操作');
    expect(buttons()).toEqual(expect.arrayContaining(['取消', '确认']));
  });

  it('names the pager controls in the interface language', async () => {
    await paint(<Pager page={2} pageCount={3} busy={false} onGo={() => {}} className="shelf-pager" />);
    expect(root.querySelector('nav')?.getAttribute('aria-label')).toBe('Pages');
    expect(labels('button')).toEqual(['Previous page', 'Page 1', 'Page 2', 'Page 3', 'Next page']);
    await switchTo('zh-CN');
    expect(labels('button')).toEqual(['上一页', '第 1 页', '第 2 页', '第 3 页', '下一页']);
  });

  it('counts catalog results with English plurals', async () => {
    const page = { items: [{}], errors: [{ source: 'OPDS', message: 'down', code: 'X' }] } as never;
    await paint(<CatalogFeedback page={page} merged />);
    expect(root.querySelector('.catalog-summary strong')?.textContent).toBe('Found 1 book');
    expect(root.querySelector('.catalog-summary span')?.textContent).toBe('1 source did not finish');
    await paint(<CatalogFeedback page={page} count={3} />);
    expect(root.querySelector('.catalog-summary strong')?.textContent).toBe('3 books on this page');
    await switchTo('zh-CN');
    expect(root.querySelector('.catalog-summary strong')?.textContent).toBe('本页 3 本书');
  });

  it('re-words notification region and dismiss labels on a language switch', async () => {
    notify('Saved', { kind: 'info', duration: 0 });
    const region = document.querySelector<HTMLElement>('.notyf');
    const dismiss = region?.querySelector<HTMLButtonElement>('button');
    expect(region?.getAttribute('aria-label')).toBe('Notifications');
    expect(dismiss?.getAttribute('aria-label')).toBe('Dismiss');
    await switchTo('zh-CN');
    expect(region?.getAttribute('aria-label')).toBe('全局消息提示');
    expect(dismiss?.getAttribute('aria-label')).toBe('关闭提示');
  });
});

describe('shelf settings', () => {
  it('words the shared sort and density lists in the current language', async () => {
    expect(SHELF_SORTS.map((option) => option.label)).toEqual(['Recent', 'Added', 'Title', 'Author']);
    expect(DENSITY_LABELS.cozy).toBe('Standard');
    await setLocalePreference('zh-CN');
    expect(SHELF_SORTS.map((option) => option.label)).toEqual(['最近阅读', '最近入库', '书名', '作者']);
    expect(DENSITY_LABELS.cozy).toBe('适中');
  });

  it('draws the sheet in English and switches in place', async () => {
    await paint(
      <ShelfSettingsSheet
        settings={{ ...DEFAULT_APP_SETTINGS }}
        onPatch={() => {}}
        onClose={() => {}}
        onOpenExternalReader={() => {}}
      />,
    );
    expect(root.querySelector('h2')?.textContent).toBe('Shelf settings');
    expect(root.textContent).toContain('Show reading progress');
    expect(buttons()).toEqual(expect.arrayContaining(['Recent', 'Connect external readers']));
    await switchTo('zh-CN');
    expect(root.querySelector('h2')?.textContent).toBe('书架设置');
    expect(buttons()).toEqual(expect.arrayContaining(['最近阅读', '连接外部阅读器']));
  });
});

describe('external connections', () => {
  const expiresAt = Date.UTC(2027, 0, 15, 12);

  it('words OPDS credentials in English and switches in place', async () => {
    const api = {
      baseUrl: 'https://books.example',
      opdsCredentials: vi.fn(async () => ({
        credentials: [{ id: 'c1', name: 'Kobo', expiresAt }],
        catalogUrl: '/opds',
      })),
    };
    await paint(<OpdsAccess api={api as never} onSignedOut={() => {}} />);
    expect(root.textContent).toContain('Catalog URL');
    expect(root.querySelector('small')?.textContent).toMatch(/^Expires Jan 15, 2027$/);
    expect(buttons()).toEqual(expect.arrayContaining(['Create OPDS credential', 'Revoke Kobo']));
    await switchTo('zh-CN');
    expect(root.textContent).toContain('目录地址');
    expect(buttons()).toEqual(expect.arrayContaining(['创建 OPDS 凭据', '撤销 Kobo']));
  });

  it('words MCP access and a new token in English', async () => {
    const api = {
      baseUrl: 'https://books.example',
      mcpCredentials: vi.fn(async () => ({
        credentials: [{ id: 'm1', name: 'Cursor', scope: 'write', expiresAt }],
        endpointUrl: '/mcp',
      })),
      createMcpCredential: vi.fn(async () => ({ id: 'm2', token: 'secret', scope: 'read' })),
    };
    await paint(<McpAccess api={api as never} onSignedOut={() => {}} />);
    expect(root.querySelector('small')?.textContent).toBe('read-write · expires Jan 15, 2027');
    const input = root.querySelector<HTMLInputElement>('input[maxlength="80"]')!;
    expect(input.placeholder).toBe('e.g. Cursor / Claude Code');
    await act(async () => {
      input.value = 'Claude';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => root.querySelector<HTMLFormElement>('form')!.requestSubmit());
    await settle();
    expect(api.createMcpCredential).toHaveBeenCalledWith('Claude', 'read');
    expect(root.textContent).toContain('Bearer token (read-only)');
    expect(buttons()).toContain('Copy configuration JSON');
    await switchTo('zh-CN');
    expect(root.textContent).toContain('Bearer Token（只读）');
    expect(buttons()).toContain('复制配置 JSON');
  });
});

describe('administration', () => {
  it('words service settings in English and switches in place', async () => {
    const view = {
      group: 'tmdb',
      label: 'TMDB',
      revision: 1,
      values: { token: '' },
      secrets: { token: true },
      fields: [{ key: 'token', label: 'Token', type: 'password' }],
    };
    const api = {
      businessSettingsRequest: vi.fn(async () => ({ groups: [view] })),
      businessTtsPreview: vi.fn(),
    };
    await paint(<BusinessSettings api={api as never} group="tmdb" />);
    await vi.waitFor(() => expect(buttons()).toContain('Save settings'));
    expect(root.querySelector<HTMLInputElement>('[type=password]')?.placeholder).toBe('Saved; leave empty to keep it');
    expect(buttons()).toEqual(expect.arrayContaining(['Clear Token', 'Test connection', 'Reload']));
    await switchTo('zh-CN');
    expect(buttons()).toEqual(expect.arrayContaining(['保存配置', '清除Token', '测试连接', '重新加载']));
  });

  it('counts accounts with English plurals', async () => {
    const user = { id: 'u1', username: 'ada', displayName: 'Ada', role: 'admin', disabled: false };
    const api = {
      adminUsers: vi.fn(async () => ({ users: [user] })),
      currentSession: () => ({ user: { id: 'u1' } }),
    };
    await paint(<UserManagement api={api as never} />);
    await vi.waitFor(() => expect(root.querySelector('p.muted')?.textContent).toBe('1 account'));
    expect(root.textContent).toContain('Administrator · Active');
    expect(root.textContent).toContain('Media: on');
    await switchTo('zh-CN');
    expect(root.querySelector('p.muted')?.textContent).toBe('共 1 个账号');
    expect(root.textContent).toContain('管理员 · 正常');
  });
});
