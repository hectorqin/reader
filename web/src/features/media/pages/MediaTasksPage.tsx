import { Icon } from '../../../ui/icon.tsx';
import { Callout } from '../../../ui/toolkit.tsx';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { aiJobsQuery, jobsQuery, librariesQuery } from '../queries/media.queries.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { ScanJobs } from '../components/scan-jobs.tsx';
import { AiScanJobs } from '../components/ai-scan-jobs.tsx';
import { ScrapeJobs } from '../components/scrape-jobs.tsx';
import { MediaSelect } from '../components/select.tsx';
import { ApiError } from '../../../api/errors.ts';
import type { MediaChannel } from '../api/media-api.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

type TaskNoticeKey =
  | 'mediaAdmin.pages.scanSubmittedOne'
  | 'mediaAdmin.pages.scanSubmittedAll'
  | 'mediaAdmin.pages.aiScanCreatedOne'
  | 'mediaAdmin.pages.aiScanCreatedAll'
  | 'mediaAdmin.pages.scanCancelled'
  | 'mediaAdmin.pages.scanDeleted'
  | 'mediaAdmin.pages.aiScanDeleted';

type TaskErrorState =
  | { kind: 'cause'; cause: unknown }
  | { kind: 'batch'; submitted: number; failed: Array<{ name: string; reason: unknown }> };

class BatchScanError extends Error {
  submitted: number;
  failed: Array<{ name: string; reason: unknown }>;
  constructor(submitted: number, failed: Array<{ name: string; reason: unknown }>) {
    super('BATCH_SCAN_PARTIAL_FAILED');
    this.submitted = submitted;
    this.failed = failed;
  }
}

