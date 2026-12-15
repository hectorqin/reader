import { FolderPicker, loadFolderChoices } from '../components/FolderPicker.tsx';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import { Callout, Icon } from '../../../ui/toolkit.tsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { LIBRARY_PATH } from '../../../shared/library-link.ts';
import { useCallback, useEffect, useState } from 'react';
import type { BrowseEntry } from '../../../api/types.ts';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { DialogView, type Dialog } from '../../../ui/dialog.tsx';
import { formatBytes } from '../../../lib/format.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { Pager } from '../../../ui/pager.tsx';
import { formatApiError, t, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';
import { zhCN } from '../../../shared/i18n/locales/zh-CN/index.ts';

/** A relative time for recent moments, a calendar date (YYYY-MM-DD) after a week. */
export function formatModified(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return t('library.files.justNow');
  if (diff < 3_600_000) return t('library.files.minutesAgo', { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t('library.files.hoursAgo', { count: Math.floor(diff / 3_600_000) });
  if (diff < 7 * 86_400_000) return t('library.files.daysAgo', { count: Math.floor(diff / 86_400_000) });
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const SKIP_REASONS = [
  'library.upload.reason.unsupported',
  'library.upload.reason.exists',
  'library.upload.reason.entryTooLarge',
  'library.upload.reason.tooDeep',
  'library.upload.reason.unzipFailed',
] as const satisfies MessageKey[];

/**
 * An upload skip reason in the interface language. The server words them in Chinese
 * (server/src/services/uploads.ts); the known ones are matched against the zh-CN
 * dictionary, and anything else is shown as the server said it.
 */
export function localizeSkipReason(reason: string): string {
  const known = SKIP_REASONS.find((key) => zhCN[key] === reason);
  if (known) return t(known);
  const [prefix, suffix] = zhCN['library.upload.reason.unzipFailedCode'].split('{code}') as [string, string];
  if (reason.startsWith(prefix) && reason.endsWith(suffix) && reason.length > prefix.length + suffix.length)
    return t('library.upload.reason.unzipFailedCode', {
      code: reason.slice(prefix.length, -suffix.length || undefined),
    });
  return reason;
}

function CollectionHeader({
  title,
  subtitle,
  backTo,
  actions,
  className,
  footer,
}: {
  title: string;
  subtitle: string;
  backTo?: string;
  actions?: React.ReactNode;
  className?: string;
  footer?: React.ReactNode;
}) {
  return (
    <header className={'collection-header' + (className ? ` ${className}` : '')}>
      <div className="collection-heading">
        {backTo && (
          <Link
            to={backTo}
            className="icon-button"
            aria-label={t('common.action.back')}
            title={t('common.action.back')}
          >
            <Icon name="chevron-left" />
          </Link>
        )}
        <div className="collection-heading-text">
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
      </div>
      {actions && (
        <nav className="collection-links" aria-label={t('library.files.pageActions')}>
          {actions}
        </nav>
      )}
      {footer}
    </header>
  );
}

function entryMeta(entry: BrowseEntry): React.ReactNode[] {
  const result: React.ReactNode[] = [];
  if (entry.type === 'file') {
    if (entry.size > 0) result.push(<span key="size">{formatBytes(entry.size)}</span>);
    if (entry.mtime > 0) result.push(<span key="mtime">{formatModified(entry.mtime)}</span>);
  }
  if (entry.scanned)
    result.push(
      <span className="manager-badge" key="book">
        {t('library.files.badge.book')}
      </span>,
    );
  if (entry.hiddenByRule)
    result.push(
      <span className="manager-badge warn" key="hidden">
        {t('library.files.badge.ignored')}
      </span>,
    );
  if (entry.shelfState === 'off')
    result.push(
      <span className="manager-badge off" key="shelf">
        {t('library.files.badge.offShelf')}
      </span>,
    );
  if (entry.type === 'file' && entry.ext && !entry.scanned) result.push(<span key="ext">{entry.ext}</span>);
  return result;
}

/** What an upload did, skips and their reason included (ui.md §3.4.4). */
const describeUpload = (result: { uploaded: unknown[]; skipped: Array<{ reason: string }> }) => ({
  text:
    t('library.files.uploaded', { count: result.uploaded.length }) +
    (result.skipped.length
      ? t('library.files.uploadSkipped', {
          count: result.skipped.length,
          reason: localizeSkipReason(result.skipped[0]!.reason),
        })
      : ''),
  error: result.uploaded.length === 0,
});

const describePaths = (paths: string[]) => {
  const names = paths.map((item) => t('library.files.quotedName', { name: item.split('/').pop() || item }));
  const separator = t('library.files.nameSeparator');
  return names.length <= 3
    ? names.join(separator)
    : t('library.files.namesMore', { names: names.slice(0, 3).join(separator), count: names.length });
};

export function LibraryFilesPage() {
  // The verified role once /auth/me answers, the stored session's until then (or while
  // offline), so an admin reloading the page is not shown a refusal first. The server
  // checks every write regardless. A member following a shared link lands on the library
  // in 发现 (ui.md §3.4.4) instead of an error.
  const { t } = useI18n();
  const role = useAuthStore((state) => (state.verifiedUser ?? state.session?.user)?.role);
  if (!role) return <FloatingNotice message={t('library.files.checkingPermission')} busy />;
  if (role !== 'admin') return <Navigate to={LIBRARY_PATH} replace />;
  return <LibraryFilesAdminPage />;
}

function LibraryFilesAdminPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const path = params.get('path') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const query = useQuery({
    queryKey: ['library-files', runtime.api.baseUrl, path, page],
    queryFn: ({ signal }) => runtime.api.browse(path, page, { signal }),
  });
  // A selection only means something on the listing it was made on: carried into another
  // folder, 删除 would act on files the admin can no longer see.
  useEffect(() => {
    setSelected([]);
  }, [path, page]);
  const go = (next: string, p = 1) =>
    setParams({ ...(next ? { path: next } : {}), ...(p > 1 ? { page: String(p) } : {}) }); // A file change is a change to the library and to every shelf that held the book, so the
  // browsing page and the shelf must not keep showing what they cached before it.
  const refresh = () =>
    Promise.all(['library-files', 'search', 'shelf'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  // Each action says what it did (ui.md §4), not a generic 操作已完成.
  const mutate = async <T,>(action: () => Promise<T>, describe: (result: T) => { text: string; error?: boolean }) => {
    setFeedback(null);
    try {
      const result = await action();
      setSelected([]);
      await refresh();
      setFeedback(describe(result));
    } catch (reason) {
      setFeedback({ text: formatApiError(reason), error: true });
    }
  };
  const prompt = (title: string, value = '') =>
    new Promise<string | null>((resolve) => setDialog({ kind: 'prompt', title, value, resolve }));
  const confirm = (title: string, body: string) =>
    new Promise<boolean>((resolve) => setDialog({ kind: 'confirm', title, body, resolve }));
  const rename = async (entry: BrowseEntry) => {
    const name = (await prompt(t('library.files.rename'), entry.name))?.trim();
    if (name && name !== entry.name)
      await mutate(
        () => runtime.api.browseRename(entry.path, name),
        () => ({ text: t('library.files.renamed', { name }) }),
      );
  };
  const mkdir = async () => {
    const name = (await prompt(t('library.files.newFolder')))?.trim();
    if (name)
      await mutate(
        () => runtime.api.browseMkdir(path, name),
        () => ({ text: t('library.files.created', { name }) }),
      );
  };
  // The destination is picked by walking the library (FolderPicker), not typed as a path.
  const [moving, setMoving] = useState<string[] | null>(null);
  const move = (paths = selected) => {
    if (paths.length) setMoving(paths);
  };
  const moveTo = (paths: string[], target: string) => {
    setMoving(null);
    void mutate(
      () => runtime.api.browseMove(paths, target),
      (result) => ({
        text: t('library.files.moved', { count: result.moved, target: result.target || t('library.title') }),
      }),
    );
  };
  const loadFolders = useCallback(
    (folder: string, signal: AbortSignal) =>
      loadFolderChoices((p, n, options) => runtime.api.browse(p, n, options), folder, signal),
    [runtime],
  );
  const remove = async (paths = selected) => {
    if (
      paths.length &&
      (await confirm(
        paths.length === 1 ? t('library.files.delete') : t('library.files.deleteMany', { count: paths.length }),
        t('library.files.deleteBody', { names: describePaths(paths) }),
      ))
    )
      await mutate(
        () => runtime.api.browseDelete(paths),
        (result) => ({ text: t('library.files.deleted', { count: result.removed }) }),
      );
  };
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / 200)) : 1;
  useEffect(() => {
    if (query.data && page > pages)
      setParams({ ...(path ? { path } : {}), ...(pages > 1 ? { page: String(pages) } : {}) }, { replace: true });
  });
  const crumbs = (
    <div className="manager-crumbs">
      {(query.data?.crumbs ?? [{ name: t('library.title'), path: '' }]).map((crumb, index, all) => (
        <span key={`${crumb.path}-${index}`}>
          {index > 0 && <span className="manager-crumb-sep">/</span>}
          <button
            type="button"
            className="manager-crumb"
            aria-current={index === all.length - 1 ? 'location' : undefined}
            onClick={() => go(crumb.path)}
          >
            {crumb.name}
          </button>
        </span>
      ))}
    </div>
  );
  return (
    <div className="library-screen library-files-screen">
      <CollectionHeader
        className="file-manager-header"
        title={t('nav.title.files')}
        subtitle={t('library.files.subtitle')}
        backTo={LIBRARY_PATH}
        actions={
          <>
            <label className={'button collection-link' + (!query.data?.writable ? ' is-disabled' : '')}>
              <Icon name="upload" size={18} />
              <span>{t('library.files.upload')}</span>
              <input
                hidden
                type="file"
                multiple
                disabled={!query.data?.writable}
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  if (files.length) void mutate(() => runtime.api.upload(files, path, 'rename'), describeUpload);
                  event.currentTarget.value = '';
                }}
              />
            </label>
            <button type="button" className="button collection-link" disabled={!query.data?.writable} onClick={mkdir}>
              <Icon name="plus" size={18} />
              <span>{t('library.files.newFolder')}</span>
            </button>
          </>
        }
        footer={crumbs}
      />
      <main className="manager-body">
        {selected.length > 0 && (
          <div className="manager-actions">
            <span className="manager-selected-count">
              {t('library.files.selectedCount', { count: selected.length })}
            </span>
            <button type="button" className="button" onClick={() => void move()}>
              {t('library.files.move')}
            </button>
            <button type="button" className="button danger" onClick={() => void remove()}>
              {t('library.files.delete')}
            </button>
            <button type="button" className="button" onClick={() => setSelected([])}>
              {t('library.files.clearSelection')}
            </button>
          </div>
        )}
        <FloatingNotice message={feedback?.text ?? ''} error={!!feedback?.error} kind="success" />
        {query.isPending && <FloatingNotice message={t('library.files.loading')} busy />}
        {query.error && (
          <Callout
            tone="error"
            title={t('library.files.loadFailed')}
            action={{ label: t('common.action.retry'), onClick: () => void query.refetch() }}
          >
            {formatApiError(query.error)}
          </Callout>
        )}
        {query.data && (
          <div className={'manager-list' + (selected.length ? ' selection-mode' : '')}>
            {query.data.entries.length === 0 ? (
              <div className="empty-state collection-empty">
                <Icon name="folder" className="empty-glyph" />
                <p>{t('library.files.empty.title')}</p>
                <p className="muted">
                  {query.data.writable ? t('library.files.empty.writable') : t('library.files.empty.readOnly')}
                </p>
              </div>
            ) : (
              query.data.entries.map((entry) => {
                const checked = selected.includes(entry.path);
                return (
                  <div
                    className="manager-row"
                    data-type={entry.type}
                    data-selected={checked ? 'true' : undefined}
                    key={entry.path}
                  >
                    <button
                      type="button"
                      className="manager-check"
                      role="checkbox"
                      aria-label={t('library.files.selectEntry', { name: entry.name })}
                      aria-checked={checked}
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelected((items) =>
                          items.includes(entry.path)
                            ? items.filter((item) => item !== entry.path)
                            : [...items, entry.path],
                        );
                      }}
                    />
                    <div className="manager-name">
                      <span className="manager-icon">
                        {entry.type === 'dir' ? <Icon name="folder" size={20} /> : <Icon name="file-text" size={20} />}
                      </span>
                      <span className="manager-label">
                        {entry.type === 'dir' ? (
                          <button type="button" className="manager-crumb" onClick={() => go(entry.path)}>
                            {entry.name}
                          </button>
                        ) : (
                          entry.name
                        )}
                      </span>
                    </div>
                    <div className="manager-meta muted">{entryMeta(entry)}</div>
                    <ActionMenu
                      className="manager-more"
                      label={t('library.files.entryActions', { name: entry.name })}
                      title={entry.name}
                      items={[
                        {
                          label: t('library.files.rename'),
                          disabled: !query.data.writable,
                          onSelect: () => void rename(entry),
                        },
                        { label: t('library.files.select'), onSelect: () => setSelected([entry.path]) },
                        {
                          label: t('library.files.moveMenu'),
                          disabled: !query.data.writable,
                          onSelect: () => void move([entry.path]),
                        },
                        {
                          label: t('library.files.delete'),
                          danger: true,
                          disabled: !query.data.writable,
                          onSelect: () => void remove([entry.path]),
                        },
                      ]}
                    />
                  </div>
                );
              })
            )}
          </div>
        )}
        {query.data && (
          <div className="manager-status muted">
            {[
              t('library.files.folderCount', { count: query.data.dirs }),
              t('library.files.fileCount', { count: query.data.files }),
              formatBytes(query.data.size),
            ].join(' · ')}
          </div>
        )}
        {pages > 1 && (
          <Pager
            className="manager-pager"
            page={Math.min(page, pages)}
            pageCount={pages}
            busy={query.isFetching}
            onGo={(next) => go(path, next)}
          />
        )}
      </main>
      {moving && (
        <FolderPicker
          moving={moving}
          from={path}
          load={loadFolders}
          onPick={(target) => moveTo(moving, target)}
          onClose={() => setMoving(null)}
        />
      )}
      {dialog && (
        <DialogView
          dialog={dialog}
          destructive={t('library.files.delete')}
          onClose={(answer) => {
            const current = dialog;
            setDialog(null);
            current.resolve(answer as never);
          }}
        />
      )}
    </div>
  );
}
