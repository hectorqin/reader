import { Select } from '../../../ui/select.tsx';
import { notify } from '../../../ui/notifications.ts';
import { Button, Callout } from '../../../ui/toolkit.tsx';
import { SourcesHeader } from '../components/SourcesHeader.tsx';
import { SourceBookDetailSheet } from '../components/SourceBookDetailSheet.tsx';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { SourceEntry, SourcePage } from '../../../api/sources.ts';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useSources } from '../hooks/sourceQueries.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { newId } from '../../../core/id.ts';
import { describeShelfAction, SHELF_ACTION_LABELS } from '../../../ui/shelf-membership.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

export function mergePages(current: SourcePage | undefined, page: SourcePage): SourcePage {
  const items = new Map((current?.items ?? []).map((item) => [item.ref, item]));
  page.items.forEach((item) => items.set(item.ref, { ...items.get(item.ref), ...item }));
  // Each streamed chunk only carries the failures that happened since the previous one.
  const errors = new Map(
    [...(current?.errors ?? []), ...(page.errors ?? [])].map((error) => [error.source + ':' + error.code, error]),
  );
  return { ...page, items: [...items.values()], ...(errors.size ? { errors: [...errors.values()] } : {}) };
}

export function SourceCatalogPage() {
  const { api } = useRuntime();
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { sourceId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const sources = useSources();
  const source = sources.data?.find((item) => item.id === sourceId);
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [page, setPage] = useState<SourcePage>();
  const [detail, setDetail] = useState<SourceEntry | null>(null);
  const [acquiredByRef, setAcquiredByRef] = useState<Record<string, string>>({});
  const [removedRefs, setRemovedRefs] = useState<Set<string>>(() => new Set());
  const [removingBookId, setRemovingBookId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState<string | undefined>(params.get('cursor') ?? undefined);
  const sessionId = useRef<string | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const filterQuery = useQuery({
    queryKey: ['source-filters', api.baseUrl, sourceId],
    queryFn: () => api.sourceFilters(sourceId),
    enabled: !!source?.descriptor?.capabilities.includes('search.filters'),
  });
  const detailQuery = useQuery({
    queryKey: ['source-detail', api.baseUrl, sourceId, detail?.ref],
    queryFn: () => api.sourceDetail(sourceId, detail!.ref),
    enabled: !!detail,
  });
  const acquire = useMutation({
    mutationFn: ({ ref, option }: { ref: string; option?: string }) => api.acquireSource(sourceId, ref, option),
    onError: (reason) =>
      notify(reason instanceof Error ? formatApiError(reason) : t('sources.acquire.failed'), { kind: 'error' }),
  });
  useEffect(() => {
    if (detail && detailQuery.data) setDetail({ ...detail, ...detailQuery.data });
  }, [detailQuery.data]);
  useEffect(() => {
    const next = params.get('q') ?? '';
    if (next !== query) setQuery(next);
  }, [params]);
  const bookIdFor = (entry: SourceEntry): string | undefined => {
    if (removedRefs.has(entry.ref)) return undefined;
    return acquiredByRef[entry.ref] ?? entry.metadata?.publicationId;
  };
  const acquireEntry = (entry: SourceEntry, option?: string) =>
    acquire.mutate(option === undefined ? { ref: entry.ref } : { ref: entry.ref, option }, {
      onSuccess: (result) => {
        if (result.kind === 'action-required')
          notify(result.action?.label ?? t('sources.acquire.authorize'), { kind: 'error' });
        else if (result.publicationId) {
          setAcquiredByRef((previous) => ({ ...previous, [entry.ref]: result.publicationId! }));
          setRemovedRefs((previous) => {
            if (!previous.has(entry.ref)) return previous;
            const next = new Set(previous);
            next.delete(entry.ref);
            return next;
          });
          void queryClient.invalidateQueries({ queryKey: ['shelf'] });
          void queryClient.invalidateQueries({ queryKey: ['source-acquired'] });
          void queryClient.invalidateQueries({ queryKey: ['source-detail'] });
          notify(t('sources.acquire.done', { title: entry.title }), { kind: 'success' });
          navigate(`/book/${encodeURIComponent(result.publicationId)}`);
        }
      },
    });
  const removeEntryFromShelf = async (entry: SourceEntry, bookId: string) => {
    setRemovingBookId(bookId);
    try {
      const result = await api.browseBatchShelf({ bookIds: [bookId] }, 'remove');
      if (result.applied) {
        setAcquiredByRef((previous) => {
          if (!(entry.ref in previous)) return previous;
          const next = { ...previous };
          delete next[entry.ref];
          return next;
        });
        setRemovedRefs((previous) => new Set(previous).add(entry.ref));
      }
      notify(describeShelfAction('remove', result), { kind: result.applied ? 'success' : 'error' });
      void queryClient.invalidateQueries({ queryKey: ['shelf'] });
      void queryClient.invalidateQueries({ queryKey: ['source-acquired'] });
      void queryClient.invalidateQueries({ queryKey: ['source-detail'] });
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
      setRemovingBookId(null);
    }
  };

  const search = async (append = false) => {
    const term = query.trim();
    if (!term || !source) return;
    setBusy(true);
    setError('');
    try {
      if (!append) {
        sessionId.current = newId();
        setPage(undefined);
        setCursor(undefined);
      }
      setParams((previous) => {
        const next = new URLSearchParams(previous);
        next.set('q', term);
        if (!append) next.delete('cursor');
        return next;
      });
      let merged = append ? page : undefined;
      for await (const chunk of api.searchSource(source.id, {
        query: term,
        sessionId: sessionId.current ?? newId(),
        ...(append && cursor ? { cursor } : {}),
        filters,
        resultLimit: 10000,
      })) {
        merged = mergePages(merged, chunk);
        setPage(merged);
        setCursor(chunk.nextCursor);
        if (chunk.limitReached) break;
      }
    } catch (reason) {
      setError(reason instanceof Error ? formatApiError(reason) : t('sources.catalog.searchFailed'));
    } finally {
      setBusy(false);
    }
  };
  const browse = async (ref?: string) => {
    if (!source) return;
    setBusy(true);
    setError('');
    try {
      sessionId.current = null;
      const next = await api.sourceCatalog(source.id, ref ? { ref } : {});
      setPage(next);
      setCursor(next.nextCursor);
      setParams((previous) => {
        const value = new URLSearchParams(previous);
        if (ref) value.set('ref', ref);
        else value.delete('ref');
        return value;
      });
    } catch (reason) {
      setError(reason instanceof Error ? formatApiError(reason) : t('sources.catalog.loadFailed'));
    } finally {
      setBusy(false);
    }
  };
  if (sources.isPending)
    return (
      <div className="sources-screen">
        <FloatingNotice message={t('sources.loadingSources')} busy />
        <main className="sources-body" />
      </div>
    );
  if (!source)
    return (
      <div className="sources-screen source-catalog-screen">
        <SourcesHeader title={t('sources.catalog.pickTitle')} />
        <main className="sources-body">
          <section className="sources-card source-picker">
            <h2>{t('sources.pickSource')}</h2>
            <p className="muted">{t('sources.catalog.pickHint')}</p>
            <label>
              {t('sources.catalog.sourceLabel')}
              <Select
                defaultValue=""
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value) navigate(`/sources/${encodeURIComponent(value)}/browse`);
                }}
              >
                <option value="" disabled>
                  {t('sources.pickSource')}
                </option>
                {sources.data
                  ?.filter((item) => item.enabled && item.descriptor)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </Select>
            </label>
          </section>
        </main>
      </div>
    );
  const supportsSearch = source.descriptor?.capabilities.includes('search');
  const supportsBrowse = source.descriptor?.capabilities.includes('browse');
  return (
    <div className="sources-screen source-catalog-screen">
      <SourcesHeader title={source.name} subtitle={source.descriptor?.label ?? t('sources.catalog.subtitle')} />
      <main className="sources-body">
        {error && (
          <Callout tone="error" onDismiss={() => setError('')}>
            {error}
          </Callout>
        )}
        {supportsSearch && (
          <section className="sources-card source-catalog">
            <form
              className="sources-search"
              onSubmit={(event) => {
                event.preventDefault();
                void search(false);
              }}
            >
              <label className="source-keyword">
                {t('sources.search.label')}
                <input
                  type="search"
                  placeholder={t('sources.search.placeholder')}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  required
                />
              </label>
              {filterQuery.data?.map((field) =>
                field.type === 'select' ? (
                  <label key={field.key}>
                    {field.label}
                    <Select
                      value={filters[field.key] ?? ''}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setFilters((previous) => ({ ...previous, [field.key]: value }));
                      }}
                    >
                      <option value="">{t('sources.catalog.anyFilter')}</option>
                      {field.options?.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null,
              )}
              <Button type="submit" className="primary" disabled={busy}>
                {t('sources.search.submit')}
              </Button>
              {page?.nextCursor && (
                <Button type="button" disabled={busy} onClick={() => void search(true)}>
                  {t('sources.search.resume')}
                </Button>
              )}
            </form>
          </section>
        )}
        <div className="source-catalog-actions">
          {supportsBrowse && (
            <Button disabled={busy} onClick={() => void browse()}>
              {t('sources.catalog.browseHome')}
            </Button>
          )}
        </div>
        {page?.batch && (
          <p className="muted">
            {t('sources.search.checked', { completed: page.batch.completed, total: page.batch.total })}
          </p>
        )}
        {page?.navigation && (
          <nav className="source-navigation sources-actions" aria-label={t('sources.catalog.navLabel')}>
            {page.navigation.map((item) => (
              <Button key={item.ref} onClick={() => void browse(item.ref)}>
                {item.title}
              </Button>
            ))}
          </nav>
        )}
        {page?.errors?.map((item) => (
          <Callout tone="warning" key={`${item.source}-${item.code}`}>
            {item.source}: {item.message}
          </Callout>
        ))}
        {!page && !busy && <Callout>{t('sources.catalog.intro')}</Callout>}
        {busy && !page && <FloatingNotice message={t('sources.catalog.searching')} busy />}
        <section className="sources-card">
          <div className="source-results">
            {page?.items.map((item) => {
              const option = item.options?.[0];
              const shelfBookId = bookIdFor(item);
              return (
                <article className="sources-row catalog-book" key={item.ref}>
                  <div>
                    <strong>{item.title}</strong>
                    {item.latestChapter && <small>{item.latestChapter}</small>}
                    {item.authors?.length ? <small>{item.authors.join(t('sources.author.separator'))}</small> : null}
                    {item.description && <p className="source-description">{item.description}</p>}
                  </div>
                  <div className="sources-actions">
                    <Button onClick={() => setDetail(item)}>{t('sources.action.details')}</Button>
                    {shelfBookId ? (
                      <Button className="primary" onClick={() => navigate(`/book/${encodeURIComponent(shelfBookId)}`)}>
                        {t('sources.action.read')}
                      </Button>
                    ) : (
                      <Button
                        className="primary"
                        disabled={option?.available === false || acquire.isPending}
                        onClick={() => acquireEntry(item, option?.id)}
                      >
                        {option?.label ?? t('sources.action.addToShelf')}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
        {page && !busy && page.items.length === 0 && <Callout>{t('sources.catalog.noMatch')}</Callout>}
        {detail && (
          <SourceBookDetailSheet
            detail={detail}
            pending={detailQuery.isPending}
            error={detailQuery.error}
            acquiring={acquire.isPending}
            publicationId={bookIdFor(detail)}
            removing={removingBookId !== null && removingBookId === bookIdFor(detail)}
            onAcquire={acquireEntry}
            onRead={(bookId) => navigate(`/book/${encodeURIComponent(bookId)}`)}
            onRemoveFromShelf={(entry, bookId) => void removeEntryFromShelf(entry, bookId)}
            onGoToShelf={() => navigate('/shelf')}
            onClose={() => setDetail(null)}
          />
        )}
      </main>
    </div>
  );
}
