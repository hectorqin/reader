import { Icon } from '../../../ui/icon.tsx';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import { MediaCover } from './cover.tsx';
import { itemLabel } from './item-label.ts';
import type { Item, MediaApi, MediaChannel } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import '../styles/favorites.css';

export type FavoriteScope = MediaChannel | 'all';
const scopes = [
  ['all', 'common.action.viewAll'],
  ['video', 'common.channel.video'],
  ['music', 'common.channel.music'],
  ['audiobook', 'common.channel.audiobook'],
] as const;
const kindKeys = {
  movie: 'media.kind.movie',
  series: 'media.kind.series',
  season: 'media.kind.season',
  episode: 'media.kind.episode',
  album: 'media.kind.album',
  artist: 'media.kind.artist',
  track: 'media.kind.track',
  audiobook: 'media.kind.audiobook',
} as const;
type FavoriteKindKey = (typeof kindKeys)[keyof typeof kindKeys];
export const favoriteScope = (value?: string): FavoriteScope =>
  scopes.some(([scope]) => scope === value) ? (value as FavoriteScope) : 'all';
export const favoriteChannel = (item: Item): MediaChannel =>
  item.kind === 'audiobook' ? 'audiobook' : ['album', 'artist', 'track'].includes(item.kind) ? 'music' : 'video';

export function MediaFavorites({
  api,
  items,
  total,
  offset,
  scope,
  busy,
  onScope,
  onPage,
  onOpen,
}: {
  api: MediaApi;
  items: Item[];
  total: number;
  offset: number;
  scope: FavoriteScope;
  busy: boolean;
  onScope: (scope: FavoriteScope) => void;
  onPage: (offset: number) => void;
  onOpen: (item: Item) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="media-favorites" aria-label={t('media.favorites.list')}>
      <div className="media-favorite-tools">
        <p>
          {t('media.favorites.count', { count: total })}
          {scope !== 'all' ? ' · ' + t(scopes.find(([value]) => value === scope)![1]) : ''}
        </p>
        <ActionMenu
          className="media-favorite-filter-menu"
          label={t('media.favorites.filterLabel')}
          title={t('media.favorites.filterTitle')}
          text={t('media.favorites.filter')}
          icon="sliders"
          items={scopes.map(([value, key]) => ({
            label: t(key),
            checked: scope === value,
            onSelect: () => {
              if (scope !== value) onScope(value);
            },
          }))}
        />
      </div>
      <div className="media-favorite-list">
        {items.map((item) => (
          <button type="button" key={item.id} className="media-favorite-row" onClick={() => onOpen(item)}>
            <MediaCover api={api} item={item} square={favoriteChannel(item) === 'music'} />
            <span className="media-favorite-copy">
              <strong title={item.title}>{item.title}</strong>
              <small>
                {[
                  (kindKeys as Record<string, FavoriteKindKey>)[item.kind]
                    ? t((kindKeys as Record<string, FavoriteKindKey>)[item.kind]!)
                    : '',
                  itemLabel(item),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            <Icon name="chevron-right" size={18} />
          </button>
        ))}
      </div>
      {/* No rows but a total means a page past the end (the page clamps it), not an empty list. */}
      {!items.length && !total && (
        <div className="media-personal-empty">
          <Icon name="favorite" size={32} />
          <p>{scope === 'all' ? t('media.favorites.emptyAll') : t('media.favorites.emptyScope')}</p>
          {scope !== 'all' && <button onClick={() => onScope('all')}>{t('media.favorites.viewAll')}</button>}
        </div>
      )}
      {total > 60 && (
        <nav className="media-toolbar" aria-label={t('media.favorites.pages')}>
          <button disabled={busy || offset === 0} onClick={() => onPage(Math.max(0, offset - 60))}>
            {t('media.page.previous')}
          </button>
          <span>{t('media.page.number', { page: Math.floor(offset / 60) + 1 })}</span>
          <button disabled={busy || offset + 60 >= total} onClick={() => onPage(offset + 60)}>
            {t('media.page.next')}
          </button>
        </nav>
      )}
    </section>
  );
}
