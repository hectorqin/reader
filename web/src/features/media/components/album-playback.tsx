import { Icon } from '../../../ui/icon.tsx';
import { MediaSelect } from './select.tsx';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { useEffect, useState, type ReactNode } from 'react';
import type { Edition, MediaApi, Part } from '../api/media-api.ts';
import { t, useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, liveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';
export interface AlbumTrack {
  id: string;
  title: string;
  disc: number;
  track: number | null;
  editions: Edition[];
}
type Entry = { part: Part; title: string; video: boolean; credit?: string };
export function albumQueue(tracks: AlbumTrack[], start: number, choices: Record<string, string>) {
  const entries: Entry[] = [];
  let count = 0,
    notice = '';
  for (const track of tracks.slice(start)) {
    const available = track.editions.filter(
      (edition) => edition.parts.length && edition.parts.every((part) => part.available),
    );
    const edition = choices[track.id]
      ? available.find((edition) => edition.id === choices[track.id])
      : available.length === 1
        ? available[0]
        : undefined;
    if (!edition) {
      notice = t(available.length ? 'media.album.needsVersion' : 'media.album.incomplete', { title: track.title });
      break;
    }
    if (entries.length + edition.parts.length > 2000) {
      notice = t('media.album.queueLimit');
      break;
    }
    entries.push(...edition.parts.map((part) => ({ part, title: track.title, video: false })));
    count++;
  }
  return { entries, count, notice };
}
export function AlbumPlayback({
  api,
  id,
  onPlay,
  onQueue,
  onDetail,
  actions,
  credit,
  onTracksRead,
  sidebar,
}: {
  api: MediaApi;
  id: string;
  onPlay: (entries: Entry[]) => Promise<void>;
  onQueue: (ids: string[]) => Promise<void>;
  onDetail: (id: string) => void;
  actions?: ReactNode;
  sidebar?: ReactNode;
  credit?: string;
  onTracksRead?: (tracks: AlbumTrack[]) => void;
}) {
  const { t: translate } = useI18n();
  const [tracks, setTracks] = useState<AlbumTrack[]>([]),
    [choices, setChoices] = useState<Record<string, string>>({}),
    [start, setStart] = useState(0);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<LiveText>(''),
    [notice, setNotice] = useState<LiveText>(''),
    [retry, setRetry] = useState(0);
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const [loadCause, setLoadCause] = useState<unknown>();
  const [loadError, setLoadError] = useState<LiveText>(''),
    [failedAction, setFailedAction] = useState<'play' | 'queue'>('play');
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError('');
    setLoadError('');
    setLoadCause(undefined);
    setTracks([]);
    setNotice('');
    void api
      .request<{ tracks: AlbumTrack[] }>(
        'items/' + encodeURIComponent(id) + '/album-playback',
        'GET',
        undefined,
        abort.signal,
      )
      .then((result) => {
        if (!abort.signal.aborted) {
          setTracks(result.tracks);
          onTracksRead?.(result.tracks);
          setChoices({});
          setStart(0);
          setQuery('');
          setPage(0);
        }
      })
      .catch((error) => {
        if (!abort.signal.aborted) {
          setLoadError(errorLiveText(error, () => t('media.album.loadFailed')));
          setLoadCause(error);
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [api, id, retry]);
  const queue = albumQueue(tracks, start, choices),
    filtered = tracks
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => track.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const seconds = tracks.every(
    (track) =>
      track.editions.length === 1 &&
      track.editions[0]!.parts.length > 0 &&
      track.editions[0]!.parts.every((part) => part.end !== null),
  )
    ? tracks.reduce(
        (sum, track) => sum + track.editions[0]!.parts.reduce((n, part) => n + part.end! - part.start, 0),
        0,
      )
    : null;
  const pages = Math.max(1, Math.ceil(filtered.length / 50)),
    current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * 50, (current + 1) * 50),
    discCount = new Set(tracks.map((track) => track.disc)).size,
    multipleDiscs = discCount > 1;
  async function run(action: () => Promise<void>, success: LiveText = '', kind: 'play' | 'queue' = 'play') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
    } catch (error) {
      setFailedAction(kind);
      setError(errorLiveText(error, () => t('media.action.failed')));
    } finally {
      setBusy(false);
    }
  }
  function playFrom(index: number) {
    if (busy) return;
    setStart(index);
    setError('');
    setNotice('');
    const selected = albumQueue(tracks, index, choices);
    if (!selected.entries.length) return;
    void run(() => onPlay(selected.entries.map((entry) => ({ ...entry, ...(credit ? { credit } : {}) }))));
  }
  return (
    <section className="media-album-playback" aria-label={translate('media.album.tracksLabel')}>
      {actions && (loading || loadError) && <div className="media-toolbar media-album-actions">{actions}</div>}
      {loading ? (
        <MediaLoading layout="tracks" label={translate('media.album.loadingTracks')} />
      ) : loadError ? (
        <MediaScreenError
          error={loadCause}
          message={resolveLiveText(loadError)}
          busy={loading}
          retryLabel={translate('media.reload')}
          onRetry={() => setRetry(retry + 1)}
        />
      ) : (
        <>
          <div className="media-toolbar media-album-actions">
            <button
              className="media-primary"
              disabled={busy || !queue.entries.length}
              onClick={() =>
                void run(() => onPlay(queue.entries.map((entry) => ({ ...entry, ...(credit ? { credit } : {}) }))))
              }
            >
              <Icon name="play" size={16} />
              {start > 0 ? translate('media.album.playFromHere') : translate('media.album.playAll')}
            </button>
            <button
              className="media-album-queue"
              aria-label={translate('media.album.addToQueue')}
              title={translate('media.album.addToQueue')}
              disabled={busy || !queue.entries.length}
              onClick={() =>
                void run(
                  () => onQueue(queue.entries.map((entry) => entry.part.id)),
                  liveText(() => t('media.album.addedToQueue')),
                  'queue',
                )
              }
            >
              <Icon name="queue-add" size={16} />
              {translate('media.album.addToQueue')}
            </button>
            {actions}
          </div>
          <div className="media-album-columns">
            <div className="media-album-track-body">
              <div className="media-album-summary">
                <strong>{translate('media.category.tracks')}</strong>
                <span>
                  {translate('media.trackCount', { count: tracks.length })}
                  {seconds !== null && seconds > 0
                    ? ' · ' + translate('media.minutes', { count: Math.floor(seconds / 60) })
                    : ''}
                  {multipleDiscs ? ' · ' + translate('media.album.discCount', { count: discCount }) : ''}
                </span>
                {start > 0 && (
                  <button
                    onClick={() => {
                      setStart(0);
                      setQuery('');
                      setPage(0);
                    }}
                  >
                    {translate('media.album.fromFirst')}
                  </button>
                )}
              </div>
              {start > 0 && tracks[start] && (
                <p className="media-album-start">
                  {translate('media.album.startingFrom', { title: tracks[start]!.title })}
                </p>
              )}
              {queue.notice && <p className="media-season-notice">{queue.notice}</p>}
              {notice && <p role="status">{resolveLiveText(notice)}</p>}
              {tracks.length > 10 && (
                <label className="media-chapter-filter">
                  {translate('media.album.findTrack')}
                  <input
                    type="search"
                    value={query}
                    onInput={(event) => {
                      setQuery(event.currentTarget.value);
                      setPage(0);
                    }}
                  />
                </label>
              )}
              <div className="media-season-list">
                {visible.map(({ track, index }, row) => {
                  const available = track.editions.filter(
                    (edition) => edition.parts.length && edition.parts.every((part) => part.available),
                  );
                  const edition = choices[track.id]
                    ? available.find((edition) => edition.id === choices[track.id])
                    : available.length === 1
                      ? available[0]
                      : undefined;
                  const duration = edition?.parts.every(
                    (part) => part.end !== null && Number.isFinite(part.end) && part.end >= part.start,
                  )
                    ? edition.parts.reduce((total, part) => total + part.end! - part.start, 0)
                    : null;
                  return (
                    <div className="media-album-track" key={track.id}>
                      {multipleDiscs && (row === 0 || visible[row - 1]!.track.disc !== track.disc) && (
                        <h3 className="media-album-disc">
                          {translate('media.album.discNumber', { disc: track.disc })}
                        </h3>
                      )}
                      <div className="media-season-row" data-selected={index === start ? 'true' : undefined}>
                        <span className="media-album-number">{String(track.track ?? index + 1).padStart(2, '0')}</span>
                        <button
                          className="media-album-track-link"
                          aria-label={translate('media.album.playFromTitle', { title: track.title })}
                          disabled={busy || !available.length}
                          onClick={() => playFrom(index)}
                        >
                          <span className="media-album-track-title">
                            {track.title}
                            <small>{!available.length ? translate('media.missingResource') : credit}</small>
                          </span>
                        </button>
                        {duration !== null && (
                          <span
                            className="media-album-duration"
                            aria-label={translate('media.album.durationAria', {
                              minutes: Math.floor(duration / 60),
                              seconds: Math.floor(duration % 60),
                            })}
                          >
                            {Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}
                          </span>
                        )}
                        <button
                          className="media-album-track-detail"
                          aria-label={translate('media.viewDetails', { title: track.title })}
                          title={translate('media.album.trackDetailsTitle')}
                          onClick={() => onDetail(track.id)}
                        >
                          <Icon name="more" size={18} />
                        </button>
                        {track.editions.length > 1 && (
                          <MediaSelect
                            aria-label={translate('media.versionFor', { title: track.title })}
                            value={choices[track.id] ?? (available.length === 1 ? available[0]!.id : '')}
                            onChange={(event) => setChoices({ ...choices, [track.id]: event.currentTarget.value })}
                          >
                            <option key="empty" value="">
                              {translate('media.chooseVersion')}
                            </option>
                            {track.editions.map((edition) => (
                              <option key={edition.id} value={edition.id} disabled={!available.includes(edition)}>
                                {edition.label}
                              </option>
                            ))}
                          </MediaSelect>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {!filtered.length && <p>{translate('media.album.noMatch')}</p>}
              {pages > 1 && (
                <nav className="media-toolbar" aria-label={translate('media.album.pages')}>
                  <button disabled={!current} onClick={() => setPage(current - 1)}>
                    {translate('media.page.previous')}
                  </button>
                  <span>
                    {current + 1} / {pages}
                  </span>
                  <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>
                    {translate('media.page.next')}
                  </button>
                </nav>
              )}
            </div>
            {sidebar}
          </div>
        </>
      )}
      {error && (
        <p role="alert">
          {resolveLiveText(error)}
          {failedAction === 'play' ? (
            <button
              disabled={busy || !queue.entries.length}
              onClick={() =>
                void run(() => onPlay(queue.entries.map((entry) => ({ ...entry, ...(credit ? { credit } : {}) }))))
              }
            >
              {translate('media.problem.retry')}
            </button>
          ) : (
            <span> {translate('media.album.queueCheckHint')}</span>
          )}
        </p>
      )}
    </section>
  );
}
