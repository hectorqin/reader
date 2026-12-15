import { Icon } from '../../../ui/icon.tsx';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import { Callout } from '../../../ui/toolkit.tsx';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { detailQuery } from '../queries/media.queries.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { useMediaChannel } from '../hooks/use-media-channel.ts';
import { MediaCover } from '../components/cover.tsx';
import { MediaDetailHeading, mediaDetailLabel } from '../components/detail-heading.tsx';
import { EditionDetails } from '../components/edition-details.tsx';
import { MediaSelect } from '../components/select.tsx';
import { MissingEdition } from '../components/missing-edition.tsx';
import { AlbumPlayback } from '../components/album-playback.tsx';
import { SeriesSeasons, SeasonPlayback, seasonQueue, type SeasonEpisode } from '../components/season-playback.tsx';
import { MediaChildList } from '../components/child-list.tsx';
import { ResourcePanel } from '../components/resource-panel.tsx';
import { MetadataSources } from '../components/metadata-sources.tsx';
import { ArtistInfo } from '../components/artist-info.tsx';
import { ArtistTracks } from '../components/artist-tracks.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import type { Detail, Part } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

type QueueEntry = { part: Part; title: string; video: boolean; credit?: string };

export function MediaDetailPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const channel = useMediaChannel();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { itemId = '' } = useParams();
  const admin = useAuthStore((state) => state.verifiedUser?.role === 'admin');
  const [resourcePanel, setResourcePanel] = useState<'files' | 'versions' | 'source' | null>(null);
  useEffect(() => {
    setResourcePanel(null);
  }, [itemId]);
  const query = useQuery(detailQuery(runtime, itemId));
  const favorite = useQuery({
    queryKey: ['media', runtime.mediaApi.preferenceScope(), 'favorite', itemId],
    queryFn: ({ signal }) =>
      runtime.mediaApi.request<{ favorite: boolean }>(
        `items/${encodeURIComponent(itemId)}/favorite`,
        'GET',
        undefined,
        signal,
      ),
    enabled: !!itemId,
  });
  const toggleFavorite = useMutation({
    mutationFn: (value: boolean) =>
      runtime.mediaApi.request<{ favorite: boolean }>(`items/${encodeURIComponent(itemId)}/favorite`, 'PUT', {
        favorite: value,
      }),
    onSuccess: (value) => {
      queryClient.setQueryData(['media', runtime.mediaApi.preferenceScope(), 'favorite', itemId], value);
      void queryClient.invalidateQueries({ queryKey: ['media', runtime.mediaApi.preferenceScope(), 'favorites'] });
    },
  });
  const detail = query.data;
  const play = (entries: QueueEntry[], index = 0) => runtime.player.play(entries, index);
  const playEdition = (current: Detail, parts: Part[], index = 0) =>
    play(
      parts.map((part) => ({ part, title: current.title + ' · ' + part.title, video: channel === 'video' })),
      index,
    );
  const queueParts = async (ids: string[]) => {
    await runtime.mediaApi.request('queue', 'POST', { partIds: ids });
  };

  const artist = detail?.kind === 'artist';
  const itemPath = (suffix: string) => `/media/${channel}/items/${encodeURIComponent(detail!.id)}/${suffix}`;
  const detailActions = detail ? (
    <ActionMenu
      className="media-icon-button"
      label={artist ? t('media.detail.artistActions') : t('media.detail.itemActions')}
      items={[
        {
          label: favorite.data?.favorite
            ? artist
              ? t('media.detail.unfavoriteArtist')
              : t('media.detail.unfavoriteItem')
            : artist
              ? t('media.detail.favoriteArtist')
              : t('media.detail.favoriteItem'),
          disabled: toggleFavorite.isPending,
          onSelect: () => toggleFavorite.mutate(!favorite.data?.favorite),
        },
        !artist &&
          detail.editions.some((edition) => edition.parts.length > 0) && {
            label: t('media.detail.resourceInfo'),
            onSelect: () => setResourcePanel('files'),
          },
        !artist &&
          (detail.editions.length > 1 || (admin && detail.editions.length > 0)) && {
            label: admin ? t('media.detail.manageVersions') : t('media.detail.playVersions'),
            onSelect: () => setResourcePanel('versions'),
          },
        !artist && { label: t('media.detail.metadataSources'), onSelect: () => setResourcePanel('source') },
        admin && {
          label: artist ? t('media.detail.editArtist') : t('media.detail.editMetadata'),
          onSelect: () => navigate(itemPath('metadata')),
        },
        admin && {
          label: artist ? t('media.detail.matchArtist') : t('media.detail.matchMetadata'),
          onSelect: () => navigate(itemPath('match')),
        },
        admin &&
          detail.kind === 'audiobook' && {
            label: t('media.detail.chapterList'),
            onSelect: () => navigate(itemPath('chapters')),
          },
        admin &&
          ['track', 'album', 'season', 'episode'].includes(detail.kind) && {
            label: t('media.detail.structure'),
            onSelect: () => navigate(itemPath('structure')),
          },
      ]}
    />
  ) : undefined;
  return (
    <MediaPageFrame
      className="media-detail-shell"
      title={detail ? mediaDetailLabel(detail.kind) : t('media.detail.title.default')}
      actions={detailActions}
    >
      <QueryFeedback
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
      {detail && (
        <DetailContent
          detail={detail}
          channel={channel}
          favorite={favorite.data?.favorite ?? false}
          favoriteBusy={toggleFavorite.isPending}
          onToggleFavorite={() => toggleFavorite.mutate(!favorite.data?.favorite)}
          onPlay={(parts, index) => void playEdition(detail, parts, index)}
          onQueue={queueParts}
          onPlayEntries={play}
          onRefresh={() => {
            void query.refetch();
          }}
          onUpdated={(updated) => {
            queryClient.setQueryData(detailQuery(runtime, itemId).queryKey, updated);
          }}
          runtime={runtime}
          navigate={navigate}
          resourcePanel={resourcePanel}
          onResourcePanelChange={setResourcePanel}
        />
      )}
      {!query.isPending && !query.error && !detail && <Callout>{t('media.detail.notFound')}</Callout>}
    </MediaPageFrame>
  );
}

