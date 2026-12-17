import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { favoritesQuery } from '../queries/media.queries.ts';
import { MediaFavorites, favoriteChannel, favoriteScope } from '../components/favorites.tsx';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';

export function MediaFavoritesPage() {
  const { t } = useI18n();
  const runtime = useRuntime(),
    navigate = useNavigate(),
    location = useLocation(),
    { channel: routeChannel } = useParams(),
    [params, setParams] = useSearchParams();
  const scopedChannel =
    routeChannel === 'video' || routeChannel === 'music' || routeChannel === 'audiobook' ? routeChannel : undefined;
  const queryParams = new URLSearchParams(params);
  if (scopedChannel && !queryParams.has('scope')) queryParams.set('scope', scopedChannel);
  const query = useQuery(favoritesQuery(runtime, queryParams));
  const scope = favoriteScope(queryParams.get('scope') ?? undefined);
  const offset = Math.max(0, Number(params.get('offset')) || 0);
  const patch = (values: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace });
  };
  // Past the last page (a stale link, or favorites removed elsewhere) clamps to the last page instead of
  // claiming there are no favorites; replace, so Back does not return to the empty page (docs/ui.md §3.5).
  const total = query.data?.total;
  const pastEnd = total !== undefined && offset > 0 && offset >= total;
  const lastPage = total ? Math.floor((total - 1) / 60) * 60 : 0;
  useEffect(() => {
    if (pastEnd) patch({ offset: lastPage ? String(lastPage) : '' }, true);
  });
  return (
    <MediaPageFrame
      className="media-secondary-page"
      title={t('nav.title.favorites')}
      backLabel={t('media.favorites.back')}
    >
      <QueryFeedback
        pending={query.isPending}
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
      {query.data && !pastEnd && (
        <MediaFavorites
          api={runtime.mediaApi}
          items={query.data.items}
          total={query.data.total}
          offset={offset}
          scope={scope}
          busy={query.isFetching}
          onScope={(value) => patch({ scope: value, offset: '' })}
          onPage={(value) => patch({ offset: String(value) })}
          onOpen={(item) =>
            navigate(`/media/${favoriteChannel(item)}/items/${encodeURIComponent(item.id)}`, {
              state: { returnTo: location.pathname + location.search },
            })
          }
        />
      )}
    </MediaPageFrame>
  );
}
