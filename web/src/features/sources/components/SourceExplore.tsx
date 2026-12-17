import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { describeError } from '../../../api/errors.ts';
import type { SourceAcquiredItem, SourceEntry, SourceInstance, SourcePage } from '../../../api/sources.ts';
import type { LibraryScanResult } from '../../../api/types.ts';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { useSettingsStore } from '../../../shared/stores/settings.store.ts';
import { ActionMenu, type MenuItems } from '../../../ui/action-menu.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { LazyCover } from '../../../ui/lazy-cover.tsx';
import { notify } from '../../../ui/notifications.ts';
import { Pager } from '../../../ui/pager.tsx';
import { SearchableSelect } from '../../../ui/searchable-select.tsx';
import { describeShelfAction, SHELF_ACTION_LABELS } from '../../../ui/shelf-membership.ts';
import { Button, Callout, Icon } from '../../../ui/toolkit.tsx';
import { SourceBookDetailSheet } from './SourceBookDetailSheet.tsx';
import { BookMetadataSheet } from '../../../ui/book-metadata-sheet.tsx';
import { ChangeCoverSheet, type CoverBook } from '../../../ui/change-cover-sheet.tsx';
import { formatApiError, t, useI18n } from '../../../shared/i18n/index.ts';

/** What a scan found, in the words of ui.md §4: what changed, or that nothing did. */
export function describeScan(result: LibraryScanResult): string {
  const parts = [
    result.added && t('sources.scan.added', { count: result.added }),
    result.updated && t('sources.scan.updated', { count: result.updated }),
    result.removed && t('sources.scan.removed', { count: result.removed }),
  ].filter(Boolean);
  const failed = result.failed
    ? `${parts.length ? t('sources.scan.failedSeparator') : ''}${t('sources.scan.failed', { count: result.failed })}`
    : '';
  return parts.length || failed
    ? t('sources.scan.changed', { changes: `${parts.join(t('sources.author.separator'))}${failed}` })
    : t('sources.scan.upToDate');
}

/** One step of the trail: the page a crumb leads back to. */
interface Crumb {
  ref?: string;
  title: string;
}

const coverUrl = (sourceId: string, entry: SourceEntry) =>
  entry.coverRef
    ? `/api/v1/sources/${encodeURIComponent(sourceId)}/cover?entryRef=${encodeURIComponent(entry.ref)}&coverRef=${encodeURIComponent(entry.coverRef)}`
    : null;

/**
 * 发现: walk what a source offers without a keyword.
 *
 * A page is one level: the levels below it (groups, sources, categories) are chips,
 * and the books on it are a list that grows with 加载更多. The trail of levels is a
 * breadcrumb, so going back is a tap on where you were rather than a button a
 * source has to supply.
 */
