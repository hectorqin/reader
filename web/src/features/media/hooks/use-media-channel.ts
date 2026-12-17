import { useLocation, useParams } from 'react-router-dom';
import type { MediaChannel } from '../api/media-api.ts';
import type { MessageKey } from '../../../shared/i18n/index.ts';
export function useMediaChannel(): MediaChannel {
  const { channel: param } = useParams();
  const { pathname } = useLocation();
  // Static routes (audiobook/narrators…) have no :channel param; the path still names it.
  const channel = param ?? /^\/media\/([^/]+)/.exec(pathname)?.[1];
  return channel === 'music' || channel === 'audiobook' ? channel : 'video';
}
/** Message keys of the channels' names: look them up with `t()` when rendering. */
export const channelLabels = {
  video: 'common.channel.video',
  music: 'common.channel.music',
  audiobook: 'common.channel.audiobook',
} as const satisfies Record<MediaChannel, MessageKey>;
/** Each channel's categories; `label` is a message key. */
export const channelCategories: Record<
  MediaChannel,
  ReadonlyArray<{ path: string; kind: string; label: Extract<MessageKey, `media.category.${string}`> }>
> = {
  video: [
    { path: '', kind: 'video', label: 'media.category.home' },
    { path: 'movies', kind: 'movie', label: 'media.category.movies' },
    { path: 'series', kind: 'series', label: 'media.category.series' },
  ],
  music: [
    { path: 'albums', kind: 'album', label: 'media.category.albums' },
    { path: 'artists', kind: 'artist', label: 'media.category.artists' },
    { path: 'tracks', kind: 'track', label: 'media.category.tracks' },
  ],
  audiobook: [
    { path: 'books', kind: 'audiobook', label: 'media.category.audiobooks' },
    { path: 'narrators', kind: 'narrator', label: 'media.category.narrators' },
  ],
};
