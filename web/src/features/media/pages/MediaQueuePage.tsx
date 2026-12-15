import { Icon } from '../../../ui/icon.tsx';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { useParams } from 'react-router-dom';
import { useState } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { queueQuery, type Activity } from '../queries/media.queries.ts';
import { channelLabels } from '../hooks/use-media-channel.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { SavedQueue } from '../components/saved-queue.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';

function queueChannel(kind: string): 'video' | 'music' | 'audiobook' {
  return kind === 'audiobook' ? 'audiobook' : ['album', 'artist', 'track'].includes(kind) ? 'music' : 'video';
}

export function MediaQueuePage() {
  const { t } = useI18n();
  const runtime = useRuntime(),
    navigate = useNavigate(),
    location = useLocation(),
    queryClient = useQueryClient();
  const { channel: routeChannel } = useParams();
  const channel =
    routeChannel === 'music' || routeChannel === 'audiobook' || routeChannel === 'video' ? routeChannel : null;
  const query = useQuery(queueQuery(runtime));
  const [confirming, setConfirming] = useState(false);
  const action = useMutation({
    mutationFn: async ({
      type,
      row,
      index,
      direction,
    }: {
      type: 'play' | 'move' | 'remove' | 'clear';
      row?: Activity;
      index?: number;
      direction?: 'up' | 'down';
    }) => {
      const entries = query.data?.items ?? [];
      if (type === 'play' && row !== undefined && index !== undefined) {
        const channelEntries = entries.filter((entry) => queueChannel(entry.kind) === queueChannel(row.kind));
        const playable = channelEntries
          .filter((entry) => !!entry.available)
          .map((entry) => ({
            part: {
              id: entry.partId,
              assetId: entry.assetId,
              title: entry.partTitle,
              start: entry.start,
              end: entry.end,
              available: true,
            },
            title: entry.title,
            video: queueChannel(entry.kind) === 'video',
          }));
        const playableIndex = channelEntries
          .slice(
            0,
            channelEntries.findIndex((entry) => entry.id === row.id),
          )
          .filter((entry) => !!entry.available).length;
        await runtime.player.play(playable, playableIndex);
        return;
      }
      if (type === 'move' && row !== undefined && index !== undefined && direction) {
        const channelEntries = entries.filter((entry) => queueChannel(entry.kind) === queueChannel(row.kind));
        const localIndex = channelEntries.findIndex((entry) => entry.id === row.id);
        const neighbor = channelEntries[localIndex + (direction === 'up' ? -1 : 1)];
        if (!neighbor) return;
        await runtime.mediaApi.request(`queue/${encodeURIComponent(row.id)}/move`, 'POST', {
          direction,
          neighborId: neighbor.id,
        });
        return;
      }
      if (type === 'remove' && row !== undefined) {
        await runtime.mediaApi.request(`queue/${encodeURIComponent(row.id)}`, 'DELETE');
        return;
      }
      if (type === 'clear') {
        if (channel) {
          const channelEntries = entries.filter((entry) => queueChannel(entry.kind) === channel);
          await runtime.mediaApi.request('queue/clear', 'POST', {
            channel,
            entryIds: channelEntries.map((entry) => entry.id),
          });
        } else {
          const grouped = new Map<string, string[]>();
          for (const entry of entries) {
            const kind = queueChannel(entry.kind),
              ids = grouped.get(kind) ?? [];
            ids.push(entry.id);
            grouped.set(kind, ids);
          }
          for (const [kind, entryIds] of grouped)
            await runtime.mediaApi.request('queue/clear', 'POST', { channel: kind, entryIds });
        }
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queueQuery(runtime).queryKey });
    },
  });
  const entries = (query.data?.items ?? []).filter((entry) => !channel || queueChannel(entry.kind) === channel);
  return (
    <MediaPageFrame
      className="media-secondary-page"
      title={t('nav.title.queue')}
      subtitle={channel ? t(channelLabels[channel]) : t('nav.title.media')}
    >
      <section className="media-queue-page">
        <QueryFeedback
          pending={query.isPending}
          error={query.error ?? action.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {!query.isPending && !query.error && entries.length > 0 && (
          <SavedQueue
            entries={entries}
            busy={query.isFetching || action.isPending}
            onPlay={(index) => {
              const row = entries[index];
              if (row) action.mutate({ type: 'play', row, index });
            }}
            onDetail={(id) => {
              const row = entries.find((entry) => entry.itemId === id);
              navigate(`/media/${row ? queueChannel(row.kind) : 'video'}/items/${encodeURIComponent(id)}`, {
                state: { returnTo: location.pathname + location.search },
              });
            }}
            onMove={(index, direction) => {
              const row = entries[index];
              if (row) action.mutate({ type: 'move', row, index, direction });
            }}
            onRemove={(id) => {
              const row = entries.find((entry) => entry.id === id);
              if (row) action.mutate({ type: 'remove', row });
            }}
            onClear={() => setConfirming(true)}
          />
        )}
        {!query.isPending && !query.error && entries.length === 0 && (
          <div className="media-personal-empty">
            <Icon name="playlist" size={32} />
            <p>{t('media.noRecords')}</p>
          </div>
        )}
        {confirming && (
          <ConfirmSheet
            danger
            title={t('media.queue.clear')}
            text={t('media.queue.clearBody', {
              scope: channel
                ? t('media.queue.scopeChannel', { channel: t(channelLabels[channel]) })
                : t('media.queue.scopeAll'),
              count: entries.length,
            })}
            confirmText={t('media.queue.clearConfirm')}
            cancelText={t('media.queue.keep')}
            onConfirm={() => {
              setConfirming(false);
              action.mutate({ type: 'clear' });
            }}
            onCancel={() => setConfirming(false)}
          />
        )}
      </section>
    </MediaPageFrame>
  );
}
