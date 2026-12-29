import { tokenizer } from '@tokenizer/range';
import type { IRangeRequestClient } from '@tokenizer/range';
import { lyricsToLrc, parseFromTokenizer } from 'music-metadata';
import type { IAudioMetadata, IOptions } from 'music-metadata';
import { finite } from './probe.ts';
import type { MediaTechnicalInfo, ProbeResult } from './probe.ts';
import type { ScanTrace } from './scan-diagnostics.ts';
import { isRemoteStorageFailure } from './storage/types.ts';
import type { MediaStorage, StorageEntry } from './storage/types.ts';

const MIB = 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
/** The index of a very long audiobook alone can take 15 MiB. */
const MAX_BYTES = 32 * MIB;
/** For the second attempt, on top of what the first one read: enough for the index, tags and covers. */
const MAX_RETRY_BYTES = 16 * MIB;
/** Same limit as for the covers of local files. */
const MAX_PICTURE_BYTES = 5 * MIB;
const TIMEOUT = 60_000;
const MAX_TAG_LENGTH = 32_000;
/** More files in a row which can't be downloaded are taken for an outage. */
const MAX_UNREACHABLE = 8;
/** As many files in a row of one source without range support are taken for all of its files. */
const MAX_WITHOUT_RANGE = 3;

type Source = Pick<MediaStorage, 'open'>;
type RemoteFile = Pick<StorageEntry, 'ref' | 'size' | 'source'>;
export type RemoteProbe = (storage: Source, file: RemoteFile, signal?: AbortSignal) => Promise<ProbeResult>;

/** Off by default: every new or changed file costs a few requests to the remote storage. */
export const remoteProbeEnabled = (): boolean => process.env.MEDIA_REMOTE_AUDIO_METADATA === 'true';

async function parse(
  storage: Source,
  file: RemoteFile,
  signal: AbortSignal,
  maxBytes: number,
  options: IOptions,
): Promise<IAudioMetadata> {
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal]);
  let received = 0;
  const client: IRangeRequestClient = {
    // The directory listing already has the size, which saves a request.
    getHeadInfo: async () => ({ size: file.size, path: file.ref, acceptPartialRequests: true }),
    async getResponse(_method, range = [0, file.size - 1]) {
      const [start, end] = range;
      received += end - start + 1;
      if (received > maxBytes) throw new Error('remote probe read limit exceeded');
      const { stream } = await storage.open(file.ref, { start, end }, combined);
      return {
        size: file.size,
        path: file.ref,
        acceptPartialRequests: true,
        contentRange: { firstBytePosition: start, lastBytePosition: end, instanceLength: file.size },
        async arrayBuffer() {
          const chunks: Buffer[] = [];
          for await (const chunk of stream) chunks.push(Buffer.from(chunk));
          return new Uint8Array(Buffer.concat(chunks));
        },
        async discardBody() {
          stream.destroy();
        },
      };
    },
    abort: () => controller.abort(),
  };
  const reader = await tokenizer(client, { minimumChunkSize: CHUNK_BYTES });
  try {
    return await parseFromTokenizer(reader, { skipPostHeaders: true, ...options });
  } finally {
    await reader.close();
  }
}

/** Only tags and pictures, without the reads which duration and MP4 chapters need. */
const TAGS_ONLY: IOptions = { duration: false, includeChapters: false };

function withTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Retries once without duration and MP4 chapters, so a costly or damaged file still gets its tags. */
async function read(storage: Source, file: RemoteFile, signal?: AbortSignal) {
  const combined = withTimeout(signal);
  try {
    return await parse(storage, file, combined, MAX_BYTES, {
      duration: true,
      // An MP3 without Xing header is sampled instead of read completely.
      estimateDuration: true,
      includeChapters: true,
    });
  } catch (error) {
    combined.throwIfAborted();
    if (isRemoteStorageFailure(error)) throw error;
    return parse(storage, file, combined, MAX_RETRY_BYTES, TAGS_ONLY);
  }
}

