import { useEffect, useRef, useState } from 'react';
import type { MediaApi } from '../api/media-api.ts';
import type { MediaPlayer } from '../services/player.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { channelLabels } from '../hooks/use-media-channel.ts';
import { errorLiveText, liveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

interface Preview {
  revision: string;
  channel: 'video' | 'music' | 'audiobook';
  existingCount: number;
  newCount: number;
  partIds: string[];
}
export function SavePlaylist({ api, player }: { api: MediaApi; player: MediaPlayer }) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<LiveText>(''),
    [notice, setNotice] = useState<LiveText>('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  const ids = player.playlistPartIds ?? [];
  const changed = preview && JSON.stringify(preview.partIds) !== JSON.stringify(ids);
  async function run(save: boolean) {
    const signal = abort.current?.signal;
    if (busy || !signal || signal.aborted) return;
    const partIds = ids.slice();
    if (!partIds.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (save && preview && !changed) {
        await api.request(
          'queue/snapshot',
          'PUT',
          { partIds: preview.partIds, expectedRevision: preview.revision },
          signal,
        );
        if (!signal.aborted) {
          setPreview(null);
          setNotice(liveText(() => t('media.savePlaylist.saved')));
        }
      } else {
        const result = await api.request<Omit<Preview, 'partIds'>>('queue/preview', 'POST', { partIds }, signal);
        if (!signal.aborted) setPreview({ ...result, partIds });
      }
    } catch (reason) {
      if (!signal.aborted) {
        setError(errorLiveText(reason, () => t('media.savePlaylist.failed')));
        setPreview(null);
      }
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <section aria-label={t('media.savePlaylist.label')}>
      {!preview && (
        <button disabled={busy || !ids.length} onClick={() => void run(false)}>
          {t('media.savePlaylist.button')}
        </button>
      )}
      {preview && (
        <>
          <p>
            {t('media.savePlaylist.preview', {
              newCount: preview.newCount,
              channel: t(channelLabels[preview.channel]),
              existingCount: preview.existingCount,
            })}
          </p>
          {changed && <p>{t('media.savePlaylist.changed')}</p>}
          <button disabled={busy || !!changed} onClick={() => void run(true)}>
            {t('media.savePlaylist.confirm')}
          </button>
          <button disabled={busy} onClick={() => void run(false)}>
            {t('media.savePlaylist.repreview')}
          </button>
          <button disabled={busy} onClick={() => setPreview(null)}>
            {t('media.savePlaylist.cancel')}
          </button>
        </>
      )}
      {error && <p role="alert">{resolveLiveText(error)}</p>}
      {notice && <p role="status">{resolveLiveText(notice)}</p>}
    </section>
  );
}
