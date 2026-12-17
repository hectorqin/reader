import { Icon } from '../../../ui/icon.tsx';
import { useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { historyQuery, type Activity } from '../queries/media.queries.ts';
import { channelLabels, useMediaChannel } from '../hooks/use-media-channel.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { historyDay, historyPosition } from '../components/history-labels.ts';
import { useScrollMemory } from '../hooks/use-scroll-memory.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { LocalizedError } from '../../../formats/localized-error.ts';

export function MediaHistoryPage() {
  const { t } = useI18n();
  const runtime = useRuntime(),
    channel = useMediaChannel(),
    location = useLocation(),
    [params, setParams] = useSearchParams();
  const query = useQuery(historyQuery(runtime, channel, params));
  const list = useRef<HTMLElement>(null);
  // Back from a detail (browser Back or its back arrow, which links here) returns to the same row.
  const skipRestore = useScrollMemory(
    list,
    runtime.mediaApi.preferenceScope() + '\0' + location.pathname + location.search,
    query.data !== undefined,
  );
  const page = (offset: number) => {
    skipRestore();
    setParams({ offset: offset ? String(offset) : '' });
  };
  const play = useMutation({
    mutationFn: async (row: Activity) => {
      const detail = await runtime.queryClient.ensureQueryData({
        queryKey: ['media', runtime.mediaApi.preferenceScope(), 'detail', row.itemId],
        queryFn: ({ signal }) => runtime.mediaApi.detail(row.itemId, signal),
      });
      const parts =
        detail.editions
          .find((edition) => edition.parts.some((part) => part.id === row.partId))
          ?.parts.filter((part) => part.available) ?? [];
      const index = parts.findIndex((part) => part.id === row.partId);
      if (index < 0) throw new LocalizedError(() => t('media.history.unavailableError'));
      await runtime.player.play(
        parts.map((part) => ({ part, title: detail.title, video: channel === 'video' })),
        index,
      );
    },
  });
  return (
    <MediaPageFrame
      className="media-secondary-page"
      title={t('media.history.title')}
      subtitle={t(channelLabels[channel])}
    >
      <section ref={list} className="media-history-page">
        <QueryFeedback
          pending={query.isPending}
          error={query.error ?? play.error}
          retry={() => {
            void query.refetch();
          }}
        />
        <div className="media-history-list">
          {query.data?.items.map((row, index, rows) => (
            <div key={row.id || row.partId}>
              {(index === 0 || historyDay(row.updatedAt) !== historyDay(rows[index - 1]?.updatedAt)) && (
                <h2 className="media-history-date">{historyDay(row.updatedAt)}</h2>
              )}
              <article className="media-row media-history-row">
                <div>
                  <Link
                    className="media-personal-title"
                    to={`/media/${channel}/items/${row.itemId}`}
                    state={{ returnTo: location.pathname + location.search }}
                  >
                    {row.title}
                  </Link>
                  <small>
                    {[row.partTitle, row.editionLabel].filter(Boolean).join(' · ')}
                    {row.completed
                      ? ' · ' + t('media.history.completed')
                      : row.position !== undefined
                        ? ` · ${historyPosition(row.position, row.start)}`
                        : ''}
                  </small>
                  {!row.available && (
                    <small className="media-history-unavailable">{t('media.history.unavailable')}</small>
                  )}
                </div>
                <button
                  className="media-history-play"
                  aria-label={t('media.play')}
                  title={row.available ? t('media.play') : t('media.history.unavailable')}
                  disabled={!row.available || play.isPending}
                  onClick={() => play.mutate(row)}
                >
                  <Icon name="play" size={18} />
                </button>
              </article>
            </div>
          ))}
        </div>
        {query.data && query.data.items.length === 0 && (
          <div className="media-personal-empty">
            <Icon name="clock" size={32} />
            <p>{t('media.noRecords')}</p>
          </div>
        )}
        {query.data && query.data.total > 60 && (
          <nav className="media-toolbar media-pagination" aria-label={t('media.page.label')}>
            <button
              type="button"
              disabled={Number(params.get('offset') ?? 0) <= 0 || query.isFetching}
              onClick={() => page(Math.max(0, Number(params.get('offset') ?? 0) - 60))}
            >
              {t('media.page.previous')}
            </button>
            <span>
              {Math.floor(Number(params.get('offset') ?? 0) / 60) + 1} / {Math.ceil(query.data.total / 60)}
            </span>
            <button
              type="button"
              disabled={Number(params.get('offset') ?? 0) + 60 >= query.data.total || query.isFetching}
              onClick={() => page(Number(params.get('offset') ?? 0) + 60)}
            >
              {t('media.page.next')}
            </button>
          </nav>
        )}
      </section>
    </MediaPageFrame>
  );
}