export function SourceExplore({ sources }: { sources: SourceInstance[] }) {
  const runtime = useRuntime(),
    navigate = useNavigate(),
    queryClient = useQueryClient();
  const { t } = useI18n();
  // The source is part of the address (?source=), so 书库 links land on the local library
  // and a reload stays where it was.
  const [params, setParams] = useSearchParams();
  const sourceId = params.get('source') ?? '';
  const requestedView = params.get('view');
  const setSourceId = (id: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('source', id);
        next.delete('view');
        return next;
      },
      { replace: true },
    );
  const setExploreView = (nextView: 'remote' | 'acquired') =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (nextView === 'remote') next.delete('view');
        else next.set('view', 'acquired');
        return next;
      },
      { replace: true },
    );
  // `local` names the built-in library whatever id an old database gave it.
  const selected =
    sources.find((source) => source.id === sourceId) ??
    (sourceId === 'local' ? sources.find((source) => source.pluginId === 'reader.local') : undefined) ??
    sources.find((source) => source.isDefault) ??
    sources[0];
  const selectedId = selected?.id ?? '';
  const layout = useSettingsStore((state) => state.settings.exploreLayout);
  // The local library is the one source a reader can add files to from here.
  const local = selected?.pluginId === 'reader.local';
  const canBrowse = !selected?.descriptor || selected.descriptor.capabilities.includes('browse');
  const hasAcquiredApi = typeof runtime.api.sourceAcquired === 'function';
  const view: 'remote' | 'acquired' =
    local || !hasAcquiredApi ? 'remote' : !canBrowse || requestedView === 'acquired' ? 'acquired' : 'remote';
  const admin = useAuthStore((state) => state.verifiedUser?.role === 'admin');
  const uploadAccess = useQuery({
    queryKey: ['library-upload', runtime.api.baseUrl],
    queryFn: ({ signal }) => runtime.api.uploadProbe({ signal }),
    enabled: local,
  });
  const [uploading, setUploading] = useState(false);
  const [trail, setTrail] = useState<Crumb[]>([]);
  const [page, setPage] = useState<SourcePage>();
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [detail, setDetail] = useState<SourceEntry | null>(null);
  const [acquired, setAcquired] = useState<Record<string, string>>({});
  const [removedRefs, setRemovedRefs] = useState<Set<string>>(() => new Set());
  const [acquiredPage, setAcquiredPage] = useState(1);
  const [shelfBusyId, setShelfBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SourceAcquiredItem | null>(null);
  const epoch = useRef(0);
  const acquiredQuery = useQuery({
    queryKey: ['source-acquired', runtime.api.baseUrl, selectedId, acquiredPage],
    queryFn: ({ signal }) => runtime.api.sourceAcquired(selectedId, { page: acquiredPage, pageSize: 50 }, { signal }),
    enabled: !!selectedId && !local && hasAcquiredApi,
  });
  const open = async (crumbs: Crumb[], ref?: string) => {
    if (!selectedId || !canBrowse) return;
    const run = ++epoch.current;
    setBusy(true);
    setError('');
    setFilter('');
    try {
      const next = await runtime.api.sourceCatalog(selectedId, ref ? { ref } : {});
      if (epoch.current !== run) return;
      setPage(next);
      setTrail([...crumbs, { ...(ref ? { ref } : {}), title: next.title || '' }]);
    } catch (reason) {
      if (epoch.current === run)
        setError(reason instanceof Error ? formatApiError(reason) : t('sources.explore.loadFailed'));
    } finally {
      if (epoch.current === run) setBusy(false);
    }
  };
  const current = trail.at(-1);
  const upload = async (files: File[]) => {
    setUploading(true);
    setError('');
    try {
      const result = await runtime.api.upload(files, current?.ref ?? '', 'rename');
      notify(
        result.uploaded.length
          ? t('sources.explore.uploaded', { count: result.uploaded.length }) +
              (result.skipped.length ? t('sources.explore.skipped', { count: result.skipped.length }) : '')
          : t('sources.explore.nothingUploaded', {
              reason: result.skipped[0]?.reason ?? t('sources.explore.unsupported'),
            }),
        { kind: result.uploaded.length ? 'success' : 'error' },
      );
      for (const key of ['shelf', 'search', 'library-files']) void queryClient.invalidateQueries({ queryKey: [key] });
      await open(trail.slice(0, -1), current?.ref);
    } catch (reason) {
      setError(reason instanceof Error ? formatApiError(reason) : t('sources.explore.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };
  // 刷新: look at the library again and reload the level being shown. An administrator's
  // refresh scans first, so a file just copied into the books folder turns up here.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    setError('');
    try {
      const result = await runtime.api.refreshLibrary(admin);
      for (const key of ['shelf', 'search', 'library-files']) void queryClient.invalidateQueries({ queryKey: [key] });
      await open(trail.slice(0, -1), current?.ref);
      if (result) notify(describeScan(result), { kind: result.failed ? 'error' : 'success' });
    } catch (reason) {
      setError(reason instanceof Error ? formatApiError(reason) : t('sources.explore.refreshFailed'));
    } finally {
      setRefreshing(false);
    }
  };
  // An administrator edits 书库's books and gives them another cover from here, on the
  // shelf or not: what is changed is the library's, shown to every reader.
  const [editing, setEditing] = useState<string | null>(null);
  const [covering, setCovering] = useState<CoverBook | null>(null);
  const changeCover = async (bookId: string) => {
    try {
      // The sheet offers 恢复文件封面 only to a book whose cover was set by hand.
      const { book } = await runtime.api.getBook(bookId);
      setDetail(null);
      setCovering({ id: book.id, title: book.title, format: book.format, manualFields: book.manualFields });
    } catch (reason) {
      notify(reason instanceof Error ? formatApiError(reason) : t('sources.explore.bookFailed'), { kind: 'error' });
    }
  };
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: ['shelf'] });
    void queryClient.invalidateQueries({ queryKey: ['source-acquired'] });
    void open(trail.slice(0, -1), current?.ref);
  };
  const loadMore = async () => {
    if (!page?.nextCursor || more || !selectedId) return;
    const run = epoch.current;
    setMore(true);
    setError('');
    try {
      const next = await runtime.api.sourceCatalog(selectedId, {
        ...(current?.ref ? { ref: current.ref } : {}),
        cursor: page.nextCursor,
      });
      if (epoch.current !== run) return;
      const seen = new Set(page.items.map((entry) => entry.ref));
      const { nextCursor: _previous, ...rest } = page,
        cursor = next.items.length ? next.nextCursor : undefined;
      setPage({
        ...rest,
        items: [...page.items, ...next.items.filter((entry) => !seen.has(entry.ref))],
        ...(cursor ? { nextCursor: cursor } : {}),
      });
    } catch (reason) {
      if (epoch.current === run)
        setError(reason instanceof Error ? formatApiError(reason) : t('sources.explore.loadFailed'));
    } finally {
      setMore(false);
    }
  };
  useEffect(() => {
    ++epoch.current;
    setPage(undefined);
    setTrail([]);
    setError('');
    setDetail(null);
    setAcquired({});
    setRemovedRefs(new Set());
    setAcquiredPage(1);
    if (selectedId && canBrowse) void open([]);
    return () => {
      ++epoch.current;
    };
  }, [selectedId, canBrowse]);
  const detailQuery = useQuery({
    queryKey: ['source-detail', runtime.api.baseUrl, selectedId, detail?.ref],
    queryFn: () => runtime.api.sourceDetail(selectedId, detail!.ref),
    enabled: !!detail,
  });
  useEffect(() => {
    if (detail && detailQuery.data) setDetail({ ...detail, ...detailQuery.data });
  }, [detailQuery.data]);
  const invalidateAfterShelfChange = () => {
    void queryClient.invalidateQueries({ queryKey: ['shelf'] });
    void queryClient.invalidateQueries({ queryKey: ['source-acquired'] });
    void queryClient.invalidateQueries({ queryKey: ['source-detail'] });
  };
  const acquire = useMutation({
    mutationFn: ({ ref, option }: { ref: string; option?: string }) =>
      runtime.api.acquireSource(selectedId, ref, option),
    onError: (reason) =>
      notify(reason instanceof Error ? formatApiError(reason) : t('sources.acquire.failed'), { kind: 'error' }),
  });
  const acquireEntry = (entry: SourceEntry, option?: string) =>
    acquire.mutate(option === undefined ? { ref: entry.ref } : { ref: entry.ref, option }, {
      onSuccess: (result) => {
        if (result.kind === 'action-required')
          notify(result.action?.label ?? t('sources.acquire.authorize'), { kind: 'error' });
        else if (result.publicationId) {
          setAcquired((previous) => ({ ...previous, [entry.ref]: result.publicationId! }));
          setRemovedRefs((previous) => {
            if (!previous.has(entry.ref)) return previous;
            const next = new Set(previous);
            next.delete(entry.ref);
            return next;
          });
          notify(t('sources.acquire.done', { title: entry.title }), { kind: 'success' });
          invalidateAfterShelfChange();
        }
      },
    });
  const bookIdFor = (entry: SourceEntry): string | undefined => {
    if (removedRefs.has(entry.ref)) return undefined;
    return acquired[entry.ref] ?? entry.metadata?.publicationId;
  };
  const removeEntryFromShelf = async (entry: SourceEntry, bookId: string) => {
    setShelfBusyId(bookId);
    try {
      const result = await runtime.api.browseBatchShelf({ bookIds: [bookId] }, 'remove');
      if (result.applied) {
        setAcquired((previous) => {
          if (!(entry.ref in previous)) return previous;
          const next = { ...previous };
          delete next[entry.ref];
          return next;
        });
        setRemovedRefs((previous) => new Set(previous).add(entry.ref));
      }
      notify(describeShelfAction('remove', result), { kind: result.applied ? 'success' : 'error' });
      invalidateAfterShelfChange();
    } catch (reason) {
      notify(
        reason instanceof Error
          ? formatApiError(reason)
          : t('sources.shelf.removeFailed', { action: SHELF_ACTION_LABELS.remove }),
        {
          kind: 'error',
        },
      );
    } finally {
      setShelfBusyId(null);
    }
  };
  const toggleAcquiredShelf = async (item: SourceAcquiredItem, nextAction: 'add' | 'remove') => {
    setShelfBusyId(item.book.id);
    try {
      const result = await runtime.api.browseBatchShelf({ bookIds: [item.book.id] }, nextAction);
      notify(describeShelfAction(nextAction, result), { kind: result.applied ? 'success' : 'error' });
      invalidateAfterShelfChange();
      if (canBrowse && page) void open(trail.slice(0, -1), current?.ref);
    } catch (reason) {
      notify(reason instanceof Error ? formatApiError(reason) : t('sources.explore.actionFailed'), { kind: 'error' });
    } finally {
      setShelfBusyId(null);
    }
  };
  const confirmDeleteAcquired = async (item: SourceAcquiredItem) => {
    setShelfBusyId(item.book.id);
    try {
      await runtime.api.deleteSourceAcquired(selectedId, item.book.id);
      notify(
        item.kind === 'chapters'
          ? t('sources.explore.deletedChapters', { title: item.book.title })
          : t('sources.explore.deletedFile', { title: item.book.title }),
        { kind: 'success' },
      );
      invalidateAfterShelfChange();
      if (canBrowse && page) void open(trail.slice(0, -1), current?.ref);
    } catch (reason) {
      notify(reason instanceof Error ? formatApiError(reason) : t('sources.explore.deleteFailed'), { kind: 'error' });
    } finally {
      setShelfBusyId(null);
    }
  };
  if (!sources.length)
    return (
      <section className="sources-card">
        <p className="muted">{t('sources.explore.none')}</p>
      </section>
    );
  const links = page?.navigation ?? [],
    shown = links.filter((link) => link.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
  const canUpload = local && uploadAccess.data?.allowed === true && uploadAccess.data.writable;
  const acquiredItems = acquiredQuery.data?.items ?? [];
  const acquiredTotal = acquiredQuery.data?.total ?? 0;
  const acquiredPages = acquiredQuery.data
    ? Math.max(1, Math.ceil(acquiredQuery.data.total / acquiredQuery.data.pageSize))
    : 1;
  // What a book offers: read it if it is (or has just become) a shelf book, else add it.
  const action = (entry: SourceEntry, quiet = false) => {
    const option = entry.options?.[0],
      bookId = bookIdFor(entry);
    return bookId ? (
      <Button className={quiet ? '' : 'primary'} onClick={() => navigate(`/book/${encodeURIComponent(bookId)}`)}>
        {t('sources.action.read')}
      </Button>
    ) : (
      <Button
        className={quiet ? '' : 'primary'}
        disabled={option?.available === false || acquire.isPending}
        onClick={() => acquireEntry(entry, option?.id)}
      >
        {option?.label ?? t('sources.action.addToShelf')}
      </Button>
    );
  };
  const acquiredMenu = (item: SourceAcquiredItem): MenuItems => {
    const onShelf = item.book.shelfState === 'on';
    const busyItem = shelfBusyId === item.book.id;
    return [
      onShelf
        ? {
            label: SHELF_ACTION_LABELS.remove,
            disabled: busyItem,
            onSelect: () => void toggleAcquiredShelf(item, 'remove'),
          }
        : {
            label: SHELF_ACTION_LABELS.add,
            disabled: busyItem,
            onSelect: () => void toggleAcquiredShelf(item, 'add'),
          },
      onShelf && {
        label: t('sources.action.goToShelf'),
        onSelect: () => navigate('/shelf'),
      },
      item.canDeleteFile && {
        label: item.kind === 'chapters' ? t('sources.explore.deleteChapters') : t('sources.explore.deleteFile'),
        danger: true,
        disabled: busyItem,
        onSelect: () => setDeleteTarget(item),
      },
    ];
  };
  return (
    <>
      <section className="sources-card explore" aria-busy={view === 'remote' ? busy : acquiredQuery.isPending}>
        {/* One bar: which source, what the local library adds, and how the books are laid out. */}
        <div className="explore-tools">
          <SearchableSelect
            label={t('sources.pickSource')}
            value={selectedId}
            options={sources.map((source) => ({
              value: source.id,
              label: source.name + (source.isDefault ? t('sources.defaultSuffix') : ''),
            }))}
            onChange={setSourceId}
          />
          {canUpload && (
            <label className={'button' + (uploading || busy ? ' is-disabled' : '')}>
              <Icon name="upload" size={18} />
              <span>{uploading ? t('sources.explore.uploading') : t('sources.explore.upload')}</span>
              <input
                hidden
                type="file"
                multiple
                disabled={uploading || busy}
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  if (files.length) void upload(files);
                  event.currentTarget.value = '';
                }}
              />
            </label>
          )}
          {local && (
            <button
              type="button"
              className="button"
              disabled={refreshing || busy || uploading}
              aria-label={admin ? t('sources.explore.scanAndRefresh') : t('sources.explore.refreshLibrary')}
              title={admin ? t('sources.explore.scanAndRefresh') : t('sources.explore.refreshLibrary')}
              onClick={() => void refresh()}
            >
              <Icon name="refresh" size={18} />
              <span>
                {refreshing
                  ? admin
                    ? t('sources.explore.scanning')
                    : t('sources.explore.refreshing')
                  : t('sources.action.refresh')}
              </span>
            </button>
          )}
          {local && admin && (
            <Link
              className="button"
              to={current?.ref ? `/library/files?path=${encodeURIComponent(current.ref)}` : '/library/files'}
            >
              <Icon name="folder" size={18} />
              <span>{t('sources.explore.files')}</span>
            </Link>
          )}
          <div className="segmented explore-layout" role="group" aria-label={t('sources.explore.layout')}>
            {(
              [
                ['list', t('sources.explore.layout.list')],
                ['grid', t('sources.explore.layout.grid')],
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={layout === value}
                onClick={() => {
                  void runtime.updateSettings({ exploreLayout: value });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {!local && hasAcquiredApi && (
          <div className="explore-view-bar">
            <div className="segmented explore-view-switch" role="group" aria-label={t('sources.explore.viewLabel')}>
              {canBrowse && (
                <button type="button" aria-pressed={view === 'remote'} onClick={() => setExploreView('remote')}>
                  {t('sources.explore.remote')}
                </button>
              )}
              <button type="button" aria-pressed={view === 'acquired'} onClick={() => setExploreView('acquired')}>
                {acquiredTotal > 0
                  ? t('sources.explore.acquiredCount', { count: acquiredTotal })
                  : t('sources.explore.acquired')}
              </button>
            </div>
          </div>
        )}
        {view === 'remote' ? (
          <>
            <nav className="explore-trail" aria-label={t('sources.explore.trail')}>
              {trail.map((crumb, index) => {
                const label = crumb.title || (index ? '…' : t('sources.explore.title'));
                return index === trail.length - 1 ? (
                  <strong key={index} aria-current="page">
                    {label}
                  </strong>
                ) : (
                  <span key={index}>
                    <button type="button" disabled={busy} onClick={() => void open(trail.slice(0, index), crumb.ref)}>
                      {label}
                    </button>
                    <Icon name="chevron-right" size={14} />
                  </span>
                );
              })}
              {!trail.length && <strong>{t('sources.explore.title')}</strong>}
            </nav>
            {error && (
              <Callout tone="error" onDismiss={() => setError('')}>
                {error}
              </Callout>
            )}
            {busy && !page && (
              <p className="muted" role="status">
                {t('sources.explore.loading')}
              </p>
            )}
            {links.length > 16 && (
              <input
                className="explore-filter"
                type="search"
                aria-label={t('sources.explore.filter')}
                placeholder={t('sources.explore.filterPlaceholder', { count: links.length })}
                value={filter}
                onChange={(event) => setFilter(event.currentTarget.value)}
              />
            )}
            {links.length > 0 && (
              <div className="explore-links">
                {shown.map((link) => (
                  <button
                    type="button"
                    className="explore-link"
                    key={link.ref}
                    disabled={busy}
                    onClick={() => void open(trail, link.ref)}
                  >
                    {link.title}
                  </button>
                ))}
                {!shown.length && <p className="muted">{t('sources.explore.noMatch')}</p>}
              </div>
            )}
            {page &&
              page.items.length > 0 &&
              (layout === 'grid' ? (
                <div className="explore-grid">
                  {page.items.map((entry) => (
                    <article className="explore-card" key={entry.ref}>
                      <button
                        type="button"
                        className="explore-card-open"
                        aria-label={t('sources.explore.cardDetails', { title: entry.title })}
                        onClick={() => setDetail(entry)}
                      >
                        <LazyCover url={coverUrl(selectedId, entry)} title={entry.title} />
                        <strong>{entry.title}</strong>
                        <small>{entry.authors?.join(' / ') || t('sources.author.unknown')}</small>
                      </button>
                      {action(entry, true)}
                    </article>
                  ))}
                </div>
              ) : (
                <div className="explore-books">
                  {page.items.map((entry) => (
                    <article className="explore-book" key={entry.ref}>
                      <LazyCover url={coverUrl(selectedId, entry)} title={entry.title} />
                      <div className="explore-book-text">
                        <strong>{entry.title}</strong>
                        <small>
                          {entry.authors?.join(' / ') || t('sources.author.unknown')}
                          {entry.latestChapter ? ` · ${entry.latestChapter}` : ''}
                        </small>
                        {entry.description && <p>{entry.description}</p>}
                      </div>
                      <div className="explore-book-actions">
                        <Button onClick={() => setDetail(entry)}>{t('sources.action.details')}</Button>
                        {action(entry)}
                      </div>
                    </article>
                  ))}
                </div>
              ))}
            {page && !busy && !links.length && !page.items.length && (
              <div className="catalog-empty">
                <strong>
                  {local
                    ? t('sources.explore.emptyFolder')
                    : acquiredTotal > 0
                      ? t('sources.explore.remoteEmpty')
                      : t('sources.explore.nothingHere')}
                </strong>
                <p>
                  {local
                    ? canUpload
                      ? t('sources.explore.uploadHint')
                      : t('sources.explore.scanHint')
                    : acquiredTotal > 0
                      ? t('sources.explore.acquiredHint', { count: acquiredTotal })
                      : t('sources.explore.remoteHint')}
                </p>
                {!local && (
                  <div className="catalog-empty-actions">
                    {acquiredTotal > 0 && hasAcquiredApi && (
                      <Button className="primary" onClick={() => setExploreView('acquired')}>
                        {t('sources.explore.viewAcquired', { count: acquiredTotal })}
                      </Button>
                    )}
                    {selected?.descriptor?.capabilities.includes('search') && (
                      <Link className="button" to={`/sources?source=${encodeURIComponent(selectedId)}`}>
                        {t('sources.explore.goSearch')}
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}
            {page?.nextCursor && (
              <div className="catalog-pagination">
                <button className="button" type="button" disabled={more || busy} onClick={() => void loadMore()}>
                  {more ? t('sources.explore.loading') : t('sources.explore.loadMore')}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            {acquiredQuery.error && (
              <Callout
                tone="error"
                title={t('sources.explore.acquiredFailed')}
                action={{ label: t('common.action.retry'), onClick: () => void acquiredQuery.refetch() }}
              >
                {describeError(acquiredQuery.error)}
              </Callout>
            )}
            {acquiredQuery.isPending && (
              <p className="muted" role="status">
                {t('sources.explore.acquiredLoading')}
              </p>
            )}
            {!acquiredQuery.isPending && !acquiredQuery.error && acquiredItems.length === 0 && (
              <div className="catalog-empty">
                <strong>{t('sources.explore.acquiredEmpty')}</strong>
                <p>{t('sources.explore.acquiredEmptyHint')}</p>
                <div className="catalog-empty-actions">
                  {selected?.descriptor?.capabilities.includes('search') && (
                    <Link className="button primary" to={`/sources?source=${encodeURIComponent(selectedId)}`}>
                      {t('sources.explore.goSearch')}
                    </Link>
                  )}
                  {canBrowse && (
                    <Button onClick={() => setExploreView('remote')}>{t('sources.explore.browseRemote')}</Button>
                  )}
                </div>
              </div>
            )}
            {acquiredItems.length > 0 &&
              (layout === 'grid' ? (
                <div className="explore-grid">
                  {acquiredItems.map((item) => {
                    const onShelf = item.book.shelfState === 'on';
                    return (
                      <article className="explore-card explore-acquired-card" key={item.book.id}>
                        <button
                          type="button"
                          className="explore-card-open"
                          onClick={() =>
                            onShelf
                              ? navigate(`/book/${encodeURIComponent(item.book.id)}`)
                              : void toggleAcquiredShelf(item, 'add')
                          }
                        >
                          <LazyCover url={item.book.coverUrl} title={item.book.title} />
                          <strong>{item.book.title}</strong>
                          <small>
                            {item.book.author || t('sources.author.unknown')} ·{' '}
                            {onShelf ? t('sources.explore.onShelf') : t('sources.explore.offShelf')}
                          </small>
                        </button>
                        <div className="explore-acquired-card-actions">
                          {onShelf ? (
                            <Button onClick={() => navigate(`/book/${encodeURIComponent(item.book.id)}`)}>
                              {t('sources.action.read')}
                            </Button>
                          ) : (
                            <Button
                              className="primary"
                              disabled={shelfBusyId === item.book.id}
                              onClick={() => void toggleAcquiredShelf(item, 'add')}
                            >
                              {SHELF_ACTION_LABELS.add}
                            </Button>
                          )}
                          <ActionMenu
                            label={t('sources.explore.manageBook', { title: item.book.title })}
                            title={t('sources.bookTitle', { title: item.book.title })}
                            items={acquiredMenu(item)}
                          />
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="explore-books">
                  {acquiredItems.map((item) => {
                    const onShelf = item.book.shelfState === 'on';
                    return (
                      <article className="explore-book" key={item.book.id}>
                        <LazyCover url={item.book.coverUrl} title={item.book.title} />
                        <div className="explore-book-text">
                          <strong>{item.book.title}</strong>
                          <small>
                            {item.book.author || t('sources.author.unknown')} ·{' '}
                            {item.kind === 'chapters' ? t('sources.explore.serial') : item.book.format.toUpperCase()} ·{' '}
                            <span className={onShelf ? 'explore-shelf-tag is-on' : 'explore-shelf-tag'}>
                              {onShelf ? t('sources.explore.onShelf') : t('sources.explore.offShelf')}
                            </span>
                          </small>
                          {item.book.description && <p>{item.book.description}</p>}
                        </div>
                        <div className="explore-book-actions">
                          {onShelf ? (
                            <Button
                              className="primary"
                              onClick={() => navigate(`/book/${encodeURIComponent(item.book.id)}`)}
                            >
                              {t('sources.action.read')}
                            </Button>
                          ) : (
                            <Button
                              className="primary"
                              disabled={shelfBusyId === item.book.id}
                              onClick={() => void toggleAcquiredShelf(item, 'add')}
                            >
                              {SHELF_ACTION_LABELS.add}
                            </Button>
                          )}
                          <ActionMenu
                            label={t('sources.explore.manageBook', { title: item.book.title })}
                            title={t('sources.bookTitle', { title: item.book.title })}
                            items={acquiredMenu(item)}
                          />
                        </div>
                      </article>
                    );
                  })}
                </div>
              ))}
            {acquiredPages > 1 && (
              <Pager
                className="shelf-pager"
                page={acquiredPage}
                pageCount={acquiredPages}
                busy={acquiredQuery.isFetching}
                onGo={(nextPage) => setAcquiredPage(nextPage)}
              />
            )}
          </>
        )}
      </section>
      {detail && (
        <SourceBookDetailSheet
          detail={detail}
          pending={detailQuery.isPending}
          error={detailQuery.error}
          acquiring={acquire.isPending}
          publicationId={bookIdFor(detail)}
          removing={shelfBusyId !== null && shelfBusyId === bookIdFor(detail)}
          onAcquire={acquireEntry}
          onRead={(bookId) => navigate(`/book/${encodeURIComponent(bookId)}`)}
          onRemoveFromShelf={(entry, bookId) => void removeEntryFromShelf(entry, bookId)}
          onGoToShelf={() => navigate('/shelf')}
          onClose={() => setDetail(null)}
          {...(local && admin
            ? {
                onEdit: () => {
                  setEditing(detail.ref);
                  setDetail(null);
                },
                onChangeCover: () => {
                  void changeCover(detail.ref);
                },
              }
            : {})}
        />
      )}
      {deleteTarget && (
        <ConfirmSheet
          title={
            deleteTarget.kind === 'chapters'
              ? t('sources.explore.deleteChaptersTitle')
              : t('sources.explore.deleteFileTitle')
          }
          text={
            deleteTarget.kind === 'chapters'
              ? t('sources.explore.deleteChaptersText', {
                  title: deleteTarget.book.title,
                  action: SHELF_ACTION_LABELS.remove,
                })
              : t('sources.explore.deleteFileText', {
                  title: deleteTarget.book.title,
                  action: SHELF_ACTION_LABELS.remove,
                })
          }
          confirmText={
            deleteTarget.kind === 'chapters' ? t('sources.explore.deleteCache') : t('sources.explore.deleteFileConfirm')
          }
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(null);
            void confirmDeleteAcquired(target);
          }}
        />
      )}
      {editing && <BookMetadataSheet bookId={editing} onClose={() => setEditing(null)} onSaved={changed} />}
      {covering && <ChangeCoverSheet book={covering} onClose={() => setCovering(null)} onChanged={changed} />}
    </>
  );
}
