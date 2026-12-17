import type { Item } from '../api/media-api.ts';
import { useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const labels = {
  filename: 'mediaAdmin.sources.filename',
  tag: 'mediaAdmin.sources.tag',
  nfo: 'mediaAdmin.sources.nfo',
} as const satisfies Record<string, MessageKey>;
/** Provider names are brands, the same in every language. */
const brands: Record<string, string> = { tmdb: 'TMDB', musicbrainz: 'MusicBrainz' };
export function MetadataSources({ item }: { item: Item }) {
  const { t } = useI18n();
  const label = (value: string) =>
    Object.hasOwn(labels, value)
      ? t(labels[value as keyof typeof labels])
      : Object.hasOwn(brands, value)
        ? brands[value]!
        : t('mediaAdmin.sources.other');
  const sources = item.metadata.sources;
  const values = sources && typeof sources === 'object' && !Array.isArray(sources) ? Object.values(sources) : [];
  const names = [...new Set(values.filter((value): value is string => typeof value === 'string').map(label))];
  const corrected = Object.keys(item.overrides).length > 0;
  return (
    <p className="media-metadata-sources">
      {t('mediaAdmin.sources.label', {
        sources:
          [...names, ...(corrected ? [t('mediaAdmin.sources.manual')] : [])].join(' · ') ||
          t('mediaAdmin.sources.none'),
      })}
    </p>
  );
}
