import { Icon } from '../../../ui/icon.tsx';
import { ChannelMenu } from '../components/channel-menu.tsx';
import { Link } from 'react-router-dom';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { librariesQuery } from '../queries/media.queries.ts';
import { MediaPageFrame, QueryFeedback } from '../components/MediaPageFrame.tsx';
import { Narrators, type NarratorLocation } from '../components/narrators.tsx';
import type { MediaChannel, Part } from '../api/media-api.ts';
import { MediaSelect } from '../components/select.tsx';
import { EmptyMediaLibrary } from '../components/empty-library.tsx';
import { CatalogTabs } from '../components/channel-navigation.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';

/**
 * Dedicated narrator workspace. Narrators are backed by the specialised
 * narrator endpoints and therefore cannot be represented by the generic
 * catalog query used by the other audiobook categories.
 */
export function MediaNarratorsPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const navigate = useNavigate();
  const currentLocation = useLocation();
  const { channel: routeChannel, narrator: routeNarrator, workId: routeWorkId } = useParams();
  const channel: MediaChannel = routeChannel === 'audiobook' ? 'audiobook' : 'audiobook';
  const [params] = useSearchParams();
  const libraries = useQuery(librariesQuery(runtime));
  const available = (libraries.data?.items ?? []).filter((item) => item.kind === channel);
  const requested = params.get('library') ?? '';
  const libraryId = available.some((item) => item.id === requested) ? requested : (available[0]?.id ?? '');
  const role = useAuthStore((state) => state.verifiedUser?.role);
  const routeName = routeNarrator ? decodeURIComponent(routeNarrator) : params.get('narrator') || null;
  const routeWork = routeWorkId ? decodeURIComponent(routeWorkId) : (params.get('work') ?? '');
  const initialLocation: NarratorLocation = {
    libraryId,
    name: routeName,
    search: params.get('search') ?? '',
    offset: Math.max(0, Number(params.get('offset')) || 0),
    workId: routeWork,
    editionId: params.get('edition') ?? '',
  };
  const updateLocation = (location: NarratorLocation) => {
    const next = new URLSearchParams(params);
    const values: Record<string, string> = {
      library: location.libraryId,
      narrator: '',
      search: location.search,
      offset: location.offset ? String(location.offset) : '',
      work: '',
      edition: location.editionId,
    };
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const path = location.name
      ? `/media/audiobook/narrators/${encodeURIComponent(location.name)}${location.workId ? `/works/${encodeURIComponent(location.workId)}` : ''}`
      : '/media/audiobook/narrators';
    const search = next.toString();
    const target = `${path}${search ? `?${search}` : ''}`;
    if (`${currentLocation.pathname}${currentLocation.search}` !== target) navigate(target, { replace: true });
  };
  const play = async (parts: Part[], index: number, title: string) => {
    await runtime.player.play(
      parts.map((part) => ({ part, title: `${title} · ${part.title}`, video: false })),
      index,
    );
  };

  const actions = (
    <>
      <Link
        to="/media/search"
        className="media-icon-button"
        aria-label={t('common.search.submit')}
        title={t('common.search.submit')}
      >
        <Icon name="search" size={18} />
      </Link>
      <ChannelMenu channel="audiobook" />
    </>
  );
  return (
    <MediaPageFrame
      className="media-catalog-page"
      title={t('common.channel.audiobook')}
      actions={actions}
      emptyChannel={!libraries.isPending && !libraries.error && !libraryId}
    >
      {/* 演播者 is 有声书's second category: the directory carries the same tab row as the catalog.
        A narrator's own page is a push page with its back button instead. Without any
        library the channel is one empty page and shows no tabs, as in the catalog. */}
      {!routeName && libraryId && <CatalogTabs channel="audiobook" />}
      <QueryFeedback
        pending={libraries.isPending}
        error={libraries.error}
        retry={() => {
          void libraries.refetch();
        }}
      />
      {!libraries.isPending && !libraries.error && !libraryId && (
        <EmptyMediaLibrary
          channel="audiobook"
          hasLibraries={false}
          admin={role === 'admin'}
          category={t('media.category.narrators')}
          onCreate={() => navigate('/media/audiobook/settings/libraries/new')}
          onManage={() => navigate('/media/audiobook/settings/libraries')}
        />
      )}
      {!libraries.isPending && !libraries.error && libraryId && (
        <Narrators
          key={`${routeName ?? ''}:${routeWork}`}
          api={runtime.mediaApi}
          libraryId={libraryId}
          showLibraryName={!requested}
          initialLocation={initialLocation}
          onLocationChange={updateLocation}
          libraryControl={
            <MediaSelect
              variant="plain"
              aria-label={t('media.library')}
              value={libraryId}
              onChange={(event) => {
                const value = event.currentTarget.value;
                const next = new URLSearchParams(params);
                if (value) next.set('library', value);
                else next.delete('library');
                for (const key of ['narrator', 'work', 'edition', 'offset']) next.delete(key);
                navigate(`/media/audiobook/narrators${next.toString() ? `?${next.toString()}` : ''}`, {
                  replace: true,
                });
              }}
            >
              {available.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </MediaSelect>
          }
          onPlay={play}
          onQueue={async (ids) => {
            await runtime.mediaApi.request('queue', 'POST', { partIds: ids });
          }}
          onDetail={(id) => navigate(`/media/audiobook/items/${encodeURIComponent(id)}`)}
        />
      )}
    </MediaPageFrame>
  );
}