/** Same names as ffprobe, which the catalog and artwork select on. */
const PICTURE_CODECS: Record<string, string> = {
  'image/jpeg': 'mjpeg',
  'image/jpg': 'mjpeg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function toTechnicalInfo({ common, format }: IAudioMetadata): MediaTechnicalInfo {
  const lyrics = common.lyrics ?? [];
  const values: Record<string, string | number | undefined> = {
    title: common.title,
    artist: common.artist,
    album_artist: common.albumArtist,
    album: common.album,
    date: common.date ?? common.year,
    track: common.trackNumber,
    disc: common.discNumber,
    description: common.description?.[0],
    lyrics: lyrics.map((entry) => lyricsToLrc(entry)).find(Boolean) ?? lyrics.find((entry) => entry.text)?.text,
  };
  const duration = finite(format.duration);
  const chapters = (common.chapters ?? []).flatMap(({ title, start, end, timeScale = 1 }) => {
    const from = finite(start / timeScale);
    return from === null
      ? []
      : [
          {
            title: (title ?? '').slice(0, MAX_TAG_LENGTH),
            start: from,
            end: end === undefined ? null : finite(end / timeScale),
          },
        ];
  });
  return {
    duration,
    format: format.container ?? '',
    tags: Object.fromEntries(
      Object.entries(values)
        .filter(([, value]) => value !== undefined && value !== '')
        .map(([key, value]) => [key, String(value).slice(0, MAX_TAG_LENGTH)]),
    ),
    streams: [
      {
        index: 0,
        type: 'audio',
        codec: format.codec ?? '',
        attachedPicture: false,
        sampleRate: format.sampleRate,
        channels: format.numberOfChannels,
      },
      ...(common.picture ?? []).map((picture, index) => ({
        index: index + 1,
        type: 'video',
        codec: PICTURE_CODECS[picture.format.toLowerCase()] ?? '',
        attachedPicture: true,
      })),
    ],
    chapters: chapters.flatMap(({ title, start, end }, index) => {
      const until = end ?? chapters[index + 1]?.start ?? duration ?? start;
      return until >= start ? [{ title, start, end: until }] : [];
    }),
  };
}

/** Embedded audio metadata over ranged reads, for storages which have no local path for ffprobe. */
export const probeRemoteAudio: RemoteProbe = async (storage, file, signal) => {
  if (file.size <= 0) return { status: 'failed', info: null };
  try {
    return { status: 'ready', info: toTechnicalInfo(await read(storage, file, signal)) };
  } catch (error) {
    signal?.throwIfAborted();
    // The caller decides whether this is one file or the whole storage.
    if (isRemoteStorageFailure(error)) throw error;
    return { status: 'failed', info: null };
  }
};

/**
 * Probes the files of one scan. A file which can't be downloaded fails on its own; refused credentials and an outage
 * fail the scan, as new files would otherwise be filed under their folder names. A drive without range support still
 * answers, so its files are imported by name, and those of other drives in the same library are still read.
 */
export function remoteAudioProber(
  storage: Source,
  trace: Pick<ScanTrace, 'measure' | 'note'>,
): (file: RemoteFile, signal: AbortSignal) => Promise<ProbeResult> {
  let unreachable = 0;
  const withoutRange = new Map<string, number>();
  return async (file, signal) => {
    const source = file.source ?? '';
    if ((withoutRange.get(source) ?? 0) >= MAX_WITHOUT_RANGE) return { status: 'failed', info: null };
    try {
      const result = await trace.measure('probe', file.ref, () => probeRemoteAudio(storage, file, signal));
      unreachable = 0;
      withoutRange.delete(source);
      return result;
    } catch (error) {
      signal.throwIfAborted();
      const { code } = error as { code?: string };
      if (!isRemoteStorageFailure(error) || code === 'MEDIA_OPENLIST_AUTH') throw error;
      if (code === 'MEDIA_OPENLIST_RANGE') {
        const count = (withoutRange.get(source) ?? 0) + 1;
        withoutRange.set(source, count);
        if (count === MAX_WITHOUT_RANGE) trace.note(`存储不支持 Range，本次扫描不再读取其内嵌资料：/${source}`, true);
      } else if (++unreachable >= MAX_UNREACHABLE) throw error;
      return { status: 'failed', info: null };
    }
  };
}

/** @param index - Stream index given by `probeRemoteAudio` */
export async function readRemotePicture(storage: Source, file: RemoteFile, index: number): Promise<Buffer> {
  const { common } = await parse(storage, file, withTimeout(), MAX_BYTES, TAGS_ONLY);
  const picture = common.picture?.[index - 1];
  if (!picture) throw new Error('embedded picture not found');
  if (picture.data.length > MAX_PICTURE_BYTES) throw new Error('embedded picture too large');
  return Buffer.from(picture.data);
}
