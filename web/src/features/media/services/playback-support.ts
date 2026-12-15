import { t } from '../../../shared/i18n/index.ts';
export interface PlaybackStream {
  type: string;
  codec: string;
  attachedPicture?: boolean;
  profile?: string;
}
// Only use codec strings that do not require profile/level data absent from the scan.
const CODECS: Record<string, string> = {
  vp8: 'vp8',
  vp9: 'vp9',
  opus: 'opus',
  vorbis: 'vorbis',
  flac: 'flac',
  mp3: 'mp3',
  ac3: 'ac-3',
  eac3: 'ec-3',
};
const AAC_PROFILES: Record<string, string> = { LC: 'mp4a.40.2', 'HE-AAC': 'mp4a.40.5', 'HE-AACv2': 'mp4a.40.29' };
function codecDeclaration(stream: PlaybackStream, contentType: string) {
  if (
    stream.codec === 'aac' &&
    ['audio/mp4', 'video/mp4'].includes(contentType) &&
    stream.profile &&
    Object.hasOwn(AAC_PROFILES, stream.profile)
  )
    return AAC_PROFILES[stream.profile];
  return Object.hasOwn(CODECS, stream.codec) ? CODECS[stream.codec] : undefined;
}
/** Capability declarations are advisory, including when codec information is present. */
export function playbackSupport(
  media: Pick<HTMLMediaElement, 'canPlayType'>,
  contentType: string,
  streams: PlaybackStream[] = [],
): string {
  if (!contentType || contentType === 'application/octet-stream') return t('media.support.unknownFormat');
  try {
    const playable = streams.filter((stream) => ['audio', 'video'].includes(stream.type) && !stream.attachedPicture);
    const unsupported = playable.filter((stream) => {
      const codec = codecDeclaration(stream, contentType);
      return codec && !media.canPlayType(`${contentType}; codecs="${codec}"`);
    });
    if (unsupported.length) {
      const codecs = [...new Set(unsupported.map((stream) => stream.codec))].join(t('media.support.codecSeparator'));
      return unsupported.some((stream) => stream.type === 'video')
        ? t('media.support.videoCodecs', { codecs })
        : t('media.support.audioCodecs', { codecs });
    }
    if (playable.length && playable.every((stream) => codecDeclaration(stream, contentType)))
      return t('media.support.codecsDeclared');
    if (playable.length) return t('media.support.codecsPartial');
    return media.canPlayType(contentType)
      ? t('media.support.containerDeclared')
      : t('media.support.containerUndeclared');
  } catch {
    return t('media.support.undetectable');
  }
}

export function playbackFailure(error: unknown, mediaError?: Pick<MediaError, 'code'> | null): string {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
  if (name === 'NotAllowedError') return t('media.failure.notAllowed');
  if (name === 'NotSupportedError' || mediaError?.code === 4) return t('media.failure.notSupported');
  if (mediaError?.code === 3) return t('media.failure.decode');
  if (mediaError?.code === 2) return t('media.failure.network');
  if (name === 'AbortError' || mediaError?.code === 1) return t('media.failure.aborted');
  return t('media.failure.other');
}
