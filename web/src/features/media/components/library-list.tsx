import { useEffect, useState } from 'react';
import { Icon, type IconName } from '../../../ui/icon.tsx';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import type { Library, MediaApi, ScanJob } from '../api/media-api.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { scanFeedback } from './scan-feedback.ts';
import { formatDate, getLocale, t as translate, useI18n } from '../../../shared/i18n/index.ts';
interface Summary {
  id: string;
  root: string;
  counts: Record<string, number>;
  chapters: number;
  missingFiles: number;
}
export interface LibraryListPosition {
  query: string;
  page: number;
}
const labels = {
  video: 'common.channel.video',
  music: 'common.channel.music',
  audiobook: 'common.channel.audiobook',
} as const;
const icons: Record<string, IconName> = { video: 'video', music: 'music', audiobook: 'audiobook' };
const count = (library: Library, summary: Summary) =>
  library.kind === 'video'
    ? translate('mediaAdmin.libraryList.videoSummary', {
        movies: translate('mediaAdmin.libraryList.movieCount', { count: summary.counts.movie || 0 }),
        series: translate('mediaAdmin.libraryList.seriesCount', { count: summary.counts.series || 0 }),
      })
    : library.kind === 'music'
      ? translate('mediaAdmin.libraryList.musicSummary', {
          albums: translate('mediaAdmin.libraryList.albumCount', { count: summary.counts.album || 0 }),
          tracks: translate('mediaAdmin.libraryList.trackCount', { count: summary.counts.track || 0 }),
        })
      : translate('mediaAdmin.libraryList.audiobookSummary', {
          books: translate('mediaAdmin.libraryList.audiobookCount', { count: summary.counts.audiobook || 0 }),
          chapters: translate('mediaAdmin.libraryList.chapterCount', { count: summary.chapters }),
        });
/** "今天 09:12", "昨天 21:40", or "3月8日 09:12": when the last scan finished. */
export function scanTime(at: number, now = Date.now()): string {
  const date = new Date(at),
    day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((day(new Date(now)) - day(date)) / 86400000);
  if (days === 0) return translate('mediaAdmin.libraryList.scanTimeToday', { time: clock });
  if (days === 1) return translate('mediaAdmin.libraryList.scanTimeYesterday', { time: clock });
  const dayLabel =
    getLocale() === 'zh-CN'
      ? translate('mediaAdmin.libraryList.scanTimeMonthDay', { month: date.getMonth() + 1, day: date.getDate() })
      : formatDate(at, { month: 'short', day: 'numeric' });
  return translate('mediaAdmin.libraryList.scanTimeDate', { date: dayLabel, time: clock });
}
/**
 * The latest scan of one library, as prototype 20 draws it: a running scan with its
 * share of files processed and 取消; a failed one with what went wrong, 重试 and 查看详情;
 * otherwise when it last finished, beside 重新扫描.
 */
