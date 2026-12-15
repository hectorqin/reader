import { Callout } from '../../../ui/toolkit.tsx';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { detailQuery } from '../queries/media.queries.ts';
import { useMediaDetailUpdate } from '../mutations/media.mutations.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { AudiobookChapters } from '../components/audiobook-chapters.tsx';
import { EditionDetails, type ChapterPosition } from '../components/edition-details.tsx';
import { EditionTools } from '../components/edition-details.tsx';
import { ArtistInfo } from '../components/artist-info.tsx';
import { VideoHierarchyEditor } from '../components/video-hierarchy-editor.tsx';
import { MusicParentEditor } from '../components/parent-editor.tsx';
import { MediaMetadataPage } from '../components/metadata-page.tsx';
import type { Detail, MediaChannel, Part } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

const channels = ['video', 'music', 'audiobook'] as const;
function safeChannel(value: string | undefined): MediaChannel {
  return value && channels.includes(value as MediaChannel) ? (value as MediaChannel) : 'video';
}

function useItemPage() {
  const runtime = useRuntime();
  const navigate = useNavigate();
  const { channel: routeChannel, itemId = '', editionId = '' } = useParams();
  const channel = safeChannel(routeChannel);
  const query = useQuery(detailQuery(runtime, itemId));
  const updateDetail = useMediaDetailUpdate();
  return { runtime, navigate, channel, itemId, editionId, query, updateDetail };
}

function ItemPageFrame({
  title,
  channel,
  itemId,
  children,
  admin = false,
  className,
}: {
  title: string;
  channel: MediaChannel;
  itemId: string;
  children: React.ReactNode;
  admin?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <MediaPageFrame
      {...(className ? { className } : {})}
      title={title}
      hideHeader={className === 'media-metadata-workspace'}
      actions={
        className === 'media-metadata-workspace' ? undefined : (
          <Link className="media-text-link" to={`/media/${channel}/items/${encodeURIComponent(itemId)}`}>
            {t('mediaAdmin.metadataPage.back')}
          </Link>
        )
      }
    >
      {admin && className !== 'media-metadata-workspace' && (
        <p className="media-manager-note">{t('mediaAdmin.pages.itemAdminNote')}</p>
      )}
      {children}
    </MediaPageFrame>
  );
}

function ItemQuery({
  query,
  children,
}: {
  query: ReturnType<typeof useQuery<Detail>>;
  children: (detail: Detail) => React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <>
      <QueryFeedback
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
      {query.data && children(query.data)}
      {!query.isPending && !query.error && !query.data && (
        <Callout tone="error">{t('mediaAdmin.pages.itemNotFound')}</Callout>
      )}
    </>
  );
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const admin = useAuthStore((state) => state.verifiedUser?.role === 'admin');
  return admin ? <>{children}</> : <Callout tone="error">{t('mediaAdmin.pages.adminRequiredEdit')}</Callout>;
}

function playParts(
  runtime: ReturnType<typeof useRuntime>,
  channel: MediaChannel,
  title: string,
  parts: Part[],
  index = 0,
) {
  return runtime.player.play(
    parts.map((part) => ({ part, title: `${title} · ${part.title}`, video: channel === 'video' })),
    index,
  );
}

export function MediaMetadataEditPage() {
  const { t } = useI18n();
  const { runtime, navigate, channel, itemId, query, updateDetail } = useItemPage();
  return (
    <ItemPageFrame
      title={t('mediaAdmin.pages.editMetadata')}
      channel={channel}
      itemId={itemId}
      admin
      className="media-metadata-workspace"
    >
      <AdminOnly>
        <ItemQuery query={query}>
          {(detail) => {
            const edition = detail.editions[0];
            return (
              <div className="media-metadata-host">
                <MediaMetadataPage
                  api={runtime.mediaApi}
                  item={detail}
                  initialView="edit"
                  onViewChange={(view) =>
                    navigate(
                      `/media/${channel}/items/${encodeURIComponent(itemId)}/${view === 'edit' ? 'metadata' : 'match'}`,
                    )
                  }
                  onUpdated={updateDetail}
                  onBack={() => navigate(`/media/${channel}/items/${encodeURIComponent(itemId)}`)}
                />
                {edition && (
                  <section className="media-manager-card">
                    <h3>{t('mediaAdmin.pages.versionsAndResources')}</h3>
                    <EditionTools
                      api={runtime.mediaApi}
                      item={detail}
                      edition={edition}
                      busy={false}
                      onPlay={(parts, index) => {
                        void playParts(runtime, channel, detail.title, parts, index);
                      }}
                      onQueue={(ids) => {
                        void runtime.mediaApi.request('queue', 'POST', { partIds: ids });
                      }}
                      onUpdated={updateDetail}
                      onAssigned={(target) => navigate(`/media/${channel}/items/${encodeURIComponent(target.id)}`)}
                      onRename={() => {
                        void query.refetch();
                      }}
                    />
                  </section>
                )}
                <ArtistInfo item={detail} />
                <VideoHierarchyEditor api={runtime.mediaApi} item={detail} onUpdated={updateDetail} />
                <MusicParentEditor api={runtime.mediaApi} item={detail} onUpdated={updateDetail} />
              </div>
            );
          }}
        </ItemQuery>
      </AdminOnly>
    </ItemPageFrame>
  );
}

