import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useRef, useState } from 'react';
import type { MediaApi } from '../api/media-api.ts';
import type { MediaPlayer } from '../services/player.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { t, useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';
interface LyricsData {
  synced: boolean;
  lines: Array<{ time: number | null; text: string }>;
  source: string;
}
export function Lyrics({ api, player }: { api: MediaApi; player: MediaPlayer }) {
  const { t: translate } = useI18n();
  const partId = player.currentPartId;
  const [data, setData] = useState<LyricsData | null>(null),
    [error, setError] = useState<LiveText>(''),
    [retry, setRetry] = useState(0),
    [position, setPosition] = useState(player.position),
    [follow, setFollow] = useState(true);
  const viewport = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setData(null);
    setError('');
    setFollow(true);
    void api
      .request<LyricsData>('parts/' + encodeURIComponent(partId) + '/lyrics', 'GET', undefined, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setData(result);
      })
      .catch((error) => {
        if (!abort.signal.aborted) setError(errorLiveText(error, () => t('media.lyrics.loadFailed')));
      });
    return () => abort.abort();
  }, [api, partId, retry]);
  useEffect(() => {
    setPosition(player.position);
    const timer = setInterval(() => setPosition(player.position), 250);
    return () => clearInterval(timer);
  }, [player, partId]);
  let activeTime: number | null = null;
  if (data?.synced)
    for (const line of data.lines) {
      if (line.time !== null && line.time <= position) activeTime = line.time;
      else break;
    }
  useEffect(() => {
    if (!follow || activeTime === null) return;
    const host = viewport.current;
    if (!host) return;
    const align = () => {
      const current = host.querySelectorAll<HTMLElement>('[aria-current=true]'),
        first = current[0],
        last = current[current.length - 1];
      if (!first || !last) return;
      const height = last.offsetTop + last.offsetHeight - first.offsetTop;
      host.scrollTop = Math.max(
        0,
        first.offsetTop - (height > host.clientHeight - 32 ? 16 : (host.clientHeight - height) / 2),
      );
    };
    align();
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(align);
    resize.observe(host);
    host.querySelectorAll('[aria-current=true]').forEach((line) => resize.observe(line));
    document.fonts?.addEventListener('loadingdone', align);
    return () => {
      resize.disconnect();
      document.fonts?.removeEventListener('loadingdone', align);
    };
  }, [activeTime, follow]);
  return (
    <section className="media-lyrics" aria-label={translate('media.lyrics.title')}>
      {error ? (
        <div className="media-lyrics-empty" role="alert">
          <Icon name="music" size={32} />
          <h3>{translate('media.lyrics.unavailable')}</h3>
          <p>{resolveLiveText(error)}</p>
          <button onClick={() => setRetry(retry + 1)}>{translate('media.lyrics.retry')}</button>
        </div>
      ) : !data ? (
        <>
          <FloatingNotice message={translate('media.lyrics.loading')} busy />
          <div
            className="media-lyrics-empty media-lyrics-loading"
            role="status"
            aria-label={translate('media.lyrics.loadingLabel')}
          >
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" />
          </div>
        </>
      ) : !data.lines.length ? (
        <div className="media-lyrics-empty">
          <Icon name="music" size={32} />
          <h3>{translate('media.lyrics.emptyTitle')}</h3>
          <p>{translate('media.lyrics.emptyHint')}</p>
        </div>
      ) : (
        <>
          <div className="media-toolbar media-lyrics-toolbar">
            <small
              title={
                data.source === 'sidecar'
                  ? translate('media.lyrics.sourceSidecar')
                  : translate('media.lyrics.sourceEmbedded')
              }
            >
              {data.synced ? translate('media.lyrics.syncedHint') : translate('media.lyrics.plainHint')}
            </small>
            {data.synced && (
              <button
                aria-label={follow ? translate('media.lyrics.pauseFollow') : translate('media.lyrics.follow')}
                title={follow ? translate('media.lyrics.pauseFollow') : translate('media.lyrics.follow')}
                aria-pressed={follow}
                onClick={() => setFollow(!follow)}
              >
                <Icon name="locate" size={18} />
              </button>
            )}
          </div>
          <div
            ref={viewport}
            className="media-lyrics-lines"
            tabIndex={0}
            aria-label={translate('media.lyrics.linesLabel')}
            onWheel={() => setFollow(false)}
            onTouchStart={() => setFollow(false)}
            onKeyDown={(event) => {
              if (
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
              )
                return;
              // Avoid a native page-scroll animation finishing after the user resumes following.
              event.preventDefault();
              setFollow(false);
              const host = event.currentTarget;
              host.scrollTop =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? host.scrollHeight
                    : host.scrollTop +
                      (event.key === 'ArrowUp'
                        ? -40
                        : event.key === 'ArrowDown'
                          ? 40
                          : event.key === 'PageUp'
                            ? -host.clientHeight * 0.8
                            : host.clientHeight * 0.8);
            }}
          >
            {data.lines.map((line, index) =>
              line.time === null ? (
                <p key={index}>{line.text}</p>
              ) : (
                <button
                  key={index}
                  data-secondary={index > 0 && data.lines[index - 1]?.time === line.time ? 'true' : undefined}
                  disabled={player.playbackUnavailable}
                  aria-current={line.time === activeTime ? 'true' : undefined}
                  onClick={() => {
                    player.seek(line.time!);
                    setPosition(line.time!);
                    setFollow(true);
                  }}
                >
                  {line.text || '♪'}
                </button>
              ),
            )}
          </div>
        </>
      )}
    </section>
  );
}
