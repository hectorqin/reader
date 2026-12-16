import { Icon } from '../../../ui/icon.tsx';
import { MediaSelect } from './select.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Detail, MediaApi } from '../api/media-api.ts';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { ApiError } from '../../../api/errors.ts';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { formatApiError, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const evidenceLabels = {
  strong: 'mediaAdmin.matcher.evidence.strong',
  review: 'mediaAdmin.matcher.evidence.review',
  conflict: 'mediaAdmin.matcher.evidence.conflict',
} as const satisfies Record<'strong' | 'review' | 'conflict', MessageKey>;

interface Provider {
  id: string;
  label: string;
  kinds: string[];
  configured: boolean;
}
interface Candidate {
  candidateId: string;
  provider: string;
  externalId: string;
  title: string;
  year?: number;
  artist?: string;
  description?: string;
  evidence?: { level: 'strong' | 'review' | 'conflict'; reasons: string[] };
}

/** Matching stays explicit; searching never applies a candidate by itself. */
export function MetadataMatcher({
  api,
  item,
  onUpdated,
  layout = 'inline',
  onBusyChange,
}: {
  api: MediaApi;
  item: Detail;
  onUpdated: (item: Detail) => void;
  layout?: 'inline' | 'page';
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [provider, setProvider] = useState('');
  const [query, setQuery] = useState(item.title);
  const [artist, setArtist] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [searched, setSearched] = useState(false);
  // `selected` is only ever set by pressing a candidate's button: it opens the confirm sheet.
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [confirmUnmatch, setConfirmUnmatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<null | { kind: 'ambiguous' } | { kind: 'cause'; cause: unknown }>(null);
  const [loadError, setLoadError] = useState<
    '' | 'mediaAdmin.matcher.loadProvidersFailed' | 'mediaAdmin.matcher.loadSavedFailed'
  >('');
  const [loadCause, setLoadCause] = useState<unknown>();
  const [loadRetry, setLoadRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [jobNotice, setJobNotice] = useState<'' | 'mediaAdmin.matcher.childJobCreated'>('');
  const abort = useRef<AbortController | null>(null);
  const previewGeneration = useRef(0);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    setQuery(item.title);
    setArtist('');
  }, [item.id, item.kind]);

  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    const generation = ++previewGeneration.current;
    setProvider('');
    setCandidates([]);
    setSelected(null);
    setConfirmUnmatch(false);
    setSearched(false);
    setProviders([]);
    setError(null);
    setLoadError('');
    setLoadCause(undefined);
    setBusy(false);
    setJobNotice('');
    setLoading(true);
    const available = api
      .request<{ items: Provider[] }>('metadata/providers', 'GET', undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return [];
        const supported = result.items.filter((p) => p.kinds.includes(item.kind));
        setProviders(supported);
        if (generation === previewGeneration.current) setProvider(supported.find((p) => p.configured)?.id || '');
        return supported;
      })
      .catch((error) => {
        if (!controller.signal.aborted && generation === previewGeneration.current) {
          setLoadError('mediaAdmin.matcher.loadProvidersFailed');
          setLoadCause(error);
        }
        return [];
      });
    const savedRead = api
      .request<{ items: Candidate[] }>(`items/${item.id}/matches`, 'GET', undefined, controller.signal)
      .then(async (result) => {
        const supported = await available;
        if (controller.signal.aborted || generation !== previewGeneration.current) return;
        const saved = result.items.filter(
          (candidate) =>
            typeof candidate.candidateId === 'string' &&
            typeof candidate.title === 'string' &&
            supported.some((p) => p.id === candidate.provider && p.configured),
        );
        if (saved.length) {
          setProvider(saved[0]!.provider);
          setCandidates(saved);
          setSearched(true);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted && generation === previewGeneration.current) {
          setLoadError('mediaAdmin.matcher.loadSavedFailed');
          setLoadCause(error);
        }
      });
    void Promise.all([available, savedRead]).finally(() => {
      if (!controller.signal.aborted && generation === previewGeneration.current) setLoading(false);
    });
    return () => controller.abort();
  }, [api, item.id, item.kind, loadRetry]);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    const signal = abort.current?.signal;
    if (!signal || signal.aborted || busy) return;
    ++previewGeneration.current;
    setBusy(true);
    setError(null);
    setLoadError('');
    setLoading(false);
    try {
      await action(signal);
    } catch (reason) {
      if (!signal.aborted) setError({ kind: 'cause', cause: reason });
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const errorText = !error
    ? ''
    : error.kind === 'ambiguous'
      ? t('mediaAdmin.matcher.autoMatchAmbiguous')
      : error.cause instanceof ApiError && error.cause.kind === 'offline'
        ? t('mediaAdmin.matcher.offline')
        : error.cause instanceof Error
          ? formatApiError(error.cause)
          : t('mediaAdmin.matcher.scrapeFailed');
  const loadErrorText = loadError ? t(loadError) : '';
  const jobNoticeText = jobNotice ? t(jobNotice) : '';

  const match = item.metadata.onlineMatch as { provider: string; externalId: string } | undefined;
  const child = provider === 'tmdb' && ['season', 'episode'].includes(item.kind);
  const supportsArtist = provider === 'musicbrainz' && ['track', 'album'].includes(item.kind);
  const Wrapper = layout === 'page' ? 'section' : 'details';
  const headingText = (
    <>
      {t('mediaAdmin.matcher.heading')}
      {candidates.length > 0 && t('mediaAdmin.matcher.pendingCandidates', { count: candidates.length })}
      {loadError && t('mediaAdmin.matcher.loadFailedSuffix')}
    </>
  );
  return (
    <Wrapper className="media-metadata-matcher" data-layout={layout}>
      {layout === 'inline' ? (
        <summary>{headingText}</summary>
      ) : (
        <div className="media-match-intro">
          <p>{headingText}</p>
          <h1>{item.title}</h1>
        </div>
      )}
      {loadErrorText && (
        <MediaScreenError
          error={loadCause}
          message={loadErrorText}
          busy={busy}
          retryLabel={t('mediaAdmin.matcher.retryLoad')}
          onRetry={() => setLoadRetry((value) => value + 1)}
        />
      )}
      {item.kind === 'series' && match?.provider === 'tmdb' && <p>{t('mediaAdmin.matcher.seriesParentNote')}</p>}
      {item.kind === 'series' && match?.provider === 'tmdb' && (
        <>
          <button
            disabled={busy}
            onClick={() =>
              void run(async (signal) => {
                setJobNotice('');
                await api.request(`items/${item.id}/child-scrape-job`, 'POST', {}, signal);
                if (!signal.aborted) setJobNotice('mediaAdmin.matcher.childJobCreated');
              })
            }
          >
            {t('mediaAdmin.matcher.fetchChildCandidates')}
          </button>
          {jobNoticeText && <p role="status">{jobNoticeText}</p>}
        </>
      )}
      {match && (
        <p>
          {t('mediaAdmin.matcher.currentMatch', { provider: match.provider, externalId: match.externalId })}{' '}
          <button disabled={busy} onClick={() => setConfirmUnmatch(true)}>
            {t('mediaAdmin.matcher.unmatch')}
          </button>
        </p>
      )}
      {confirmUnmatch && (
        <ConfirmSheet
          danger
          title={t('mediaAdmin.matcher.unmatch')}
          busy={busy}
          confirmText={t('mediaAdmin.matcher.unmatchConfirm')}
          text={
            item.kind === 'series'
              ? t('mediaAdmin.matcher.unmatchSeriesText', {
                  title: item.title,
                  provider: match?.provider ?? '',
                })
              : t('mediaAdmin.matcher.unmatchText', {
                  title: item.title,
                  provider: match?.provider ?? '',
                })
          }
          onCancel={() => setConfirmUnmatch(false)}
          onConfirm={() =>
            void run(async (signal) => {
              const detail = await api.request<Detail>(`items/${item.id}/match`, 'DELETE', undefined, signal);
              if (!signal.aborted) {
                onUpdated(detail);
                setCandidates([]);
                setSelected(null);
                setSearched(false);
                setConfirmUnmatch(false);
              }
            })
          }
        />
      )}
      <p>{child ? t('mediaAdmin.matcher.childSearchNote') : t('mediaAdmin.matcher.searchNote')}</p>
      <form
        className="media-form media-match-search"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async (signal) => {
            setSelected(null);
            setCandidates([]);
            setSearched(false);
            const result = await api.request<{ items: Candidate[] }>(
              `items/${item.id}/matches`,
              'POST',
              { provider, query, ...(supportsArtist && artist.trim() ? { artist: artist.trim() } : {}) },
              signal,
            );
            if (!signal.aborted) {
              setCandidates(result.items);
              setSearched(true);
            }
          });
        }}
      >
        <label>
          {t('mediaAdmin.resource.source')}
          <MediaSelect
            aria-label={t('mediaAdmin.matcher.providerAria')}
            value={provider}
            disabled={busy}
            onChange={(e) => {
              ++previewGeneration.current;
              setLoading(false);
              setProvider(e.currentTarget.value);
              setCandidates([]);
              setSelected(null);
              setSearched(false);
              setError(null);
            }}
          >
            {!provider && (
              <option key="empty" value="">
                {t('mediaAdmin.matcher.chooseProvider')}
              </option>
            )}
            {providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.configured}>
                {p.configured ? p.label : t('mediaAdmin.matcher.providerUnconfigured', { label: p.label })}
              </option>
            ))}
          </MediaSelect>
        </label>
        {!child && (
          <label>
            {t('mediaAdmin.matcher.query')}
            <input
              aria-label={t('mediaAdmin.matcher.queryAria')}
              value={query}
              required
              maxLength={200}
              disabled={busy}
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </label>
        )}
        {supportsArtist && (
          <label>
            {t('mediaAdmin.matcher.artistOptional')}
            <input
              aria-label={t('mediaAdmin.matcher.artistAria')}
              value={artist}
              maxLength={200}
              disabled={busy}
              onInput={(event) => setArtist(event.currentTarget.value)}
            />
            <small>{t('mediaAdmin.matcher.artistHint')}</small>
          </label>
        )}
        <button className="media-primary" disabled={busy || !provider || !query.trim()} type="submit">
          {child ? t('mediaAdmin.matcher.fetchChild') : t('mediaAdmin.matcher.searchCandidates')}
        </button>
        {/* A primary way to match, so it sits beside 搜索候选 rather than behind a disclosure. */}
        {!child && (
          <div className="media-auto-match">
            <button
              disabled={busy || !provider || !!match}
              type="button"
              onClick={() =>
                void run(async (signal) => {
                  setSelected(null);
                  setCandidates([]);
                  setSearched(false);
                  const result = await api.request<{ status: string; item?: Detail; items?: Candidate[] }>(
                    `items/${item.id}/auto-match`,
                    'POST',
                    { provider },
                    signal,
                  );
                  if (signal.aborted) return;
                  if (result.item) onUpdated(result.item);
                  else {
                    const next = result.items || [];
                    setCandidates(next);
                    setSearched(true);
                    setError(result.status === 'unmatched' ? null : { kind: 'ambiguous' });
                  }
                })
              }
            >
              {t('mediaAdmin.matcher.autoMatch')}
            </button>
            <small>{t('mediaAdmin.matcher.autoMatchHint')}</small>
          </div>
        )}
      </form>
      {!loading && !loadError && !provider && (
        <div className="media-match-unavailable" role="status">
          <Icon name="search" size={24} />
          <strong>
            {providers.length
              ? t('mediaAdmin.matcher.noConfiguredProvider')
              : t('mediaAdmin.matcher.noSupportedProvider')}
          </strong>
          <p>
            {providers.length
              ? t('mediaAdmin.matcher.noConfiguredProviderHint')
              : t('mediaAdmin.matcher.noSupportedProviderHint')}
          </p>
          {providers.length > 0 && (
            <button type="button" disabled={busy} onClick={() => setLoadRetry((value) => value + 1)}>
              {t('mediaAdmin.matcher.recheckProviders')}
            </button>
          )}
        </div>
      )}
      {loading && <MediaLoading layout="list" label={t('mediaAdmin.matcher.loading')} count={2} />}
      {errorText && (
        <p className="media-error" role="alert">
          {errorText}
        </p>
      )}
      {busy && <FloatingNotice message={t('mediaAdmin.matcher.processing')} busy />}
      {searched && candidates.length === 0 && <p>{t('mediaAdmin.matcher.noCandidates')}</p>}
      {layout === 'page' && <h2>{t('mediaAdmin.matcher.candidatesHeading')}</h2>}
      {candidates.map((candidate) => (
        <div className="media-row media-match-candidate" key={candidate.candidateId}>
          {layout === 'page' && (
            <div className="media-match-placeholder" aria-hidden="true">
              <Icon name="search" size={20} />
            </div>
          )}
          <div className="media-match-copy">
            <strong>{candidate.title}</strong>
            <small>
              {candidate.year || ''} {candidate.artist || ''} · {candidate.provider} / {candidate.externalId}
            </small>
            {candidate.evidence && (
              <small>
                {t('mediaAdmin.matcher.evidenceLine', {
                  level: t(evidenceLabels[candidate.evidence.level]),
                  reasons: candidate.evidence.reasons.join(t('mediaAdmin.listSeparator')),
                })}
              </small>
            )}
            {candidate.description && (
              <small className="media-match-excerpt">
                {candidate.description.length > 160 ? candidate.description.slice(0, 160) + '…' : candidate.description}
              </small>
            )}
            {candidate.description && candidate.description.length > 160 && (
              <details className="media-match-description">
                <summary>{t('mediaAdmin.matcher.fullDescription')}</summary>
                <p tabIndex={0} aria-label={t('mediaAdmin.matcher.fullDescriptionAria')}>
                  {candidate.description}
                </p>
              </details>
            )}
          </div>
          <button
            aria-label={
              layout === 'page'
                ? t('mediaAdmin.matcher.selectAria', { title: candidate.title })
                : t('mediaAdmin.matcher.previewAria', { title: candidate.title })
            }
            disabled={busy}
            onClick={() => setSelected(candidate)}
          >
            {layout === 'page' ? t('mediaAdmin.matcher.select') : t('mediaAdmin.matcher.preview')}
          </button>
        </div>
      ))}
      {selected && (
        <ConfirmSheet
          title={t('mediaAdmin.matcher.confirmTitle')}
          busy={busy}
          confirmText={t('mediaAdmin.matcher.confirm')}
          text={t('mediaAdmin.matcher.confirmText', { title: item.title, target: selected.title })}
          onCancel={() => setSelected(null)}
          onConfirm={() =>
            void run(async (signal) => {
              const detail = await api.request<Detail>(
                `items/${item.id}/match`,
                'PUT',
                { candidateId: selected.candidateId },
                signal,
              );
              if (!signal.aborted) {
                onUpdated(detail);
                setSelected(null);
                setCandidates([]);
                setSearched(false);
              }
            })
          }
        />
      )}
      <small>{t('mediaAdmin.matcher.attribution')}</small>
    </Wrapper>
  );
}
