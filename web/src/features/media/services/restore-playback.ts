import type { MediaApi } from '../api/media-api.ts';
import { t } from '../../../shared/i18n/index.ts';
import { LocalizedError } from '../../../formats/localized-error.ts';

/** Resolve a stable part ID against current library data, never a saved stream ticket. */
export async function restorePlaybackEntries(api: MediaApi, itemId: string, partId: string, signal: AbortSignal) {
  const item = await api.detail(itemId, signal);
  const edition = item.editions.find((value) => value.parts.some((part) => part.id === partId));
  const part = edition?.parts.find((value) => value.id === partId);
  if (!edition || !part) throw new LocalizedError(() => t('media.restore.changed'));
  if (!part.available) throw new LocalizedError(() => t('media.restore.missing'));
  const video = ['movie', 'episode'].includes(item.kind);
  if (!video && !['track', 'audiobook'].includes(item.kind))
    throw new LocalizedError(() => t('media.restore.notPlayable'));
  const entries = edition.parts
    .filter((value) => value.available)
    .map((part) => ({ part, title: item.title + (edition.parts.length > 1 ? ' · ' + part.title : ''), video }));
  return { entries, index: entries.findIndex((value) => value.part.id === partId) };
}
