import { Icon } from '../../../ui/icon.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { MediaSelect } from './select.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Item, Library, MediaApi, MediaChannel } from '../api/media-api.ts';
import { formatApiError, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';
interface Job {
  id: string;
  provider: string;
  state: string;
  created_at?: number;
  total?: number;
  counts?: Record<string, number>;
  items: Array<{ itemId: string; state: string; error: string | null; title?: string; channel?: MediaChannel }>;
}
const countState = (job: Job, state: string) =>
  job.counts?.[state] ?? job.items.filter((row) => row.state === state).length;
const jobTotal = (job: Job) => job.total ?? job.items.length;
interface Provider {
  id: string;
  label: string;
  configured: boolean;
  kinds: string[];
}
const names = {
  movie: 'mediaAdmin.scrapeJobs.name.movie',
  series: 'mediaAdmin.scrapeJobs.name.series',
  season: 'mediaAdmin.scrapeJobs.name.season',
  episode: 'mediaAdmin.scrapeJobs.name.episode',
  album: 'mediaAdmin.scrapeJobs.name.album',
  artist: 'mediaAdmin.scrapeJobs.name.artist',
  track: 'mediaAdmin.scrapeJobs.name.track',
  audiobook: 'mediaAdmin.scrapeJobs.name.audiobook',
  pending: 'mediaAdmin.scrapeJobs.name.pending',
  running: 'mediaAdmin.scrapeJobs.name.running',
  matched: 'mediaAdmin.scrapeJobs.name.matched',
  review: 'mediaAdmin.scrapeJobs.name.review',
  unmatched: 'mediaAdmin.scrapeJobs.name.unmatched',
  unchanged: 'mediaAdmin.scrapeJobs.name.unchanged',
  failed: 'mediaAdmin.scrapeJobs.name.failed',
  complete: 'mediaAdmin.scrapeJobs.name.complete',
  cancelled: 'mediaAdmin.scrapeJobs.name.cancelled',
  interrupted: 'mediaAdmin.scrapeJobs.name.interrupted',
} as const satisfies Record<string, MessageKey>;
const explanations = {
  review: 'mediaAdmin.scrapeJobs.explain.review',
  unmatched: 'mediaAdmin.scrapeJobs.explain.unmatched',
  failed: 'mediaAdmin.scrapeJobs.explain.failed',
  cancelled: 'mediaAdmin.scrapeJobs.explain.cancelled',
  interrupted: 'mediaAdmin.scrapeJobs.explain.interrupted',
} as const satisfies Record<string, MessageKey>;
function JobResults({
  job,
  api,
  navigate,
}: {
  job: Job;
  api: MediaApi;
  navigate: (channel: MediaChannel, id: string) => void;
}) {
  const { t } = useI18n();
  const nameOf = (key: string) => (Object.hasOwn(names, key) ? t(names[key as keyof typeof names]) : key);
  const [filter, setFilter] = useState('all'),
    [page, setPage] = useState(0);
  const [result, setResult] = useState<{ items: Job['items']; total: number } | null>(null),
    [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'),
    [retry, setRetry] = useState(0);
  const revision = JSON.stringify(job.counts);
  useEffect(() => {
    // Older servers can still return full jobs; use their bounded client pages.
    if (!job.counts) return;
    const controller = new AbortController();
    setStatus('loading');
    setResult(null);
    const params = new URLSearchParams({ offset: String(page * 50), limit: '50' });
    if (filter !== 'all') params.set('state', filter);
    void api
      .request<{ items: Job['items']; total: number }>(
        'scrape-jobs/' + encodeURIComponent(job.id) + '/results?' + params,
        'GET',
        undefined,
        controller.signal,
      )
      .then((value) => {
        if (controller.signal.aborted) return;
        if (page > 0 && page * 50 >= value.total) {
          setPage(0);
          return;
        }
        setResult(value);
        setStatus('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('error');
      });
    return () => controller.abort();
  }, [api, job.id, job.state, revision, filter, page, retry]);
  const states = [
    'pending',
    'running',
    'review',
    'unmatched',
    'failed',
    'interrupted',
    'cancelled',
    'matched',
    'unchanged',
  ];
  const legacyRows = job.items.filter((row) => filter === 'all' || row.state === filter);
  const total = job.counts
    ? (result?.total ?? (filter === 'all' ? jobTotal(job) : countState(job, filter)))
    : legacyRows.length;
  const last = Math.max(0, Math.ceil(total / 50) - 1),
    current = Math.min(page, last),
    ready = !job.counts || status === 'ready';
  const rows = job.counts ? (result?.items ?? []) : legacyRows.slice(current * 50, current * 50 + 50);
  return (
    <section className="media-job-results" aria-label={t('mediaAdmin.scrapeJobs.resultsLabel')}>
      <div className="media-toolbar media-job-result-filters">
        <label>
          {t('mediaAdmin.scrapeJobs.resultState')}{' '}
          <MediaSelect
            aria-label={t('mediaAdmin.scrapeJobs.resultState')}
            value={filter}
            onChange={(event) => {
              setFilter(event.currentTarget.value);
              setPage(0);
            }}
          >
            <option value="all">{t('mediaAdmin.scrapeJobs.filterAll', { count: jobTotal(job) })}</option>
            {states.map((state) => (
              <option key={state} value={state}>
                {nameOf(state)} · {countState(job, state)}
              </option>
            ))}
          </MediaSelect>
        </label>
        <span>{t('common.itemCount', { count: total })}</span>
      </div>
      {job.counts && status === 'loading' && (
        <FloatingNotice message={t('mediaAdmin.scrapeJobs.loadingResults')} busy />
      )}
      {job.counts && status === 'error' && (
        <p role="alert">
          {t('mediaAdmin.scrapeJobs.resultsFailed')}
          <button onClick={() => setRetry((value) => value + 1)}>{t('mediaAdmin.scrapeJobs.retryResults')}</button>
        </p>
      )}
      {ready && !rows.length && <p role="status">{t('mediaAdmin.scrapeJobs.noResultsForState')}</p>}
      {ready &&
        rows.map((row) => (
          <div className="media-row media-task-result" key={row.itemId}>
            <span>
              {row.title || t('mediaAdmin.scrapeJobs.itemRemoved')}
              <small>
                {nameOf(row.state)}
                {row.error
                  ? ' · ' + (row.error === 'server-restarted' ? t('mediaAdmin.scrapeJobs.serverRestarted') : row.error)
                  : ''}
              </small>
            </span>
            {row.channel && row.title && (
              <button
                className="media-task-icon"
                aria-label={t('mediaAdmin.scrapeJobs.viewItem')}
                title={t('mediaAdmin.scrapeJobs.viewItem')}
                onClick={() => navigate(row.channel!, row.itemId)}
              >
                <Icon name="chevron-right" size={18} />
              </button>
            )}
          </div>
        ))}
      {Object.hasOwn(explanations, filter) && (
        <p className="media-task-note">{t(explanations[filter as keyof typeof explanations])}</p>
      )}
      {last > 0 && (
        <nav className="media-toolbar" aria-label={t('mediaAdmin.scrapeJobs.resultsPages')}>
          <button disabled={!ready || current === 0} onClick={() => setPage(current - 1)}>
            {t('mediaAdmin.scrapeJobs.previousResults')}
          </button>
          <span>
            {current + 1} / {last + 1}
          </span>
          <button disabled={!ready || current === last} onClick={() => setPage(current + 1)}>
            {t('mediaAdmin.scrapeJobs.nextResults')}
          </button>
        </nav>
      )}
    </section>
  );
}
export function ScrapeJobs({
  api,
  libraries,
  initialLibraryId,
  navigate,
}: {
  api: MediaApi;
  libraries: Library[];
  /** Preselected library, e.g. the one the task page was opened for. */ initialLibraryId?: string;
  navigate: (channel: MediaChannel, id: string) => void;
}) {
  const { t, locale } = useI18n();
  const nameOf = (key: string) => (Object.hasOwn(names, key) ? t(names[key as keyof typeof names]) : key);
  const createForm = useRef<HTMLDetailsElement>(null),
    history = useRef<HTMLElement>(null);
  const [libraryId, setLibraryId] = useState(
    (initialLibraryId && libraries.some((lib) => lib.id === initialLibraryId) ? initialLibraryId : libraries[0]?.id) ||
      '',
  );
  const [providers, setProviders] = useState<Provider[]>([]),
    [provider, setProvider] = useState('');
  const [kind, setKind] = useState(''),
    [offset, setOffset] = useState(0),
    [total, setTotal] = useState(0),
    [query, setQuery] = useState('');
  const [matchMode, setMatchMode] = useState<'strong' | 'first' | 'manual'>('strong');
  const [items, setItems] = useState<Item[]>([]),
    [selected, setSelected] = useState<string[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]),
    [error, setError] = useState<
      | null
      | { kind: 'batchLimit' }
      | {
          kind: 'cause';
          cause: unknown;
          fallback:
            'mediaAdmin.pages.requestFailed' | 'mediaAdmin.actionFailed' | 'mediaAdmin.scrapeJobs.selectAllFailed';
        }
    >(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0),
    [providerRetry, setProviderRetry] = useState(0);
  const [jobsState, setJobsState] = useState<'loading' | 'ready' | 'error'>('loading'),
    [jobsRetry, setJobsRetry] = useState(0);
  const [deleteId, setDeleteId] = useState('');
  const [openJobs, setOpenJobs] = useState<string[]>([]);
  const [selectingAll, setSelectingAll] = useState(false);
  const library = libraries.find((lib) => lib.id === libraryId);
  const libraryKinds =
    library?.kind === 'video'
      ? ['movie', 'series', 'season', 'episode']
      : library?.kind === 'music'
        ? ['album', 'artist', 'track']
        : ['audiobook'];
  const compatibleProviders = providers.filter((p) => libraryKinds.some((kind) => p.kinds.includes(kind)));
  const allowed = libraryKinds.filter((value) => providers.find((p) => p.id === provider)?.kinds.includes(value));
  useEffect(() => {
    let live = true;
    void api
      .request<{ items: Provider[] }>('metadata/providers')
      .then((result) => {
        if (live) {
          setProviders(result.items);
          setProvider(result.items.find((p) => p.configured)?.id || '');
        }
      })
      .catch((e) => {
        if (live) setError({ kind: 'cause', cause: e, fallback: 'mediaAdmin.pages.requestFailed' });
      });
    return () => {
      live = false;
    };
  }, [api, providerRetry]);
  useEffect(() => {
    if (!compatibleProviders.some((p) => p.id === provider && p.configured))
      setProvider(compatibleProviders.find((p) => p.configured)?.id || '');
  }, [libraryId, providers, provider]);
  useEffect(() => {
    setKind(allowed[0] || '');
    setOffset(0);
    setSelected([]);
  }, [libraryId, provider, providers]);
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setTotal(0);
    if (!libraryId || !kind || !allowed.includes(kind)) {
      setLoading(false);
      return () => controller.abort();
    }
    setLoading(true);
    void api
      .items(libraryId, kind, '', offset, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setItems(result.items);
          setTotal(result.total);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError({ kind: 'cause', cause: e, fallback: 'mediaAdmin.pages.requestFailed' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, libraryId, kind, provider, providers, offset, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setJobsState('loading');
    const load = async () => {
      try {
        const result = await api.request<{ items: Job[] }>(
          'scrape-jobs?summary=true',
          'GET',
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setJobs(result.items);
        setJobsState('ready');
        if (result.items.some((job) => job.state === 'running')) timer = setTimeout(() => void load(), 2000);
      } catch {
        if (!controller.signal.aborted) setJobsState('error');
      }
    };
    void load();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [api, refresh, jobsRetry]);
  async function action(path: string, body: unknown, method = 'POST') {
    setBusy(true);
    setError(null);
    try {
      await api.request(path, method, body);
      setSelected([]);
      setRefresh((value) => value + 1);
      if (path === 'scrape-jobs') {
        if (createForm.current) createForm.current.open = false;
        history.current?.focus();
      }
    } catch (e) {
      setError({ kind: 'cause', cause: e, fallback: 'mediaAdmin.actionFailed' });
    } finally {
      setBusy(false);
    }
  }
  async function selectAllResults() {
    if (selectingAll || loading || !libraryId || !kind) return;
    setSelectingAll(true);
    setError(null);
    try {
      const ids: string[] = [];
      let cursor = 0;
      while (ids.length < 500 && cursor < total) {
        const page = await api.items(libraryId, kind, '', cursor);
        for (const item of page.items) {
          if (!ids.includes(item.id)) ids.push(item.id);
          if (ids.length >= 500) break;
        }
        if (!page.items.length) break;
        cursor += page.items.length;
      }
      setSelected(ids);
      if (total > 500) setError({ kind: 'batchLimit' });
    } catch (e) {
      setError({ kind: 'cause', cause: e, fallback: 'mediaAdmin.scrapeJobs.selectAllFailed' });
    } finally {
      setSelectingAll(false);
    }
  }
  const errorText = !error
    ? ''
    : error.kind === 'batchLimit'
      ? t('mediaAdmin.scrapeJobs.batchLimitReached')
      : error.cause instanceof Error
        ? formatApiError(error.cause)
        : t(error.fallback);
  const running = jobs.some((job) => job.state === 'running');
  const visibleItems = query.trim()
    ? items.filter((item) => item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    : items;
  const taskHistory = (
    <section
      ref={history}
      tabIndex={-1}
      className="media-task-history"
      aria-label={t('mediaAdmin.scrapeJobs.recentAria')}
    >
      <h2 className="media-task-section-title">{t('mediaAdmin.scrapeJobs.recentTitle')}</h2>
      {jobsState === 'loading' && <FloatingNotice message={t('mediaAdmin.scrapeJobs.loadingJobs')} busy />}
      {jobsState === 'error' && (
        <p role="alert">
          {jobs.length ? t('mediaAdmin.scrapeJobs.jobsFailedStale') : t('mediaAdmin.scrapeJobs.jobsFailed')}
          <button disabled={busy} onClick={() => setJobsRetry((value) => value + 1)}>
            {t('mediaAdmin.scrapeJobs.retryJobs')}
          </button>
        </p>
      )}
      {jobsState === 'ready' && !jobs.length && <p className="media-task-empty">{t('mediaAdmin.scrapeJobs.empty')}</p>}
      {jobs.map((job) => {
        const total = jobTotal(job),
          ended = Math.max(0, total - countState(job, 'running') - countState(job, 'pending')),
          review = countState(job, 'review'),
          failed = countState(job, 'failed');
        return (
          <details
            className="media-scrape-job"
            key={job.id}
            onToggle={(event) => {
              const opened = event.currentTarget.open;
              setOpenJobs((ids) => (opened ? [...new Set([...ids, job.id])] : ids.filter((id) => id !== job.id)));
            }}
          >
            <summary
              aria-label={t('mediaAdmin.scrapeJobs.jobSummaryAria', {
                provider: job.provider,
                state: nameOf(job.state),
                ended,
                total,
              })}
            >
              <span className="media-task-copy">
                <strong>
                  {t('mediaAdmin.scrapeJobs.jobTitle', {
                    provider: providers.find((p) => p.id === job.provider)?.label || job.provider,
                  })}
                </strong>
                <small>
                  {t('mediaAdmin.scrapeJobs.jobEnded', { ended, total })}
                  {review ? t('mediaAdmin.scrapeJobs.jobReviewSuffix', { count: review }) : ''}
                  {failed ? t('mediaAdmin.scrapeJobs.jobFailedSuffix', { count: failed }) : ''}
                </small>
              </span>
              <span
                className="media-task-state"
                data-state={job.state === 'running' ? 'running' : failed ? 'failed' : review ? 'review' : job.state}
              >
                {job.state === 'running'
                  ? t('mediaAdmin.aiJobs.state.running')
                  : failed
                    ? t('mediaAdmin.scrapeJobs.badgeHasFailed')
                    : review
                      ? t('mediaAdmin.scrapeJobs.badgeNeedsReview')
                      : nameOf(job.state)}
              </span>
              <Icon name="chevron-down" size={16} className="media-task-chevron" />
              {job.state === 'running' && (
                <progress
                  className="media-task-progress"
                  aria-label={t('mediaAdmin.scrapeJobs.matchProgress')}
                  max={total || 1}
                  value={ended}
                />
              )}
            </summary>
            {typeof job.created_at === 'number' && Number.isFinite(job.created_at) && (
              <p>
                {t('mediaAdmin.scrapeJobs.createdAt')}
                <time dateTime={new Date(job.created_at).toISOString()}>
                  {new Date(job.created_at).toLocaleString(locale, { hour12: false })}
                </time>
              </p>
            )}
            <p>
              {Object.entries(names)
                .flatMap(([state, key]) => {
                  const count = countState(job, state);
                  return count ? [`${t(key)} ${count}`] : [];
                })
                .join(' · ')}
            </p>
            {job.state === 'complete' && <p>{t('mediaAdmin.scrapeJobs.completeNote')}</p>}
            {job.state === 'running' ? (
              <button
                disabled={busy || jobsState !== 'ready'}
                onClick={() => void action('scrape-jobs/' + job.id + '/cancel', {})}
              >
                {t('mediaAdmin.scrapeJobs.cancelJob')}
              </button>
            ) : (
              <button
                disabled={
                  busy ||
                  jobsState !== 'ready' ||
                  running ||
                  !['failed', 'interrupted', 'cancelled'].some((state) => countState(job, state) > 0)
                }
                onClick={() =>
                  void (job.counts
                    ? action('scrape-jobs/' + encodeURIComponent(job.id) + '/retry', {})
                    : action('scrape-jobs', {
                        provider: job.provider,
                        itemIds: job.items
                          .filter((i) => ['failed', 'interrupted', 'cancelled'].includes(i.state))
                          .map((i) => i.itemId),
                      }))
                }
              >
                {t('mediaAdmin.scrapeJobs.retryIncomplete')}
              </button>
            )}
            {job.state !== 'running' && (
              <button disabled={busy || jobsState !== 'ready'} onClick={() => setDeleteId(job.id)}>
                {t('mediaAdmin.scrapeJobs.deleteJob')}
              </button>
            )}
            {openJobs.includes(job.id) && <JobResults job={job} api={api} navigate={navigate} />}
          </details>
        );
      })}
    </section>
  );
  return (
    <section className="media-scrape-manager" aria-label={t('mediaAdmin.scrapeJobs.managerAria')}>
      {errorText && (
        <p role="alert">
          {errorText}
          <button
            onClick={() => {
              setError(null);
              setRefresh((value) => value + 1);
              if (!providers.length) setProviderRetry((value) => value + 1);
            }}
          >
            {t('mediaAdmin.scrapeJobs.refresh')}
          </button>
        </p>
      )}
      <details ref={createForm} className="media-task-create" open>
        <summary>{t('mediaAdmin.scrapeJobs.createTitle')}</summary>
        <p className="media-task-lead">{t('mediaAdmin.scrapeJobs.createLead')}</p>
        <div className="media-form">
          <label>
            {t('mediaAdmin.pages.libraryLabel')}
            <MediaSelect
              aria-label={t('mediaAdmin.pages.libraryLabel')}
              value={libraryId}
              disabled={busy}
              onChange={(e) => {
                setSelected([]);
                setItems([]);
                setLoading(true);
                setLibraryId(e.currentTarget.value);
              }}
            >
              {libraries.map((lib) => (
                <option value={lib.id} key={lib.id}>
                  {lib.name}
                </option>
              ))}
            </MediaSelect>
          </label>
          <label>
            {t('mediaAdmin.matcher.providerAria')}
            <MediaSelect
              aria-label={t('mediaAdmin.matcher.providerAria')}
              value={provider}
              disabled={busy}
              onChange={(e) => {
                setSelected([]);
                setItems([]);
                setLoading(true);
                setProvider(e.currentTarget.value);
              }}
            >
              {!provider && (
                <option key="empty" value="">
                  {t('mediaAdmin.scrapeJobs.noProviderOption')}
                </option>
              )}
              {compatibleProviders.map((p) => (
                <option key={p.id} value={p.id} disabled={!p.configured}>
                  {p.configured ? p.label : t('mediaAdmin.matcher.providerUnconfigured', { label: p.label })}
                </option>
              ))}
            </MediaSelect>
          </label>
          <label>
            {t('mediaAdmin.create.kind')}
            <MediaSelect
              aria-label={t('mediaAdmin.create.kind')}
              value={kind}
              disabled={busy || !allowed.length}
              onChange={(e) => {
                setKind(e.currentTarget.value);
                setSelected([]);
                setOffset(0);
              }}
            >
              {!allowed.length && (
                <option key="empty" value="">
                  {t('mediaAdmin.scrapeJobs.noKindOption')}
                </option>
              )}
              {allowed.map((value) => (
                <option key={value} value={value}>
                  {nameOf(value)}
                </option>
              ))}
            </MediaSelect>
          </label>
          <label>
            {t('mediaAdmin.scrapeJobs.matchMode')}
            <MediaSelect
              aria-label={t('mediaAdmin.scrapeJobs.matchMode')}
              value={matchMode}
              disabled={busy}
              onChange={(e) => setMatchMode(e.currentTarget.value as 'strong' | 'first' | 'manual')}
            >
              <option value="strong">{t('mediaAdmin.scrapeJobs.modeStrong')}</option>
              <option value="first">{t('mediaAdmin.scrapeJobs.modeFirst')}</option>
              <option value="manual">{t('mediaAdmin.scrapeJobs.modeManual')}</option>
            </MediaSelect>
          </label>
        </div>
        {!provider && (
          <p role="status">
            {t('mediaAdmin.scrapeJobs.noProviderNote')}
            <button
              disabled={busy}
              onClick={() => {
                setError(null);
                setProviderRetry((value) => value + 1);
              }}
            >
              {t('mediaAdmin.matcher.recheckProviders')}
            </button>
          </p>
        )}
        <div className="media-scrape-selection-toolbar">
          <label className="media-scrape-search">
            {t('mediaAdmin.scrapeJobs.filterItems')}
            <input
              value={query}
              placeholder={t('mediaAdmin.scrapeJobs.filterPlaceholder')}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </label>
          <div>
            <button
              disabled={
                busy || loading || !visibleItems.some((item) => !selected.includes(item.id)) || selected.length >= 500
              }
              onClick={() =>
                setSelected((current) =>
                  [...new Set([...current, ...visibleItems.map((item) => item.id)])].slice(0, 500),
                )
              }
            >
              {t('mediaAdmin.scrapeJobs.selectPage')}
            </button>
            <button disabled={busy || loading || selectingAll} onClick={() => void selectAllResults()}>
              {selectingAll ? t('mediaAdmin.scrapeJobs.selectingAll') : t('mediaAdmin.scrapeJobs.selectAll')}
            </button>
            <button
              disabled={busy || loading || !visibleItems.some((item) => selected.includes(item.id))}
              onClick={() =>
                setSelected((current) => current.filter((id) => !visibleItems.some((item) => item.id === id)))
              }
            >
              {t('mediaAdmin.scrapeJobs.deselectPage')}
            </button>
            <button disabled={busy || !selected.length} onClick={() => setSelected([])}>
              {t('mediaAdmin.scrapeJobs.clearSelection')}
            </button>
          </div>
        </div>
        {loading ? (
          <FloatingNotice message={t('mediaAdmin.scrapeJobs.loadingItems')} busy />
        ) : (
          <div className="media-scrape-item-list">
            {visibleItems.map((item) => (
              <label className="media-user-option" key={item.id}>
                <input
                  type="checkbox"
                  disabled={busy || (!selected.includes(item.id) && selected.length >= 500)}
                  checked={selected.includes(item.id)}
                  onChange={(e) =>
                    setSelected((current) =>
                      e.currentTarget.checked ? [...current, item.id] : current.filter((id) => id !== item.id),
                    )
                  }
                />
                <span>{item.title}</span>
              </label>
            ))}
            {!visibleItems.length && <p role="status">{t('mediaAdmin.scrapeJobs.noMatchingItems')}</p>}
          </div>
        )}
        {total > 60 && (
          <nav className="media-scrape-selection-pager" aria-label={t('mediaAdmin.scrapeJobs.itemsPages')}>
            <button disabled={loading || offset === 0} onClick={() => setOffset((value) => Math.max(0, value - 60))}>
              {t('mediaAdmin.order.previous')}
            </button>
            <span>
              {Math.floor(offset / 60) + 1} / {Math.ceil(total / 60)}
            </span>
            <button disabled={loading || offset + 60 >= total} onClick={() => setOffset((value) => value + 60)}>
              {t('mediaAdmin.order.next')}
            </button>
          </nav>
        )}
        <div className="media-scrape-selection-footer">
          <span>
            {t('mediaAdmin.scrapeJobs.totalItems', { count: total })} ·{' '}
            <strong>{t('mediaAdmin.scrapeJobs.selectedCount', { count: selected.length })}</strong>
            {running ? t('mediaAdmin.scrapeJobs.runningSuffix') : ''}
          </span>
          <button
            className="media-primary"
            disabled={
              busy || loading || jobsState !== 'ready' || running || !selected.length || !allowed.includes(kind)
            }
            onClick={() =>
              void action('scrape-jobs', {
                provider,
                itemIds: selected,
                ...(matchMode !== 'strong' ? { matchMode } : {}),
              })
            }
          >
            {t('mediaAdmin.scrapeJobs.startBatch')}
          </button>
        </div>
      </details>
      {taskHistory}
      {deleteId && (
        <ConfirmSheet
          danger
          title={t('mediaAdmin.scrapeJobs.deleteTitle')}
          text={t('mediaAdmin.scrapeJobs.deleteText')}
          confirmText={t('mediaAdmin.scrapeJobs.deleteConfirm')}
          cancelText={t('common.action.cancel')}
          onCancel={() => setDeleteId('')}
          onConfirm={() => {
            const id = deleteId;
            setDeleteId('');
            void action('scrape-jobs/' + encodeURIComponent(id), undefined, 'DELETE');
          }}
        />
      )}
    </section>
  );
}
