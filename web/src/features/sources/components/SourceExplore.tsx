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

/** What a scan found, in the words of ui.md §4: what changed, or that nothing did. */
export function describeScan(result: LibraryScanResult): string {
  const parts = [
    result.added && `新增 ${result.added} 本`,
    result.updated && `更新 ${result.updated} 本`,
    result.removed && `${result.removed} 本文件已不在`,
  ].filter(Boolean);
  const failed = result.failed ? `${parts.length ? '；' : ''}${result.failed} 个文件读取失败` : '';
  return parts.length || failed ? `书库已更新：${parts.join('、')}${failed}` : '书库已是最新';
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
      setTrail([...crumbs, { ...(ref ? { ref } : {}), title: next.title || (crumbs.length ? '…' : '发现') }]);
    } catch (reason) {
      if (epoch.current === run) setError(reason instanceof Error ? reason.message : '加载失败，请重试');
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
          ? `已上传 ${result.uploaded.length} 个文件到书库${result.skipped.length ? `；${result.skipped.length} 个已跳过` : ''}`
          : '没有文件被上传：' + (result.skipped[0]?.reason ?? '格式不受支持'),
        { kind: result.uploaded.length ? 'success' : 'error' },
      );
      for (const key of ['shelf', 'search', 'library-files']) void queryClient.invalidateQueries({ queryKey: [key] });
      await open(trail.slice(0, -1), current?.ref);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '上传失败，请重试');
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
      setError(reason instanceof Error ? reason.message : '刷新失败，请重试');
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
      notify(reason instanceof Error ? reason.message : '读取书籍失败', { kind: 'error' });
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
      if (epoch.current === run) setError(reason instanceof Error ? reason.message : '加载失败，请重试');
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
    onError: (reason) => notify(reason instanceof Error ? reason.message : '加入书架失败', { kind: 'error' }),
  });
  const acquireEntry = (entry: SourceEntry, option?: string) =>
    acquire.mutate(option === undefined ? { ref: entry.ref } : { ref: entry.ref, option }, {
      onSuccess: (result) => {
        if (result.kind === 'action-required') notify(result.action?.label ?? '请先完成授权', { kind: 'error' });
        else if (result.publicationId) {
          setAcquired((previous) => ({ ...previous, [entry.ref]: result.publicationId! }));
          setRemovedRefs((previous) => {
            if (!previous.has(entry.ref)) return previous;
            const next = new Set(previous);
            next.delete(entry.ref);
            return next;
          });
          notify(`已加入书架：《${entry.title}》`, { kind: 'success' });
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
      notify(reason instanceof Error ? reason.message : `${SHELF_ACTION_LABELS.remove}失败，请稍后重试。`, {
        kind: 'error',
      });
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
      notify(reason instanceof Error ? reason.message : '操作失败，请稍后重试。', { kind: 'error' });
    } finally {
      setShelfBusyId(null);
    }
  };
  const confirmDeleteAcquired = async (item: SourceAcquiredItem) => {
    setShelfBusyId(item.book.id);
    try {
      await runtime.api.deleteSourceAcquired(selectedId, item.book.id);
      notify(
        item.kind === 'chapters' ? `已删除章节缓存：《${item.book.title}》` : `已删除下载文件：《${item.book.title}》`,
        { kind: 'success' },
      );
      invalidateAfterShelfChange();
      if (canBrowse && page) void open(trail.slice(0, -1), current?.ref);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '删除失败，请稍后重试。', { kind: 'error' });
    } finally {
      setShelfBusyId(null);
    }
  };
  if (!sources.length)
    return (
      <section className="sources-card">
        <p className="muted">还没有支持发现的书源。添加并启用带发现规则的书源库后，就能在这里按分类浏览。</p>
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
        阅读
      </Button>
    ) : (
      <Button
        className={quiet ? '' : 'primary'}
        disabled={option?.available === false || acquire.isPending}
        onClick={() => acquireEntry(entry, option?.id)}
      >
        {option?.label ?? '加入书架'}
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
        label: '前往书架',
        onSelect: () => navigate('/shelf'),
      },
      item.canDeleteFile && {
        label: item.kind === 'chapters' ? '删除章节缓存' : '删除已下载文件',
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
            label="选择来源"
            value={selectedId}
            options={sources.map((source) => ({
              value: source.id,
              label: source.name + (source.isDefault ? '（默认）' : ''),
            }))}
            onChange={setSourceId}
          />
          {canUpload && (
            <label className={'button' + (uploading || busy ? ' is-disabled' : '')}>
              <Icon name="upload" size={18} />
              <span>{uploading ? '上传中…' : '上传书籍'}</span>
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
              aria-label={admin ? '扫描书库并刷新' : '刷新书库'}
              title={admin ? '扫描书库并刷新' : '刷新书库'}
              onClick={() => void refresh()}
            >
              <Icon name="refresh" size={18} />
              <span>{refreshing ? (admin ? '扫描中…' : '刷新中…') : '刷新'}</span>
            </button>
          )}
          {local && admin && (
            <Link
              className="button"
              to={current?.ref ? `/library/files?path=${encodeURIComponent(current.ref)}` : '/library/files'}
            >
              <Icon name="folder" size={18} />
              <span>文件管理</span>
            </Link>
          )}
          <div className="segmented explore-layout" role="group" aria-label="布局">
            {(
              [
                ['list', '列表'],
                ['grid', '网格'],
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
            <div className="segmented explore-view-switch" role="group" aria-label="来源视图">
              {canBrowse && (
                <button type="button" aria-pressed={view === 'remote'} onClick={() => setExploreView('remote')}>
                  远端目录
                </button>
              )}
              <button type="button" aria-pressed={view === 'acquired'} onClick={() => setExploreView('acquired')}>
                {acquiredTotal > 0 ? `已获取 (${acquiredTotal})` : '已获取'}
              </button>
            </div>
          </div>
        )}
        {view === 'remote' ? (
          <>
            <nav className="explore-trail" aria-label="当前位置">
              {trail.map((crumb, index) =>
                index === trail.length - 1 ? (
                  <strong key={index} aria-current="page">
                    {crumb.title}
                  </strong>
                ) : (
                  <span key={index}>
                    <button type="button" disabled={busy} onClick={() => void open(trail.slice(0, index), crumb.ref)}>
                      {crumb.title}
                    </button>
                    <Icon name="chevron-right" size={14} />
                  </span>
                ),
              )}
              {!trail.length && <strong>发现</strong>}
            </nav>
            {error && (
              <Callout tone="error" onDismiss={() => setError('')}>
                {error}
              </Callout>
            )}
            {busy && !page && (
              <p className="muted" role="status">
                正在加载…
              </p>
            )}
            {links.length > 16 && (
              <input
                className="explore-filter"
                type="search"
                aria-label="筛选"
                placeholder={`在 ${links.length} 项中筛选`}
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
                {!shown.length && <p className="muted">没有匹配的项</p>}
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
                        aria-label={`${entry.title} 详情`}
                        onClick={() => setDetail(entry)}
                      >
                        <LazyCover url={coverUrl(selectedId, entry)} title={entry.title} />
                        <strong>{entry.title}</strong>
                        <small>{entry.authors?.join(' / ') || '作者未知'}</small>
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
                          {entry.authors?.join(' / ') || '作者未知'}
                          {entry.latestChapter ? ` · ${entry.latestChapter}` : ''}
                        </small>
                        {entry.description && <p>{entry.description}</p>}
                      </div>
                      <div className="explore-book-actions">
                        <Button onClick={() => setDetail(entry)}>详情</Button>
                        {action(entry)}
                      </div>
                    </article>
                  ))}
                </div>
              ))}
            {page && !busy && !links.length && !page.items.length && (
              <div className="catalog-empty">
                <strong>
                  {local ? '这个文件夹里还没有书' : acquiredTotal > 0 ? '远端目录当前为空' : '这里还没有内容'}
                </strong>
                <p>
                  {local
                    ? canUpload
                      ? '用上方的“上传书籍”添加，或把文件放进书库目录后等待扫描。'
                      : '把文件放进书库目录后，扫描完成就会出现在这里。'
                    : acquiredTotal > 0
                      ? `你已从该来源获取了 ${acquiredTotal} 本书，可在“已获取”视图中阅读或管理。`
                      : '远端目录暂无可浏览条目，可切换到“搜书”按书名检索，或换一个分类试试。'}
                </p>
                {!local && (
                  <div className="catalog-empty-actions">
                    {acquiredTotal > 0 && hasAcquiredApi && (
                      <Button className="primary" onClick={() => setExploreView('acquired')}>
                        查看已获取 ({acquiredTotal})
                      </Button>
                    )}
                    {selected?.descriptor?.capabilities.includes('search') && (
                      <Link className="button" to={`/sources?source=${encodeURIComponent(selectedId)}`}>
                        去搜书
                      </Link>
                    )}
                  </div>
                )}
              </div>
            )}
            {page?.nextCursor && (
              <div className="catalog-pagination">
                <button className="button" type="button" disabled={more || busy} onClick={() => void loadMore()}>
                  {more ? '正在加载…' : '加载更多'}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            {acquiredQuery.error && (
              <Callout
                tone="error"
                title="加载已获取书籍失败"
                action={{ label: '重试', onClick: () => void acquiredQuery.refetch() }}
              >
                {describeError(acquiredQuery.error)}
              </Callout>
            )}
            {acquiredQuery.isPending && (
              <p className="muted" role="status">
                正在加载已获取书籍…
              </p>
            )}
            {!acquiredQuery.isPending && !acquiredQuery.error && acquiredItems.length === 0 && (
              <div className="catalog-empty">
                <strong>还没有从这个来源获取书籍</strong>
                <p>从“搜书”或“远端目录”加入书架后，这里会集中展示该来源已获取的书籍，便于阅读、下架或清理文件。</p>
                <div className="catalog-empty-actions">
                  {selected?.descriptor?.capabilities.includes('search') && (
                    <Link className="button primary" to={`/sources?source=${encodeURIComponent(selectedId)}`}>
                      去搜书
                    </Link>
                  )}
                  {canBrowse && <Button onClick={() => setExploreView('remote')}>浏览远端目录</Button>}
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
                            {item.book.author || '作者未知'} · {onShelf ? '在书架' : '已移出书架'}
                          </small>
                        </button>
                        <div className="explore-acquired-card-actions">
                          {onShelf ? (
                            <Button onClick={() => navigate(`/book/${encodeURIComponent(item.book.id)}`)}>阅读</Button>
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
                            label={`${item.book.title} 管理`}
                            title={`《${item.book.title}》`}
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
                            {item.book.author || '作者未知'} ·{' '}
                            {item.kind === 'chapters' ? '连载' : item.book.format.toUpperCase()} ·{' '}
                            <span className={onShelf ? 'explore-shelf-tag is-on' : 'explore-shelf-tag'}>
                              {onShelf ? '在书架' : '已移出书架'}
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
                              阅读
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
                            label={`${item.book.title} 管理`}
                            title={`《${item.book.title}》`}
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
          title={deleteTarget.kind === 'chapters' ? '删除章节缓存？' : '删除已下载文件？'}
          text={
            deleteTarget.kind === 'chapters'
              ? `将删除《${deleteTarget.book.title}》在该来源下的章节缓存、书架条目与阅读记录。若只想暂时隐藏，请改用“${SHELF_ACTION_LABELS.remove}”。`
              : `将删除《${deleteTarget.book.title}》在该来源下的已下载文件与书架条目（如其他账号未引用该文件，将一并从磁盘清理）。若只想保留文件仅从书架隐藏，请改用“${SHELF_ACTION_LABELS.remove}”。`
          }
          confirmText={deleteTarget.kind === 'chapters' ? '删除缓存' : '删除文件'}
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