export function MediaMatchPage() {
  const { t } = useI18n();
  const { runtime, navigate, channel, itemId, query, updateDetail } = useItemPage();
  return (
    <ItemPageFrame
      title={t('mediaAdmin.metadataPage.match')}
      channel={channel}
      itemId={itemId}
      admin
      className="media-metadata-workspace"
    >
      <AdminOnly>
        <ItemQuery query={query}>
          {(detail) => (
            <div className="media-metadata-host">
              <MediaMetadataPage
                api={runtime.mediaApi}
                item={detail}
                initialView="match"
                onViewChange={(view) =>
                  navigate(
                    `/media/${channel}/items/${encodeURIComponent(itemId)}/${view === 'edit' ? 'metadata' : 'match'}`,
                  )
                }
                onUpdated={updateDetail}
                onBack={() => navigate(`/media/${channel}/items/${encodeURIComponent(itemId)}`)}
              />
            </div>
          )}
        </ItemQuery>
      </AdminOnly>
    </ItemPageFrame>
  );
}

export function MediaChaptersPage() {
  const { t } = useI18n();
  const { runtime, channel, itemId, query } = useItemPage();
  const [editionId, setEditionId] = useState('');
  const [position, setPosition] = useState<ChapterPosition>({ query: '', page: 0 });
  return (
    <ItemPageFrame title={t('mediaAdmin.pages.chapters')} channel={channel} itemId={itemId}>
      <ItemQuery query={query}>
        {(detail) => {
          if (detail.kind !== 'audiobook')
            return <Callout tone="warning">{t('mediaAdmin.pages.chaptersAudiobookOnly')}</Callout>;
          const selected = editionId || detail.editions[0]?.id || '';
          return (
            <AudiobookChapters
              api={runtime.mediaApi}
              item={detail}
              editionId={selected}
              currentPartId={runtime.player.currentPartId}
              busy={false}
              onEditionChange={(id) => {
                setEditionId(id);
                setPosition({ query: '', page: 0 });
              }}
              onPlay={(parts, index) => {
                void playParts(runtime, channel, detail.title, parts, index);
              }}
              onQueue={async (ids) => {
                await runtime.mediaApi.request('queue', 'POST', { partIds: ids });
              }}
              onRefresh={() => {
                void query.refetch();
              }}
              position={position}
              onPositionChange={setPosition}
            />
          );
        }}
      </ItemQuery>
    </ItemPageFrame>
  );
}

export function MediaEditionPage() {
  const { t } = useI18n();
  const { runtime, navigate, channel, itemId, editionId, query, updateDetail } = useItemPage();
  return (
    <ItemPageFrame title={t('mediaAdmin.resource.manageVersions')} channel={channel} itemId={itemId} admin>
      <AdminOnly>
        <ItemQuery query={query}>
          {(detail) => {
            const edition = detail.editions.find((value) => value.id === editionId) ?? detail.editions[0];
            if (!edition) return <Callout tone="warning">{t('mediaAdmin.pages.noManageableEdition')}</Callout>;
            return (
              <EditionDetails
                api={runtime.mediaApi}
                item={detail}
                edition={edition}
                busy={false}
                layout="detail"
                showTools
                onPlay={(parts, index) => {
                  void playParts(runtime, channel, detail.title, parts, index);
                }}
                onQueue={(ids) => {
                  void runtime.mediaApi.request('queue', 'POST', { partIds: ids });
                }}
                onUpdated={updateDetail}
                onAssigned={(target) => navigate(`/media/${channel}/items/${encodeURIComponent(target.id)}`)}
                onRename={() => {
                  void query.refetch();
                }}
                onRefresh={() => {
                  void query.refetch();
                }}
              />
            );
          }}
        </ItemQuery>
      </AdminOnly>
    </ItemPageFrame>
  );
}

export function MediaStructurePage() {
  const { t } = useI18n();
  const { runtime, navigate, channel, itemId, query, updateDetail } = useItemPage();
  return (
    <ItemPageFrame title={t('mediaAdmin.pages.structure')} channel={channel} itemId={itemId} admin>
      <AdminOnly>
        <ItemQuery query={query}>
          {(detail) => (
            <div className="media-task-panel">
              <section className="media-manager-card">
                <h3>{t('mediaAdmin.pages.itemStructureHeading')}</h3>
                <p className="media-manager-note">{t('mediaAdmin.pages.itemStructureNote')}</p>
                <VideoHierarchyEditor api={runtime.mediaApi} item={detail} onUpdated={updateDetail} />
                <MusicParentEditor api={runtime.mediaApi} item={detail} onUpdated={updateDetail} />
              </section>
              {detail.editions.map((edition) => (
                <section className="media-manager-card" key={edition.id}>
                  <h4>{edition.label}</h4>
                  <EditionTools
                    api={runtime.mediaApi}
                    item={detail}
                    edition={edition}
                    busy={false}
                    onPlay={(parts, index) => {
                      void playParts(runtime, channel, detail.title, parts, index);
                    }}
                    onQueue={(ids) => {
                      void runtime.mediaApi.request('queue', 'POST', { partIds: ids });
                    }}
                    onUpdated={updateDetail}
                    onAssigned={(target) => navigate(`/media/${channel}/items/${encodeURIComponent(target.id)}`)}
                  />
                </section>
              ))}
            </div>
          )}
        </ItemQuery>
      </AdminOnly>
    </ItemPageFrame>
  );
}
