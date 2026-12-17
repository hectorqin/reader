import { Callout } from '../../../ui/toolkit.tsx';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { librariesQuery, mediaKeys } from '../queries/media.queries.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { MediaLibraryEditor } from '../components/library-editor.tsx';
import { MediaPermissions } from '../components/permissions.tsx';
import type { Library } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

const channels = ['video', 'music', 'audiobook'] as const;
function channelOf(value: string | undefined): (typeof channels)[number] {
  return value && channels.includes(value as (typeof channels)[number])
    ? (value as (typeof channels)[number])
    : 'video';
}

function AdminOnly({ children, title }: { children: ReactNode; title: string }) {
  const { t } = useI18n();
  const role = useAuthStore((state) => state.verifiedUser?.role);
  return role === 'admin' ? (
    <>{children}</>
  ) : (
    <MediaPageFrame title={title}>
      <Callout tone="error">{t('mediaAdmin.pages.adminRequired')}</Callout>
    </MediaPageFrame>
  );
}

export function MediaLibraryEditPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { channel: routeChannel, libraryId = '' } = useParams();
  const channel = channelOf(routeChannel);
  const query = useQuery(librariesQuery(runtime));
  const library = query.data?.items.find((item) => item.id === libraryId);
  const back = `/media/${channel}/settings/libraries`;
  return (
    <AdminOnly title={t('mediaAdmin.pages.editLibrary')}>
      <MediaPageFrame
        className="media-manager-workspace"
        title={t('mediaAdmin.pages.editLibrary')}
        backTo={back}
        backLabel={t('mediaAdmin.pages.backToLibraries')}
        hideHeader={Boolean(library)}
      >
        <QueryFeedback
          pending={query.isPending}
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {library && (
          <MediaLibraryEditor
            api={runtime.mediaApi}
            library={library}
            onSaved={(updated, rootChanged) => {
              queryClient.setQueryData(librariesQuery(runtime).queryKey, (value: { items: Library[] } | undefined) =>
                value ? { items: value.items.map((item) => (item.id === updated.id ? updated : item)) } : value,
              );
              // A new directory starts a rescan; the list shows its progress.
              if (rootChanged) void queryClient.invalidateQueries({ queryKey: mediaKeys.root(runtime) });
              navigate(back);
            }}
            onCancel={() => navigate(back)}
            onDeleted={() => {
              // Leave first so this page never renders 媒体库不存在, then drop the library and
              // re-fetch: its works, progress and favourites are gone everywhere in media.
              navigate(back);
              queryClient.setQueryData(librariesQuery(runtime).queryKey, (value: { items: Library[] } | undefined) =>
                value ? { items: value.items.filter((item) => item.id !== library.id) } : value,
              );
              void queryClient.invalidateQueries({ queryKey: mediaKeys.root(runtime) });
            }}
          />
        )}
        {!query.isPending && !query.error && !library && (
          <Callout tone="error">{t('mediaAdmin.pages.libraryNotFound')}</Callout>
        )}
      </MediaPageFrame>
    </AdminOnly>
  );
}

export function MediaLibraryPermissionsPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { channel: routeChannel, libraryId = '' } = useParams();
  const channel = channelOf(routeChannel);
  const query = useQuery(librariesQuery(runtime));
  const library = query.data?.items.find((item) => item.id === libraryId);
  const back = `/media/${channel}/settings/libraries`;
  return (
    <AdminOnly title={t('mediaAdmin.pages.permissionsTitle')}>
      <MediaPageFrame
        className="media-manager-workspace"
        title={t('mediaAdmin.pages.permissionsTitle')}
        backTo={back}
        backLabel={t('mediaAdmin.pages.backToLibraries')}
        hideHeader={Boolean(library)}
      >
        <QueryFeedback
          pending={query.isPending}
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {library && (
          <MediaPermissions
            api={runtime.mediaApi}
            library={library}
            onSaved={(access) => {
              queryClient.setQueryData(librariesQuery(runtime).queryKey, (value: { items: Library[] } | undefined) =>
                value
                  ? { items: value.items.map((item) => (item.id === library.id ? { ...item, access } : item)) }
                  : value,
              );
              navigate(back);
            }}
            onCancel={() => navigate(back)}
          />
        )}
        {!query.isPending && !query.error && !library && (
          <Callout tone="error">{t('mediaAdmin.pages.libraryNotFound')}</Callout>
        )}
      </MediaPageFrame>
    </AdminOnly>
  );
}
