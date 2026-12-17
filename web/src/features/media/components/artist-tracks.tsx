import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useState } from 'react';
import type { Item, MediaApi } from '../api/media-api.ts';
import { MediaScreenError } from './screen-error.tsx';
import { MediaLoading } from './loading.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';
export function ArtistTracks({
  api,
  artist,
  onPlay,
  onDetail,
}: {
  api: MediaApi;
  artist: Item;
  onPlay: (id: string) => Promise<void>;
  onDetail: (id: string) => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<Item[]>([]),
    [total, setTotal] = useState(0),
    [offset, setOffset] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<unknown>(),
    [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError(undefined);
    void api
      .items(artist.libraryId, 'track', '', offset, abort.signal, 'default', { artist: artist.title })
      .then((result) => {
        if (!abort.signal.aborted) {
          setItems(result.items);
          setTotal(result.total);
        }
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [api, artist.id, artist.title, artist.libraryId, offset, retry]);
  async function play(id: string) {
    setBusy(true);
    try {
      await onPlay(id);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }
  if (!loading && !error && !total) return null;
  return (
    <section className="media-artist-tracks" aria-label={t('media.artist.tracks')}>
      <h2>
        {t('media.category.tracks')}
        {total > 0 && <small> · {t('media.trackCount', { count: total })}</small>}
      </h2>
      {loading ? (
        <MediaLoading layout="tracks" count={3} />
      ) : error ? (
        <MediaScreenError
          error={error}
          message={error instanceof Error ? error.message : t('media.artist.tracksFailed')}
          busy={busy}
          onRetry={() => setRetry(retry + 1)}
        />
      ) : (
        <>
          <div className="media-track-list">
            {items.map((item, index) => (
              <div className="media-track-entry" key={item.id}>
                <span className="media-track-number">{String(offset + index + 1).padStart(2, '0')}</span>
                <button
                  className="media-track-copy"
                  disabled={busy}
                  aria-label={t('media.playTitle', { title: item.title })}
                  onClick={() => void play(item.id)}
                >
                  <strong>{item.title}</strong>
                  <small>{String(item.overrides.artist ?? item.metadata.artist ?? artist.title)}</small>
                </button>
                <button
                  className="media-track-detail"
                  aria-label={t('media.viewDetails', { title: item.title })}
                  onClick={() => onDetail(item.id)}
                >
                  <Icon name="more" size={18} />
                </button>
              </div>
            ))}
          </div>
          {total > 60 && (
            <nav className="media-toolbar" aria-label={t('media.artist.tracksPages')}>
              <button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 60))}>
                {t('media.page.previous')}
              </button>
              <span>
                {Math.floor(offset / 60) + 1} / {Math.ceil(total / 60)}
              </span>
              <button disabled={offset + 60 >= total} onClick={() => setOffset(offset + 60)}>
                {t('media.page.next')}
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
