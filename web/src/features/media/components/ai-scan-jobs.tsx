import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useState } from 'react';
import type { AiScanBatch, AiScanJob, Library, MediaApi } from '../api/media-api.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { t as translate, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const labels = {
  queued: 'mediaAdmin.aiJobs.state.queued',
  running: 'mediaAdmin.aiJobs.state.running',
  complete: 'mediaAdmin.aiJobs.state.complete',
  failed: 'mediaAdmin.aiJobs.state.failed',
} as const satisfies Record<string, MessageKey>;
const category = {
  movie: 'mediaAdmin.aiJobs.category.movie',
  series: 'mediaAdmin.aiJobs.category.series',
  music: 'mediaAdmin.aiJobs.category.music',
  audiobook: 'mediaAdmin.aiJobs.category.audiobook',
  other: 'mediaAdmin.aiJobs.category.other',
} as const satisfies Record<string, MessageKey>;
const elapsed = (job: AiScanJob) =>
  translate('mediaAdmin.aiJobs.seconds', {
    seconds: (((job.finishedAt ?? Date.now()) - job.startedAt) / 1000).toFixed(1),
  });
function Batch({ batch }: { batch: AiScanBatch }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const stateLabel =
    batch.state === 'complete' ? t(labels.complete) : batch.state === 'failed' ? t(labels.failed) : t(labels.running);
  return (
    <article className="media-ai-batch">
      <button className="media-ai-batch-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <Icon name="chevron-down" size={16} /> : <Icon name="chevron-right" size={16} />}
        {t('mediaAdmin.aiJobs.batchSummary', {
          batch: batch.batch,
          paths: t('mediaAdmin.aiJobs.pathCount', { count: batch.pathCount }),
          state: stateLabel,
        })}
      </button>
      {open && (
        <div className="media-ai-batch-detail">
          <p>{t('mediaAdmin.aiJobs.paths', { paths: batch.paths.join(t('mediaAdmin.listSeparator')) })}</p>
          {batch.error && <p className="media-error">{batch.error}</p>}
          {batch.raw && (
            <details open>
              <summary>{t('mediaAdmin.aiJobs.rawResponse')}</summary>
              <pre>{batch.raw}</pre>
            </details>
          )}
          <details>
            <summary>{t('mediaAdmin.aiJobs.parsedResults', { count: batch.items.length })}</summary>
            <pre>
              {JSON.stringify(
                batch.items,
                (key, value) =>
                  key === 'category' && typeof value === 'string' && Object.hasOwn(category, value)
                    ? t(category[value as keyof typeof category])
                    : value,
                2,
              )}
            </pre>
          </details>
        </div>
      )}
    </article>
  );
}
export function AiScanJobs({
  api,
  jobs,
  libraries,
  busy,
  onDelete,
}: {
  api: MediaApi;
  jobs: AiScanJob[];
  libraries: Library[];
  busy: boolean;
  onDelete: (id: string) => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string | null>(null),
    [batches, setBatches] = useState<AiScanBatch[]>([]),
    [batchesLoading, setBatchesLoading] = useState(false),
    [batchesError, setBatchesError] = useState(false);
  useEffect(() => {
    if (!selected) {
      setBatches([]);
      setBatchesLoading(false);
      return;
    }
    let cancelled = false;
    setBatches([]);
    setBatchesError(false);
    setBatchesLoading(true);
    void api
      .aiScanBatches(selected)
      .then((result) => {
        if (!cancelled) setBatches(result.items);
      })
      .catch(() => {
        if (!cancelled) setBatchesError(true);
      })
      .finally(() => {
        if (!cancelled) setBatchesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, selected, jobs]);
  return (
    <section className="media-ai-jobs">
      {!jobs.length && <p className="media-task-empty">{t('mediaAdmin.aiJobs.empty')}</p>}
      {jobs.map((job) => (
        <article className={'media-scan-job' + (job.state === 'running' ? ' is-running' : '')} key={job.id}>
          <div className="media-task-copy">
            <strong>
              {libraries.find((l) => l.id === job.libraryId)?.name ?? job.libraryId} ·{' '}
              {job.path || t('mediaAdmin.aiJobs.wholeLibrary')}
            </strong>
            <small>
              {t('mediaAdmin.aiJobs.progressSummary', {
                processed: job.processedPaths,
                count: job.totalPaths,
                results: t('mediaAdmin.aiJobs.resultCount', { count: job.resultCount }),
                elapsed: elapsed(job),
              })}
            </small>
          </div>
          <span className="media-task-state" data-state={job.state}>
            {Object.hasOwn(labels, job.state) ? t(labels[job.state as keyof typeof labels]) : job.state}
          </span>
          {!['queued', 'running'].includes(job.state) && (
            <button
              className="media-task-icon"
              disabled={busy}
              onClick={() => onDelete(job.id)}
              aria-label={t('mediaAdmin.aiJobs.deleteHistory')}
              title={t('mediaAdmin.aiJobs.deleteHistory')}
            >
              <Icon name="trash" size={16} />
            </button>
          )}
          {['queued', 'running'].includes(job.state) && <span className="media-task-icon-placeholder" />}
          <div className="media-ai-job-actions">
            <button
              disabled={busy}
              aria-expanded={selected === job.id}
              onClick={() => setSelected(selected === job.id ? null : job.id)}
            >
              {selected === job.id ? t('mediaAdmin.aiJobs.hideDetails') : t('mediaAdmin.aiJobs.showDetails')}
            </button>
          </div>
          {job.error && <p className="media-error">{job.error}</p>}
          {selected === job.id && (
            <div className="media-ai-batches">
              {batchesLoading ? (
                <FloatingNotice message={t('mediaAdmin.aiJobs.loadingBatches')} busy />
              ) : batchesError ? (
                <p className="media-error" role="alert">
                  {t('mediaAdmin.aiJobs.loadBatchesFailed')}
                </p>
              ) : batches.length ? (
                batches.map((batch) => <Batch batch={batch} key={batch.id} />)
              ) : (
                <p>{t('mediaAdmin.aiJobs.noBatches')}</p>
              )}
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