function DetailContent({
  detail,
  channel,
  favorite,
  favoriteBusy,
  onToggleFavorite,
  onPlay,
  onQueue,
  onPlayEntries,
  onRefresh,
  onUpdated,
  runtime,
  navigate,
  resourcePanel,
  onResourcePanelChange,
}: {
  detail: Detail;
  channel: 'video' | 'music' | 'audiobook';
  favorite: boolean;
  favoriteBusy: boolean;
  onToggleFavorite(): void;
  onPlay(parts: Part[], index?: number): void;
  onQueue(ids: string[]): Promise<void>;
  onPlayEntries(entries: QueueEntry[]): Promise<void>;
  onRefresh(): void;
  onUpdated(detail: Detail): void;
  runtime: ReturnType<typeof useRuntime>;
  navigate(path: string): void;
  resourcePanel: 'files' | 'versions' | 'source' | null;
  onResourcePanelChange: (panel: 'files' | 'versions' | 'source' | null) => void;
}) {
  const { t } = useI18n();
  const admin = useAuthStore((state) => state.verifiedUser?.role === 'admin');
  const [params, setParams] = useSearchParams();
  const [albumAssets, setAlbumAssets] = useState<Array<{ id: string; title: string }>>([]);
  useEffect(() => {
    setAlbumAssets([]);
  }, [detail.id]);
  const requestedEditionId = params.get('edition') ?? '';
  const selectedEditionId = detail.editions.some((value) => value.id === requestedEditionId)
    ? requestedEditionId
    : (detail.editions[0]?.id ?? '');
  const edition = detail.editions.find((value) => value.id === selectedEditionId) ?? detail.editions[0];
  const playable = edition?.parts.filter((part) => part.available) ?? [];
  const plot = String(detail.overrides.plot ?? detail.metadata.plot ?? '').trim();
  const credit = String(
    detail.overrides.artist ??
      detail.metadata.artist ??
      detail.overrides.albumArtist ??
      detail.metadata.albumArtist ??
      '',
  ).trim();
  const assets =
    edition?.parts.map((part) => ({ id: part.assetId, title: part.title })) ??
    (detail.kind === 'album' ? albumAssets : []);
  const editionOptions = edition
    ? {
        api: runtime.mediaApi,
        item: detail,
        edition,
        busy: false,
        onPlay,
        onQueue,
        onRefresh,
        ...(detail.editions.length > 1 ? { onChooseVersion: () => onResourcePanelChange('versions') } : {}),
        ...(admin
          ? {
              onUpdated,
              onAssigned: (target: Detail) => navigate(`/media/${channel}/items/${encodeURIComponent(target.id)}`),
              onRename: () => onRefresh(),
            }
          : {}),
      }
    : undefined;
  const resourceSummary = edition
    ? t('media.detail.resourceSummaryFiles', {
        count: new Set(edition.parts.map((part) => part.assetId)).size,
        label: edition.label,
      })
    : detail.kind === 'album'
      ? t('media.catalog.count.track', { count: detail.children.length })
      : detail.kind === 'series'
        ? t('media.detail.resourceSummarySeries', { count: detail.children.length })
        : t('media.detail.resourceSummaryItems', { count: detail.children.length });
  const albumSidebar =
    detail.kind === 'album' && plot ? (
      <aside className="media-detail-sidebar">
        <section className="media-detail-description">
          <h2>{t('media.detail.aboutAlbum')}</h2>
          <p>{plot}</p>
        </section>
      </aside>
    ) : undefined;
  const detailClass =
    'media-detail-page' +
    (detail.kind === 'artist' ? ' media-person-detail' : '') +
    (['album', 'audiobook'].includes(detail.kind) ? ' media-audio-detail' : '');
  const artistPlot = detail.kind === 'artist' ? plot : '';
  const playSeries = async () => {
    const result = await runtime.mediaApi.request<{ episodes: SeasonEpisode[] }>(
      `items/${encodeURIComponent(detail.id)}/series-playback`,
    );
    const queue = seasonQueue(result.episodes, 0, {});
    if (queue.entries.length) await onPlayEntries(queue.entries);
    else if (result.episodes[0]) navigate(`/media/video/items/${encodeURIComponent(result.episodes[0].id)}`);
  };
  const resourceControl = detail.kind !== 'artist' && (
    <ResourcePanel
      api={runtime.mediaApi}
      assets={assets}
      summary={resourceSummary}
      versionPicker={
        detail.editions.length > 1 && (
          <label className="media-edition-picker">
            {t('media.version')}
            <MediaSelect
              aria-label={t('media.detail.playVersions')}
              value={edition?.id ?? ''}
              onChange={(event) => {
                const next = new URLSearchParams(params);
                next.set('edition', event.currentTarget.value);
                setParams(next, { replace: true });
              }}
            >
              {detail.editions.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.label}
                </option>
              ))}
            </MediaSelect>
          </label>
        )
      }
      editionOptions={editionOptions}
      sourceInfo={<MetadataSources item={detail} />}
      openPanel={resourcePanel}
      onPanelChange={onResourcePanelChange}
      showTrigger={false}
    />
  );
  if (edition?.parts.length && !playable.length)
    return (
      <>
        {resourceControl}
        <MissingEdition
          title={detail.title}
          label={edition.label}
          busy={false}
          onRefresh={onRefresh}
          onChooseVersion={detail.editions.length > 1 ? () => onResourcePanelChange('versions') : undefined}
        />
      </>
    );
  return (
    <>
      {resourceControl}
      <article className={detailClass}>
        <div className="media-hero">
          <MediaCover
            api={runtime.mediaApi}
            item={detail}
            square={['album', 'artist', 'track'].includes(detail.kind)}
          />
          <div className={detail.kind === 'artist' ? 'media-person-copy' : 'media-detail-hero-copy'}>
            <MediaDetailHeading
              item={detail}
              edition={edition}
              {...(detail.kind === 'album' ? { trackCount: detail.children.length } : {})}
              {...(detail.kind === 'series' ? { seasonCount: detail.children.length } : {})}
            />
            {detail.kind === 'artist' && (
              <span className="media-person-count">
                {t('media.catalog.count.album', {
                  count: detail.children.filter((item) => item.kind === 'album').length,
                })}
              </span>
            )}
          </div>
        </div>
        <div className="media-detail-actions">
          {detail.kind === 'series' && (
            <button
              type="button"
              className="media-primary"
              disabled={!detail.children.length}
              onClick={() => void playSeries()}
            >
              <Icon name="play" size={16} />
              {t('media.detail.playSeries')}
            </button>
          )}
          {edition && (
            <button
              type="button"
              className="media-primary"
              disabled={!playable.length}
              onClick={() => onPlay(playable)}
            >
              <Icon name="play" size={16} />
              {detail.kind === 'movie'
                ? t('media.detail.playMovie')
                : detail.kind === 'track'
                  ? t('media.detail.playAudio')
                  : detail.kind === 'audiobook'
                    ? t('media.chapters.start')
                    : t('media.detail.playVersion')}
            </button>
          )}
          {detail.kind !== 'album' && (
            <button
              type="button"
              className="media-detail-favorite"
              aria-label={favorite ? t('media.favorite.remove') : t('media.favorite.add')}
              title={favorite ? t('media.favorite.remove') : t('media.favorite.add')}
              onClick={onToggleFavorite}
              disabled={favoriteBusy}
            >
              <Icon name="favorite" size={18} filled={favorite} />
            </button>
          )}
        </div>
        {artistPlot && <p className="media-person-bio">{artistPlot}</p>}
        <div className={'media-detail-columns' + (detail.kind === 'album' ? ' media-album-detail' : '')}>
          <div className="media-detail-main">
            {!['artist', 'album'].includes(detail.kind) && plot && (
              <section className="media-detail-description">
                <h2>
                  {['movie', 'series', 'season', 'episode'].includes(detail.kind)
                    ? t('media.detail.plot')
                    : t('media.detail.overview')}
                </h2>
                <p>{plot}</p>
              </section>
            )}
            {detail.kind === 'album' && (
              <AlbumPlayback
                api={runtime.mediaApi}
                id={detail.id}
                credit={credit}
                sidebar={albumSidebar}
                onPlay={onPlayEntries}
                onQueue={onQueue}
                onDetail={(id) => navigate(`/media/music/items/${encodeURIComponent(id)}`)}
                onTracksRead={(tracks) =>
                  setAlbumAssets([
                    ...new Map(
                      tracks
                        .flatMap((track) =>
                          track.editions.flatMap((value) =>
                            value.parts.map((part) => ({ id: part.assetId, title: part.title })),
                          ),
                        )
                        .map((asset) => [asset.id, asset]),
                    ).values(),
                  ])
                }
              />
            )}
            {detail.kind === 'series' && (
              <SeriesSeasons
                api={runtime.mediaApi}
                seasons={detail.children}
                currentPartId={runtime.player.currentPartId}
                onPlay={onPlayEntries}
                onDetail={(id) => navigate(`/media/video/items/${encodeURIComponent(id)}`)}
              />
            )}
            {detail.kind === 'season' && (
              <SeasonPlayback
                api={runtime.mediaApi}
                id={detail.id}
                currentPartId={runtime.player.currentPartId}
                onPlay={onPlayEntries}
                onDetail={(id) => navigate(`/media/video/items/${encodeURIComponent(id)}`)}
              />
            )}
            {edition &&
              playable.length > 0 &&
              !['album', 'series'].includes(detail.kind) &&
              !(detail.kind === 'movie' && edition.parts.length === 1) && (
                <EditionDetails
                  item={detail}
                  edition={edition}
                  api={runtime.mediaApi}
                  busy={false}
                  showTools={false}
                  onPlay={onPlay}
                  onQueue={onQueue}
                  onRefresh={onRefresh}
                  {...(detail.editions.length > 1 ? { onChooseVersion: () => onResourcePanelChange('versions') } : {})}
                  {...(detail.kind === 'audiobook'
                    ? { onShowAll: () => navigate(`/media/${channel}/items/${encodeURIComponent(detail.id)}/chapters`) }
                    : {})}
                />
              )}
            {detail.kind === 'artist' && <ArtistInfo item={detail} />}
            {detail.kind === 'artist' && (
              <ArtistTracks
                api={runtime.mediaApi}
                artist={detail}
                onPlay={async (id) => {
                  const track = await runtime.mediaApi.detail(id);
                  const parts = track.editions.flatMap((value) => value.parts).filter((part) => part.available);
                  if (parts.length)
                    await onPlayEntries(
                      parts.map((part) => ({ part, title: `${track.title} · ${part.title}`, video: false })),
                    );
                }}
                onDetail={(id) => navigate(`/media/music/items/${encodeURIComponent(id)}`)}
              />
            )}
            {!['album', 'series', 'season'].includes(detail.kind) && detail.children.length > 0 && (
              <section className="media-detail-children">
                <h2>{detail.kind === 'artist' ? t('media.detail.allAlbums') : t('media.detail.allItems')}</h2>
                <MediaChildList
                  items={detail.children}
                  label={detail.kind === 'artist' ? 'albums' : 'items'}
                  renderItems={(items) => (
                    <div className="media-grid">
                      {items.map((item) => (
                        <Link
                          key={item.id}
                          className="media-tile"
                          to={`/media/${channel}/items/${encodeURIComponent(item.id)}`}
                        >
                          <MediaCover
                            api={runtime.mediaApi}
                            item={item}
                            square={item.kind === 'artist' || item.kind === 'album'}
                          />
                          <strong title={item.title}>{item.title}</strong>
                        </Link>
                      ))}
                    </div>
                  )}
                />
              </section>
            )}
          </div>
          {detail.kind !== 'album' && <aside className="media-detail-sidebar media-resource-hidden" />}
        </div>
      </article>
    </>
  );
}