function ScanState({
  job,
  busy,
  onScan,
  onCancel,
  onDetails,
}: {
  job: ScanJob | undefined;
  busy: boolean;
  onScan: () => void;
  onCancel?: (job: ScanJob) => void;
  onDetails?: () => void;
}) {
  const { t } = useI18n();
  if (job && (job.state === 'running' || job.state === 'queued')) {
    const percent = job.total ? Math.min(100, Math.round((job.inspected / job.total) * 100)) : null;
    return (
      <div className="media-library-scan" data-state="running">
        <span role="status">
          {job.state === 'queued'
            ? t('mediaAdmin.libraryList.scanQueued')
            : percent !== null
              ? t('mediaAdmin.libraryList.scanPercent', { percent })
              : t('mediaAdmin.libraryList.scanInspected', { count: job.inspected })}
        </span>
        <progress
          className="media-library-progress"
          max={100}
          {...(percent !== null ? { value: percent } : {})}
          aria-label={t('mediaAdmin.libraryList.scanProgress')}
        />
        {onCancel && (
          <button disabled={busy} onClick={() => onCancel(job)}>
            {t('common.action.cancel')}
          </button>
        )}
      </div>
    );
  }
  if (job?.state === 'failed')
    return (
      <div className="media-library-scan" data-state="failed">
        <span className="media-library-scan-error" role="alert">
          {scanFeedback(job.error)}
        </span>
        <span className="media-library-scan-actions">
          {onDetails && (
            <button className="media-library-details" onClick={onDetails}>
              {t('mediaAdmin.libraryList.viewDetails')}
            </button>
          )}
          <button disabled={busy} onClick={onScan}>
            {t('common.action.retry')}
          </button>
        </span>
      </div>
    );
  return (
    <div className="media-library-scan" data-state="idle">
      {job?.finishedAt ? (
        <span className="media-library-scan-time">
          {job.state === 'cancelled'
            ? t('mediaAdmin.libraryList.lastScanCancelled', { time: scanTime(job.finishedAt) })
            : t('mediaAdmin.libraryList.lastScan', { time: scanTime(job.finishedAt) })}
        </span>
      ) : job ? null : (
        <span className="media-library-scan-time">{t('mediaAdmin.libraryList.notScanned')}</span>
      )}
      <button disabled={busy} onClick={onScan}>
        {job ? t('mediaAdmin.libraryList.rescan') : t('mediaAdmin.libraryList.startScan')}
      </button>
    </div>
  );
}
export function MediaLibraryList({
  api,
  libraries,
  busy,
  position,
  onPosition,
  onEdit,
  onScan,
  onPermissions,
  jobs,
  onCancel,
  onDetails,
}: {
  api: MediaApi;
  libraries: Library[];
  busy: boolean;
  position: LibraryListPosition;
  onPosition: (position: LibraryListPosition) => void;
  onEdit: (library: Library) => void;
  onScan: (id: string) => void;
  onPermissions: (library: Library) => void;
  onJobs?: (id: string) => void;
  /** Latest scan per library (GET scan-jobs); without it the row only offers 重新扫描. */
  jobs?: ScanJob[];
  onCancel?: (job: ScanJob) => void;
  onDetails?: (library: Library) => void;
}) {
  const { t } = useI18n();
  const latest = new Map((jobs ?? []).filter((job) => job.libraryId).map((job) => [job.libraryId!, job]));
  const [summaries, setSummaries] = useState<Summary[]>([]),
    [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading'),
    [retry, setRetry] = useState(0);
  const ids = libraries.map((row) => row.id).join(',');
  useEffect(() => {
    const abort = new AbortController();
    setStatus('loading');
    setSummaries([]);
    void api
      .request<{ items: Summary[] }>('library-summaries', 'GET', undefined, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) {
          setSummaries(result.items);
          setStatus('ready');
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus('error');
      });
    return () => abort.abort();
  }, [api, ids, retry]);
  const summariesById = new Map(summaries.map((summary) => [summary.id, summary]));
  const filtered = libraries.filter((library) =>
    [library.name, t(labels[library.kind]), summariesById.get(library.id)?.root]
      .join(' ')
      .toLocaleLowerCase()
      .includes(position.query.trim().toLocaleLowerCase()),
  );
  const last = Math.max(0, Math.ceil(filtered.length / 30) - 1),
    page = Math.min(position.page, last);
  return (
    <section aria-label={t('mediaAdmin.pages.allLibraries')}>
      {(libraries.length > 10 || position.query) && (
        <div className="media-library-find">
          <label>
            {t('mediaAdmin.libraryList.find')}
            <input
              type="search"
              value={position.query}
              placeholder={t('mediaAdmin.libraryList.findPlaceholder')}
              onInput={(event) => onPosition({ query: event.currentTarget.value, page: 0 })}
            />
          </label>
          <small>{t('mediaAdmin.libraryList.matchCount', { count: filtered.length })}</small>
        </div>
      )}
      {status === 'loading' && <FloatingNotice message={t('mediaAdmin.libraryList.loadingSummaries')} busy />}
      {status === 'error' && (
        <div className="media-error" role="alert">
          <p>{t('mediaAdmin.libraryList.summaryFailed')}</p>
          <button onClick={() => setRetry((value) => value + 1)}>{t('mediaAdmin.libraryList.retrySummary')}</button>
        </div>
      )}
      <div className="media-library-list">
        {filtered.slice(page * 30, page * 30 + 30).map((library) => {
          const summary = summariesById.get(library.id),
            glyph = icons[library.kind] ?? 'folder';
          return (
            <div className="media-library-row" data-kind={library.kind} key={library.id}>
              <span className="media-library-icon" aria-hidden="true">
                <Icon name={glyph} size={20} />
              </span>
              <span className="media-library-copy">
                <strong>
                  <span className="media-library-name">{library.name}</span>{' '}
                  <em className="media-library-kind">{t(labels[library.kind])}</em>
                  {library.access !== 'all' && (
                    <em className="media-library-kind" data-access="restricted">
                      {t('mediaAdmin.permissions.restricted')}
                    </em>
                  )}
                </strong>
                {summary ? (
                  <>
                    <small>{count(library, summary)}</small>
                    <small className="media-library-directory" title={summary.root}>
                      {library.storage === 'openlist' ? 'OpenList · ' : ''}
                      {summary.root}
                    </small>
                  </>
                ) : status === 'ready' ? (
                  <small>{t('mediaAdmin.libraryList.directoryUnavailable')}</small>
                ) : null}
              </span>
              <ActionMenu
                className="media-library-actions media-icon-button"
                label={t('mediaAdmin.libraryList.actionsLabel', { name: library.name })}
                title={library.name}
                items={[
                  { label: t('mediaAdmin.pages.editLibrary'), disabled: busy, onSelect: () => onEdit(library) },
                  { label: t('mediaAdmin.pages.permissionsTitle'), onSelect: () => onPermissions(library) },
                  ...(onDetails
                    ? [{ label: t('mediaAdmin.pages.scanHistory'), onSelect: () => onDetails(library) }]
                    : []),
                ]}
              />
              <footer className="media-library-footer">
                <span
                  className="media-library-missing"
                  data-missing={summary && summary.missingFiles > 0 ? 'true' : undefined}
                >
                  {summary
                    ? summary.missingFiles > 0
                      ? t('mediaAdmin.libraryList.missingFiles', { count: summary.missingFiles })
                      : t('mediaAdmin.libraryList.noMissingFiles')
                    : t('mediaAdmin.libraryList.summaryUnavailable')}
                </span>
                {jobs ? (
                  <ScanState
                    job={latest.get(library.id)}
                    busy={busy}
                    onScan={() => onScan(library.id)}
                    {...(onCancel ? { onCancel } : {})}
                    {...(onDetails ? { onDetails: () => onDetails(library) } : {})}
                  />
                ) : (
                  <button disabled={busy} onClick={() => onScan(library.id)}>
                    {t('mediaAdmin.libraryList.rescan')}
                  </button>
                )}
              </footer>
            </div>
          );
        })}
      </div>
      {!filtered.length && !!libraries.length && (
        <p className="media-manager-note">
          {t('mediaAdmin.libraryList.noMatch')}
          <button onClick={() => onPosition({ query: '', page: 0 })}>{t('mediaAdmin.libraryList.clearFind')}</button>
        </p>
      )}
      {last > 0 && (
        <nav className="media-toolbar" aria-label={t('mediaAdmin.libraryList.pages')}>
          <button disabled={!page} onClick={() => onPosition({ ...position, page: page - 1 })}>
            {t('mediaAdmin.order.previous')}
          </button>
          <span>
            {page + 1} / {last + 1}
          </span>
          <button disabled={page === last} onClick={() => onPosition({ ...position, page: page + 1 })}>
            {t('mediaAdmin.order.next')}
          </button>
        </nav>
      )}
    </section>
  );
}
