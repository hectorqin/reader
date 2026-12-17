import type { Edition, Item } from '../api/media-api.ts';
import { Link } from 'react-router-dom';
import { t, useI18n } from '../../../shared/i18n/index.ts';

const kindKeys = {
  movie: 'media.kind.movie',
  series: 'media.kind.series',
  season: 'media.kind.season',
  episode: 'media.kind.episode',
  artist: 'media.kind.musician',
  album: 'media.kind.album',
  track: 'media.kind.track',
  audiobook: 'media.kind.audiobook',
} as const;
type DetailKindKey = (typeof kindKeys)[keyof typeof kindKeys];

const detailTitleKeys = {
  movie: 'media.detail.title.movie',
  series: 'media.detail.title.series',
  season: 'media.detail.title.season',
  episode: 'media.detail.title.episode',
  artist: 'media.detail.title.artist',
  album: 'media.detail.title.album',
  track: 'media.detail.title.track',
  audiobook: 'media.detail.title.audiobook',
} as const;
type DetailTitleKey = (typeof detailTitleKeys)[keyof typeof detailTitleKeys];

export function mediaDetailLabel(kind: string) {
  return t((detailTitleKeys as Record<string, DetailTitleKey>)[kind] ?? 'media.detail.title.default');
}

export function MediaDetailHeading({
  item,
  edition,
  trackCount,
  seasonCount,
}: {
  item: Item;
  libraryName?: string | undefined;
  edition?: Edition;
  trackCount?: number;
  seasonCount?: number;
}) {
  const { t: translate } = useI18n();
  const field = (key: string) => item.overrides[key] ?? item.metadata[key];
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
  const credit =
    item.kind === 'audiobook'
      ? text(field('author'))
      : ['track', 'album'].includes(item.kind)
        ? text(field('artist')) || text(field('albumArtist'))
        : '';
  const year = text(field('year'));
  const narrator = item.kind === 'audiobook' ? text(field('narrator')) : '';
  const credits = [
    credit && item.kind !== 'album'
      ? item.kind === 'audiobook'
        ? translate('media.credit.author', { name: credit })
        : credit
      : '',
    narrator ? translate('media.credit.narrator', { name: narrator }) : '',
    year,
    text(field('genre')),
    trackCount !== undefined ? translate('media.trackCount', { count: trackCount }) : '',
    seasonCount !== undefined ? translate('media.seasonCount', { count: seasonCount }) : '',
  ].filter(Boolean);
  const knownDuration =
    edition &&
    edition.parts.length > 0 &&
    edition.parts.every((part) => part.end !== null && Number.isFinite(part.end) && part.end >= part.start)
      ? edition.parts.reduce((sum, part) => sum + part.end! - part.start, 0)
      : null;
  const minutes = knownDuration === null ? 0 : Math.floor(knownDuration / 60);
  const duration =
    knownDuration === null
      ? ''
      : minutes >= 60
        ? minutes % 60
          ? translate('media.duration.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
          : translate('media.duration.hours', { hours: Math.floor(minutes / 60) })
        : minutes
          ? translate('media.duration.minutes', { minutes })
          : translate('media.duration.seconds', { seconds: Math.floor(knownDuration) });
  const kindKey = (kindKeys as Record<string, DetailKindKey>)[item.kind];
  return (
    <div className="media-detail-heading">
      {kindKey && <small className="media-detail-kind">{translate(kindKey)}</small>}
      <h1>{item.title}</h1>
      {item.kind === 'album' && credit && (
        <p className="media-detail-artist">
          {item.parentId ? (
            <Link to={'/media/music/items/' + encodeURIComponent(item.parentId)}>
              {credit} <span aria-hidden="true">›</span>
            </Link>
          ) : (
            credit
          )}
        </p>
      )}
      {!!credits.length && <p className="media-detail-credit">{credits.join(' · ')}</p>}
      {edition && (
        <div className="media-detail-facts">
          {item.kind === 'audiobook' && <span>{translate('media.chapterCount', { count: edition.parts.length })}</span>}
          {duration && <span>{duration}</span>}
          {text(field('country')) && <span>{text(field('country'))}</span>}
        </div>
      )}
    </div>
  );
}
