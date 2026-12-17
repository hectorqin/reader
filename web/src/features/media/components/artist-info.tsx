import type { Item } from '../api/media-api.ts';
import { useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const types: Record<string, Extract<MessageKey, `media.artist.type.${string}`>> = {
  Person: 'media.artist.type.person',
  Group: 'media.artist.type.group',
  Orchestra: 'media.artist.type.orchestra',
  Choir: 'media.artist.type.choir',
  Character: 'media.artist.type.character',
  Other: 'media.artist.type.other',
};
export function ArtistInfo({ item }: { item: Item }) {
  const { t } = useI18n();
  if (item.kind !== 'artist') return null;
  const value = (key: string) => (typeof item.metadata[key] === 'string' ? String(item.metadata[key]).trim() : '');
  const type = value('artistType'),
    area = value('artistArea'),
    note = value('artistDisambiguation');
  if (!type && !area && !note) return null;
  return (
    <section className="media-artist-info" aria-label={t('media.artist.info')}>
      <h2>{t('media.artist.info')}</h2>
      <dl>
        {type && (
          <>
            <dt>{t('media.artist.type')}</dt>
            <dd>{Object.hasOwn(types, type) ? t(types[type]!) : type}</dd>
          </>
        )}
        {area && (
          <>
            <dt>{t('media.artist.area')}</dt>
            <dd>{area}</dd>
          </>
        )}
        {note && (
          <>
            <dt>{t('media.artist.disambiguation')}</dt>
            <dd>{note}</dd>
          </>
        )}
      </dl>
    </section>
  );
}
