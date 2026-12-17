import { Icon } from '../../../ui/icon.tsx';
import { MediaSelect } from './select.tsx';
import { useEffect, useState } from 'react';
import type { Detail, Item, MediaApi } from '../api/media-api.ts';
import type { MediaPlayer } from '../services/player.ts';
import { seasonQueue, episodeDisplayTitle, type SeasonEpisode } from './season-playback.tsx';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText } from '../services/localized-text.ts';

/** Independent of the queued range: opening an episode directly still exposes its season. */
export function VideoEpisodeRail({ api, item, player }: { api: MediaApi; item: Detail; player: MediaPlayer }) {
  const { t } = useI18n();
  const [seasons, setSeasons] = useState<Item[]>([]),
    [seasonId, setSeasonId] = useState(item.parentId || ''),
    [episodes, setEpisodes] = useState<SeasonEpisode[]>([]),
    [choices, setChoices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true),
    [error, setError] = useState<unknown>(),
    [retry, setRetry] = useState(0),
    [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [noticeFrom, setNoticeFrom] = useState<number | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      if (!item.parentId) return;
      const season = await api.detail(item.parentId, abort.signal);
      if (abort.signal.aborted) return;
      setSeasons([season]);
      if (season.parentId) {
        const series = await api.detail(season.parentId, abort.signal);
        if (!abort.signal.aborted) setSeasons(series.children.filter((child) => child.kind === 'season'));
      }
    })().catch(() => {
      /* Current season remains selectable if series metadata is unavailable. */
    });
    return () => abort.abort();
  }, [api, item.parentId]);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError(undefined);
    setPage(0);
    setChoices({});
    setNoticeFrom(null);
    void api
      .request<{ episodes: SeasonEpisode[] }>(
        'items/' + encodeURIComponent(seasonId) + '/season-playback',
        'GET',
        undefined,
        abort.signal,
      )
      .then((result) => {
        if (!abort.signal.aborted) setEpisodes(result.episodes);
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [api, seasonId, retry]);
  async function play(index: number) {
    if (busy) return;
    const queue = seasonQueue(episodes, index, choices);
    setNoticeFrom(queue.notice ? index : null);
    if (!queue.entries.length) return;
    setBusy(true);
    try {
      await player.play(queue.entries);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }
  const notice = noticeFrom !== null ? seasonQueue(episodes, noticeFrom, choices).notice : '';
  const pages = Math.ceil(episodes.length / 50);
  return (
    <aside className="media-episode-rail" aria-label={t('media.detail.title.season')}>
      <header>
        <h2>{t('media.episodes.title')}</h2>
        {seasons.length > 0 && (
          <MediaSelect
            aria-label={t('media.episodeRail.chooseSeason')}
            value={seasonId}
            onChange={(event) => setSeasonId(event.currentTarget.value)}
          >
            {seasons.map((season) => (
              <option key={season.id} value={season.id}>
                {season.title}
              </option>
            ))}
          </MediaSelect>
        )}
      </header>
      {loading ? (
        <MediaLoading layout="tracks" count={3} label={t('media.season.loading')} />
      ) : error ? (
        <MediaScreenError
          error={error}
          message={resolveLiveText(errorLiveText(error, () => t('media.episodeRail.unavailable')))}
          busy={busy}
          onRetry={() => setRetry(retry + 1)}
        />
      ) : (
        <div className="media-video-episodes">
          {episodes.slice(page * 50, page * 50 + 50).map((episode, index) => {
            const available = episode.editions.filter(
                (edition) => edition.parts.length && edition.parts.every((part) => part.available),
              ),
              current = episode.editions.some((edition) =>
                edition.parts.some((part) => part.id === player.currentPartId),
              );
            return (
              <div key={episode.id}>
                <button
                  aria-current={current ? 'true' : undefined}
                  disabled={busy || current || !available.length}
                  onClick={() => void play(page * 50 + index)}
                >
                  <span>{String(page * 50 + index + 1).padStart(2, '0')}</span>
                  <span>
                    {episodeDisplayTitle(page * 50 + index, episode.title)}
                    <small>
                      {current
                        ? t('nav.title.nowPlaying')
                        : available.length
                          ? t('media.playable')
                          : t('media.missingResource')}
                    </small>
                  </span>
                  {current && <Icon name="check" size={16} />}
                </button>
                {available.length > 1 && (
                  <MediaSelect
                    aria-label={t('media.versionFor', { title: episode.title })}
                    value={choices[episode.id] || ''}
                    onChange={(event) => setChoices({ ...choices, [episode.id]: event.currentTarget.value })}
                  >
                    <option key="empty" value="">
                      {t('media.chooseVersion')}
                    </option>
                    {available.map((edition) => (
                      <option key={edition.id} value={edition.id}>
                        {edition.label}
                      </option>
                    ))}
                  </MediaSelect>
                )}
              </div>
            );
          })}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {!loading && !error && !episodes.length && <p>{t('media.episodeRail.empty')}</p>}
      {pages > 1 && (
        <nav aria-label={t('media.episodeRail.pages')}>
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            {t('media.page.previous')}
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            {t('media.page.next')}
          </button>
        </nav>
      )}
    </aside>
  );
}