export function MediaTasksPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const role = useAuthStore((state) => state.verifiedUser?.role);
  const queryClient = useQueryClient();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<TaskErrorState | null>(null);
  const [actionNotice, setActionNotice] = useState<TaskNoticeKey | ''>('');
  // AI 扫描 is offered only while 启用 AI and 启用 AI 扫描 are on and AI is configured (系统设置 → AI 功能).
  // Unknown (still asking) draws no tab, like the reader's AI 总结; a server without the
  // capabilities endpoint predates the switches and keeps the tab.
  const capabilities = useQuery({
    queryKey: ['ai', 'capabilities'],
    queryFn: async ({ signal }) => {
      try {
        return await runtime.api.aiCapabilities({ signal });
      } catch (error) {
        if (error instanceof ApiError && error.kind === 'not_found') return { summary: true, scan: true };
        throw error;
      }
    },
    refetchOnMount: 'always',
    retry: false,
  });
  const aiScan = capabilities.data?.scan === true;
  const requestedTab = params.get('tab');
  const tab = requestedTab === 'scrape' || (requestedTab === 'ai' && aiScan) ? requestedTab : 'scan';
  const requestedLibraryId = params.get('library') ?? '';
  const stateReturn = location.state?.returnTo;
  const returnTo =
    typeof stateReturn === 'string' && (stateReturn.startsWith('/media/') || stateReturn === '/me')
      ? stateReturn
      : '/me';
  const returnLabel =
    returnTo === '/me'
      ? t('mediaAdmin.pages.backToMine')
      : returnTo.includes('/settings/libraries')
        ? t('mediaAdmin.pages.backToLibraries')
        : t('mediaAdmin.pages.backToPrevious');
  const libraries = useQuery(librariesQuery(runtime));
  const libraryId = libraries.data?.items.some((item) => item.id === requestedLibraryId) ? requestedLibraryId : '';
  const jobs = useQuery({ ...jobsQuery(runtime, libraryId), enabled: tab === 'scan' });
  const aiJobs = useQuery({ ...aiJobsQuery(runtime, libraryId), enabled: tab === 'ai' });
  if (role !== 'admin')
    return (
      <MediaPageFrame title={t('mediaAdmin.pages.tasksTitle')}>
        <Callout tone="error">{t('mediaAdmin.pages.adminRequired')}</Callout>
      </MediaPageFrame>
    );
  const setTab = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', value);
    setParams(next, { state: location.state });
  };
  const runAction = async (action: () => Promise<void>, notice: TaskNoticeKey) => {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice('');
    try {
      await action();
      setActionNotice(notice);
      await queryClient.invalidateQueries({ queryKey: ['media'] });
    } catch (error) {
      setActionError(
        error instanceof BatchScanError
          ? { kind: 'batch', submitted: error.submitted, failed: error.failed }
          : { kind: 'cause', cause: error },
      );
    } finally {
      setActionBusy(false);
    }
  };
  const startScan = (id?: string) =>
    runAction(
      async () => {
        if (id) {
          await runtime.mediaApi.request(`libraries/${encodeURIComponent(id)}/scan`, 'POST');
        } else {
          // The legacy task workspace scans every media library, regardless of
          // which channel opened the settings route.
          // One library refusing (already scanning, path gone) must not hide that the
          // others were submitted, or the admin presses the button again.
          const all = libraries.data?.items ?? [];
          const results = await Promise.allSettled(
            all.map((library) => runtime.mediaApi.request(`libraries/${encodeURIComponent(library.id)}/scan`, 'POST')),
          );
          await jobs.refetch();
          const failed = results.flatMap((result, index) =>
            result.status === 'rejected' ? [{ name: all[index]!.name, reason: result.reason }] : [],
          );
          if (failed.length) throw new BatchScanError(all.length - failed.length, failed);
          return;
        }
        await jobs.refetch();
      },
      id ? 'mediaAdmin.pages.scanSubmittedOne' : 'mediaAdmin.pages.scanSubmittedAll',
    );
  const startAiScan = (id?: string) =>
    runAction(
      async () => {
        await runtime.mediaApi.startAiScan(id);
        await aiJobs.refetch();
      },
      id ? 'mediaAdmin.pages.aiScanCreatedOne' : 'mediaAdmin.pages.aiScanCreatedAll',
    );
  const actionErrorText = !actionError
    ? ''
    : actionError.kind === 'batch'
      ? t('mediaAdmin.pages.batchScanPartialFailed', {
          submitted: t('mediaAdmin.pages.libraryCount', { count: actionError.submitted }),
          failed: actionError.failed.length,
          details: actionError.failed
            .map((entry) =>
              t('mediaAdmin.pages.batchScanItemFailed', {
                name: entry.name,
                error:
                  entry.reason instanceof Error ? formatApiError(entry.reason) : t('mediaAdmin.pages.submitFailed'),
              }),
            )
            .join(t('mediaAdmin.listSeparator')),
        })
      : actionError.cause instanceof Error
        ? formatApiError(actionError.cause)
        : t('mediaAdmin.pages.requestFailed');
  const actionNoticeText = actionNotice ? t(actionNotice) : '';
  const libraryItems = libraries.data?.items ?? [];
  const libraryName = libraryItems.find((item) => item.id === libraryId)?.name;
  const setLibrary = (value: string) => {
    const next = new URLSearchParams(params);
    value ? next.set('library', value) : next.delete('library');
    setParams(next, { state: location.state });
  };
  const filteredJobs = (jobs.data?.items ?? []).filter((job) =>
    libraryId ? !job.libraryId || job.libraryId === libraryId : true,
  );
  const filteredAiJobs = (aiJobs.data?.items ?? []).filter((job) => !libraryId || job.libraryId === libraryId);
  // 媒体库扫描 and AI 扫描 share one library choice (kept in the URL), one primary action and a refresh.
  const toolbar = (scope: 'scan' | 'ai', start: () => void, refresh: () => void, refreshing: boolean) => {
    const selectLabel =
      scope === 'ai' ? t('mediaAdmin.pages.aiScanLibrarySelect') : t('mediaAdmin.pages.scanLibrarySelect');
    const refreshLabel =
      scope === 'ai' ? t('mediaAdmin.pages.refreshAiScanTasks') : t('mediaAdmin.pages.refreshScanTasks');
    const actionLabel =
      scope === 'ai'
        ? libraryId
          ? t('mediaAdmin.pages.aiScanThisLibrary')
          : t('mediaAdmin.pages.aiScanAllLibraries')
        : libraryId
          ? t('mediaAdmin.pages.scanThisLibrary')
          : t('mediaAdmin.pages.scanAllLibraries');
    return (
      <div className="media-task-toolbar">
        <label className="media-task-library-select">
          <span>{t('mediaAdmin.pages.libraryLabel')}</span>
          <MediaSelect
            aria-label={selectLabel}
            value={libraryId}
            onChange={(event) => setLibrary(event.currentTarget.value)}
          >
            <option value="">{t('mediaAdmin.pages.allLibraries')}</option>
            {libraryItems.map((library) => (
              <option key={library.id} value={library.id}>
                {library.name}
              </option>
            ))}
          </MediaSelect>
        </label>
        <button
          type="button"
          className="media-task-icon"
          aria-label={refreshLabel}
          title={refreshLabel}
          disabled={refreshing}
          onClick={refresh}
        >
          <Icon name="refresh" size={16} />
        </button>
        <button type="button" className="media-primary" disabled={!libraryItems.length || actionBusy} onClick={start}>
          {actionLabel}
        </button>
      </div>
    );
  };
  return (
    <MediaPageFrame
      className="media-manager-workspace"
      title={t('mediaAdmin.pages.tasksTitle')}
      backTo={returnTo}
      backLabel={returnLabel}
    >
      <section className="media-manager">
        <nav className="media-task-tabs" aria-label={t('mediaAdmin.pages.taskTypes')}>
          {(
            [
              ['scan', t('mediaAdmin.pages.tabScan')],
              aiScan && ['ai', t('mediaAdmin.pages.tabAi')],
              ['scrape', t('mediaAdmin.pages.tabScrape')],
            ].filter(Boolean) as string[][]
          ).map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-current={tab === value ? 'page' : undefined}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </nav>
        {requestedLibraryId && !libraryId && !libraries.isPending && !libraries.error && (
          <Callout tone="warning">{t('mediaAdmin.pages.selectedLibraryMissing')}</Callout>
        )}
        <FloatingNotice message={actionErrorText} error />
        <FloatingNotice message={actionNoticeText} kind="success" />
        <QueryFeedback
          pending={libraries.isPending || (tab === 'scan' ? jobs.isPending : tab === 'ai' ? aiJobs.isPending : false)}
          error={libraries.error || (tab === 'scan' ? jobs.error : tab === 'ai' ? aiJobs.error : null)}
          retry={() => {
            void libraries.refetch();
            void jobs.refetch();
            void aiJobs.refetch();
          }}
        />
        {tab === 'scan' && !jobs.isPending && !jobs.error && (
          <div className="media-task-panel">
            <p className="media-task-lead">
              {libraryName
                ? t('mediaAdmin.pages.scanLeadOne', { name: libraryName })
                : t('mediaAdmin.pages.scanLeadAll')}
            </p>
            {toolbar(
              'scan',
              () => {
                void startScan(libraryId || undefined);
              },
              () => {
                void jobs.refetch();
              },
              jobs.isFetching,
            )}
            <h2 className="media-task-section-title">
              {t('mediaAdmin.pages.scanHistory')}
              {filteredJobs.length ? <small>{filteredJobs.length}</small> : null}
            </h2>
            <ScanJobs
              jobs={filteredJobs}
              libraries={libraryItems}
              libraryName={t('mediaAdmin.pages.libraryLabel')}
              busy={jobs.isFetching || actionBusy}
              onRetry={(id) => {
                void startScan(id || libraryId || undefined);
              }}
              onCancel={(id) => {
                void runAction(async () => {
                  await runtime.mediaApi.request(`jobs/${encodeURIComponent(id)}/cancel`, 'POST');
                  await jobs.refetch();
                }, 'mediaAdmin.pages.scanCancelled');
              }}
              onDelete={(id) => {
                void runAction(async () => {
                  await runtime.mediaApi.request(`scan-jobs/${encodeURIComponent(id)}`, 'DELETE');
                  await jobs.refetch();
                }, 'mediaAdmin.pages.scanDeleted');
              }}
            />
          </div>
        )}
        {tab === 'ai' && !aiJobs.isPending && !aiJobs.error && (
          <div className="media-task-panel">
            <p className="media-task-lead">
              {libraryName ? t('mediaAdmin.pages.aiLeadOne', { name: libraryName }) : t('mediaAdmin.pages.aiLeadAll')}
            </p>
            {toolbar(
              'ai',
              () => {
                void startAiScan(libraryId || undefined);
              },
              () => {
                void aiJobs.refetch();
              },
              aiJobs.isFetching,
            )}
            <h2 className="media-task-section-title">
              {t('mediaAdmin.pages.scanHistory')}
              {filteredAiJobs.length ? <small>{filteredAiJobs.length}</small> : null}
            </h2>
            <AiScanJobs
              api={runtime.mediaApi}
              jobs={filteredAiJobs}
              libraries={libraryItems}
              busy={aiJobs.isFetching || actionBusy}
              onDelete={(id) => {
                void runAction(async () => {
                  await runtime.mediaApi.deleteAiScanJob(id);
                  await aiJobs.refetch();
                }, 'mediaAdmin.pages.aiScanDeleted');
              }}
            />
          </div>
        )}
        {tab === 'scrape' && !libraries.isPending && !libraries.error && (
          <ScrapeJobs
            api={runtime.mediaApi}
            libraries={libraryItems}
            initialLibraryId={libraryId}
            navigate={(mediaChannel: MediaChannel, id: string) => {
              navigate(`/media/${mediaChannel}/items/${encodeURIComponent(id)}`);
            }}
          />
        )}
      </section>
    </MediaPageFrame>
  );
}
