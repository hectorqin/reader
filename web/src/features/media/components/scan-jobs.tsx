import { Icon } from '../../../ui/icon.tsx';
import { useState } from 'react';
import type { Library, ScanJob } from '../api/media-api.ts';
import { scanFeedback } from './scan-feedback.ts';
import { scanTime } from './library-list.tsx';
import { t as translate, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const states = {
  queued: 'mediaAdmin.scanJobs.state.queued',
  running: 'mediaAdmin.scanJobs.state.running',
  complete: 'mediaAdmin.scanJobs.state.complete',
  failed: 'mediaAdmin.scanJobs.state.failed',
  cancelled: 'mediaAdmin.scanJobs.state.cancelled',
} as const satisfies Record<string, MessageKey>;
const phases = {
  list: 'mediaAdmin.scanJobs.phase.list',
  probe: 'mediaAdmin.scanJobs.phase.probe',
  stat: 'mediaAdmin.scanJobs.phase.stat',
  metadata: 'mediaAdmin.scanJobs.phase.metadata',
  publish: 'mediaAdmin.scanJobs.phase.publish',
} as const satisfies Record<string, MessageKey>;
const duration = (ms: number) => translate('mediaAdmin.aiJobs.seconds', { seconds: (ms / 1000).toFixed(1) });
export function ScanJobs({
  jobs,
  libraryName,
  libraries,
  busy,
  onCancel,
  onRetry = () => {},
  onDelete = () => {},
}: {
  jobs: ScanJob[];
  libraryName: string;
  libraries?: Library[];
  busy: boolean;
  onCancel: (id: string) => void;
  onRetry?: (libraryId?: string) => void;
  onDelete?: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(0),
    last = Math.max(0, Math.ceil(jobs.length / 30) - 1),
    current = Math.min(page, last);
  const scanningFor = (libraryId?: string) =>
    jobs.some(
      (job) =>
        (job.state === 'running' || job.state === 'queued') &&
        (!libraryId || !job.libraryId || job.libraryId === libraryId),
    );
  const stateLabel = (state: string) =>
    Object.hasOwn(states, state) ? t(states[state as keyof typeof states]) : state;
  const phaseLabel = (phase: string) =>
    Object.hasOwn(phases, phase) ? t(phases[phase as keyof typeof phases]) : phase;
  if (!jobs.length) return <p className="media-task-empty">{t('mediaAdmin.scanJobs.empty')}</p>;
  return (
    <div className="media-scan-jobs">
      {jobs.slice(current * 30, current * 30 + 30).map((job) => (
        <article className={'media-scan-job' + (job.state === 'running' ? ' is-running' : '')} key={job.id}>
          <div className="media-task-copy">
            <strong>
              {t('mediaAdmin.scanJobs.title', {
                library: libraries?.find((library) => library.id === job.libraryId)?.name || libraryName,
              })}
            </strong>
            <small>
              {t('mediaAdmin.scanJobs.inspected', { count: job.inspected })}
              {job.finishedAt
                ? ` · ${scanTime(job.finishedAt)}`
                : job.startedAt
                  ? t('mediaAdmin.scanJobs.startedAt', { time: scanTime(job.startedAt) })
                  : ''}
            </small>
          </div>
          <span className="media-task-state" data-state={job.state}>
            {stateLabel(job.state)}
          </span>
          {['running', 'queued'].includes(job.state) ? (
            <button
              className="media-task-icon"
              aria-label={t('mediaAdmin.scanJobs.cancel')}
              title={t('mediaAdmin.scanJobs.cancel')}
              disabled={busy}
              onClick={() => onCancel(job.id)}
            >
              <Icon name="close" size={18} />
            </button>
          ) : (
            <button
              className="media-task-icon"
              aria-label={t('mediaAdmin.scanJobs.delete')}
              title={t('mediaAdmin.scanJobs.delete')}
              disabled={busy}
              onClick={() => onDelete(job.id)}
            >
              <Icon name="trash" size={16} />
            </button>
          )}
          {job.state === 'running' && (
            <progress
              className="media-task-progress"
              aria-label={t('mediaAdmin.libraryList.scanProgress')}
              max={100}
              {...(job.total ? { value: Math.min(100, Math.round((job.inspected / job.total) * 100)) } : {})}
            />
          )}
          {job.diagnostics && (
            <div className="media-task-note">
              <p>
                {t('mediaAdmin.scanJobs.elapsed', { duration: duration(job.diagnostics.elapsedMs) })}
                {job.diagnostics.elapsedMs > 0
                  ? t('mediaAdmin.scanJobs.rate', {
                      rate: ((job.inspected * 1000) / job.diagnostics.elapsedMs).toFixed(1),
                    })
                  : ''}
              </p>
              {job.state === 'running' &&
                job.diagnostics.active.map((activity, index) => (
                  <p key={index}>
                    {phaseLabel(activity.phase)}
                    {activity.ref ? ` · ${activity.ref}` : ''}
                    {t('mediaAdmin.scanJobs.waiting', { duration: duration(activity.elapsedMs) })}
                  </p>
                ))}
              <details>
                <summary>{t('mediaAdmin.scanJobs.logsSummary')}</summary>
                <p>
                  {t('mediaAdmin.scanJobs.timings', {
                    timings: Object.entries(job.diagnostics.timings)
                      .map(([phase, ms]) => `${phaseLabel(phase)} ${duration(ms)}`)
                      .join(' · '),
                  })}
                </p>
                <ol>
                  {job.diagnostics.logs.map((log, index) => (
                    <li key={index}>
                      <time>{new Date(log.at).toLocaleTimeString(locale)}</time> {log.message}
                    </li>
                  ))}
                </ol>
              </details>
            </div>
          )}
          {job.error && <p className="media-task-note media-task-error">{scanFeedback(job.error)}</p>}
          {job.state === 'failed' && (
            <button
              className="media-task-retry"
              aria-label={t('mediaAdmin.scanJobs.retryAria')}
              title={
                scanningFor(job.libraryId) ? t('mediaAdmin.scanJobs.waitRunning') : t('mediaAdmin.scanJobs.retryAria')
              }
              disabled={busy || scanningFor(job.libraryId)}
              onClick={() => onRetry(job.libraryId)}
            >
              <Icon name="refresh" size={16} />
              <span>{t('common.action.retry')}</span>
            </button>
          )}
        </article>
      ))}
      {last > 0 && (
        <nav className="media-toolbar" aria-label={t('mediaAdmin.scanJobs.pages')}>
          <button disabled={!current} onClick={() => setPage(current - 1)}>
            {t('mediaAdmin.order.previous')}
          </button>
          <span>
            {current + 1} / {last + 1}
          </span>
          <button disabled={current === last} onClick={() => setPage(current + 1)}>
            {t('mediaAdmin.order.next')}
          </button>
        </nav>
      )}
    </div>
  );
}
