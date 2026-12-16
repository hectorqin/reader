import { Icon } from '../../../ui/icon.tsx';
import { MediaSelect } from './select.tsx';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { useEffect, useState } from 'react';
import type { Edition, Item, MediaApi, Part } from '../api/media-api.ts';
import { t, useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

export interface SeasonEpisode {
  id: string;
  title: string;
  editions: Edition[];
}
export function episodeDisplayTitle(index: number, title: string) {
  const normalized = title.trim();
  return /^(第\s*\d+\s*集|E(?:P)?\s*\d+)$/i.test(normalized)
    ? t('media.episode.number', { number: index + 1 })
    : t('media.episode.numberedTitle', { number: index + 1, title: normalized });
}
export function seasonQueue(episodes: SeasonEpisode[], start: number, choices: Record<string, string>) {
  const entries: Array<{ part: Part; title: string; video: boolean }> = [];
  let count = 0,
    notice = '';
  for (const episode of episodes.slice(start)) {
    const versions = episode.editions.filter(
      (edition) => edition.parts.length && edition.parts.every((part) => part.available),
    );
    const selected = choices[episode.id]
      ? versions.find((edition) => edition.id === choices[episode.id])
      : versions.length === 1
        ? versions[0]
        : undefined;
    if (!selected) {
      notice = t(versions.length ? 'media.season.needsVersion' : 'media.season.incomplete', { title: episode.title });
      break;
    }
    if (entries.length + selected.parts.length > 2000) {
      notice = t('media.season.queueLimit');
      break;
    }
    entries.push(...selected.parts.map((part) => ({ part, title: episode.title + ' · ' + part.title, video: true })));
    count++;
  }
  return { entries, count, notice };
}

interface SeasonPlaybackProps {
  api: MediaApi;
  id: string;
  scope?: 'season' | 'series';
  layout?: 'list' | 'grid';
  currentPartId?: string;
  onPlay: (entries: Array<{ part: Part; title: string; video: boolean }>) => Promise<void>;
  onDetail: (id: string) => void;
}

export function SeriesSeasons({ seasons, ...props }: Omit<SeasonPlaybackProps, 'id'> & { seasons: Item[] }) {
  const { t: translate } = useI18n();
  const [selected, setSelected] = useState('');
  const season = seasons.find((item) => item.id === selected) || seasons[0];
  return (
    <section className="media-series-seasons">
      <div className="media-toolbar">
        <h2>{translate('media.episodes.title')}</h2>
        {season && (
          <MediaSelect
            variant="plain"
            aria-label={translate('media.season.chooseSeason')}
            value={season.id}
            onChange={(event) => setSelected(event.currentTarget.value)}
          >
            {seasons.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </MediaSelect>
        )}
      </div>
      {season ? (
        <>
          <SeasonPlayback key={season.id} {...props} id={season.id} layout="grid" />
        </>
      ) : (
        <p className="media-season-notice">{translate('media.season.emptySeries')}</p>
      )}
    </section>
  );
}

export function SeasonPlayback({
  api,
  id,
  scope = 'season',
  layout = 'list',
  currentPartId,
  onPlay,
  onDetail,
}: SeasonPlaybackProps) {
  const { t: translate } = useI18n();
  const [episodes, setEpisodes] = useState<SeasonEpisode[]>([]),
    [start, setStart] = useState(0),
    [choices, setChoices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<LiveText>(''),
    [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const [loadCause, setLoadCause] = useState<unknown>();
  const [loadError, setLoadError] = useState<LiveText>('');
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError('');
    setLoadError('');
    setLoadCause(undefined);
    void api
      .request<{ episodes: SeasonEpisode[] }>(
        'items/' + encodeURIComponent(id) + '/' + scope + '-playback',
        'GET',
        undefined,
        abort.signal,
      )
      .then((result) => {
        if (!abort.signal.aborted) {
          setEpisodes(result.episodes);
          setStart(0);
          setChoices({});
          setQuery('');
          setPage(0);
        }
      })
      .catch((error) => {
        if (!abort.signal.aborted) {
          setLoadError(errorLiveText(error, () => t('media.season.loadFailed')));
          setLoadCause(error);
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [api, id, scope, attempt]);
  const queue = seasonQueue(episodes, start, choices);
  const filtered = episodes
    .map((episode, index) => ({ episode, index }))
    .filter(({ episode }) => episode.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const lastPage = Math.max(0, Math.ceil(filtered.length / 50) - 1),
    currentPage = Math.min(page, lastPage);
  async function play(from = start) {
    const next = seasonQueue(episodes, from, choices);
    if (busy) return;
    setStart(from);
    setError('');
    if (!next.entries.length) return;
    setBusy(true);
    try {
      await onPlay(next.entries);
    } catch (error) {
      setError(errorLiveText(error, () => t('media.playFailed')));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="media-season-playback" aria-label={translate('media.season.sectionLabel')}>
      {loading ? (
        <MediaLoading layout={layout === 'grid' ? 'episodes' : 'tracks'} label={translate('media.season.loading')} />
      ) : loadError ? (
        <MediaScreenError
          error={loadCause}
          message={resolveLiveText(loadError)}
          busy={loading}
          retryLabel={translate('media.reload')}
          onRetry={() => setAttempt(attempt + 1)}
        />
      ) : (
        <>
          {layout === 'list' && (
            <div className="media-toolbar">
              <span>
                {episodes[start]
                  ? translate('media.season.startFrom', { title: episodes[start]!.title })
                  : translate('media.season.noEpisodes')}
              </span>
              <button className="media-primary" disabled={busy || !queue.entries.length} onClick={() => void play()}>
                <Icon name="play" size={16} />
                {translate('media.season.playInOrder', { count: queue.count })}
              </button>
            </div>
          )}
          {episodes.length > (layout === 'grid' ? 50 : 10) && (
            <div className="media-chapter-filter">
              <label>
                {translate('media.season.findEpisodes')}
                <input
                  type="search"
                  value={query}
                  onInput={(event) => {
                    setQuery(event.currentTarget.value);
                    setPage(0);
                  }}
                />
              </label>
              <button
                onClick={() => {
                  setQuery('');
                  setPage(Math.floor(start / 50));
                }}
              >
                {translate('media.season.locateStart')}
              </button>
            </div>
          )}
          {queue.notice && <p className="media-season-notice">{queue.notice}</p>}
          {layout === 'grid' ? (
            <>
              <div className="media-episode-grid">
                {filtered.slice(currentPage * 50, (currentPage + 1) * 50).map(({ episode, index }) => (
                  <button
                    key={episode.id}
                    aria-label={translate('media.playTitle', { title: episode.title })}
                    title={episode.title}
                    aria-pressed={episode.editions.some((e) => e.parts.some((p) => p.id === currentPartId))}
                    disabled={
                      busy || !episode.editions.some((e) => e.parts.length && e.parts.every((p) => p.available))
                    }
                    onClick={() => void play(index)}
                  >
                    <strong>{episodeDisplayTitle(index, episode.title)}</strong>
                    <small>
                      {episode.editions.some((e) => e.parts.some((p) => p.id === currentPartId))
                        ? translate('nav.title.nowPlaying')
                        : episode.editions[0]?.parts.every((p) => p.end !== null)
                          ? translate('media.minutes', {
                              count: Math.max(
                                1,
                                Math.round(
                                  episode.editions[0].parts.reduce((sum, p) => sum + p.end! - p.start, 0) / 60,
                                ),
                              ),
                            })
                          : translate('media.playable')}
                    </small>
                  </button>
                ))}
              </div>
              {episodes[start] && episodes[start]!.editions.length > 1 && (
                <div className="media-episode-selection">
                  <span>{episodes[start]!.title}</span>
                  {episodes[start]!.editions.length > 1 && (
                    <MediaSelect
                      aria-label={translate('media.versionFor', { title: episodes[start]!.title })}
                      value={
                        choices[episodes[start]!.id] ??
                        (episodes[start]!.editions.filter((e) => e.parts.length && e.parts.every((p) => p.available))
                          .length === 1
                          ? episodes[start]!.editions.find((e) => e.parts.length && e.parts.every((p) => p.available))!
                              .id
                          : '')
                      }
                      onChange={(event) => setChoices({ ...choices, [episodes[start]!.id]: event.currentTarget.value })}
                    >
                      <option key="empty" value="">
                        {translate('media.chooseVersion')}
                      </option>
                      {episodes[start]!.editions.map((edition) => (
                        <option
                          key={edition.id}
                          value={edition.id}
                          disabled={!edition.parts.length || edition.parts.some((part) => !part.available)}
                        >
                          {edition.label}
                        </option>
                      ))}
                    </MediaSelect>
                  )}
                  <button
                    className="media-primary"
                    disabled={busy || !queue.entries.length}
                    onClick={() => void play()}
                  >
                    {translate('media.season.playSelectedVersion')}
                  </button>
                  <button onClick={() => onDetail(episodes[start]!.id)}>
                    {translate('media.detail.title.episode')}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="media-season-list">
              {filtered.slice(currentPage * 50, (currentPage + 1) * 50).map(({ episode, index }) => (
                <div className="media-season-row" key={episode.id}>
                  <input
                    type="radio"
                    name={'season-start-' + id}
                    aria-label={translate('media.season.startFrom', { title: episode.title })}
                    checked={start === index}
                    onChange={() => setStart(index)}
                  />
                  <button onClick={() => onDetail(episode.id)}>{episode.title}</button>
                  {episode.editions.length > 1 && (
                    <MediaSelect
                      aria-label={translate('media.versionFor', { title: episode.title })}
                      value={
                        choices[episode.id] ??
                        (episode.editions.filter((e) => e.parts.length && e.parts.every((p) => p.available)).length ===
                        1
                          ? episode.editions.find((e) => e.parts.length && e.parts.every((p) => p.available))!.id
                          : '')
                      }
                      onChange={(event) => setChoices({ ...choices, [episode.id]: event.currentTarget.value })}
                    >
                      <option key="empty" value="">
                        {translate('media.chooseVersion')}
                      </option>
                      {episode.editions.map((edition) => (
                        <option
                          key={edition.id}
                          value={edition.id}
                          disabled={!edition.parts.length || edition.parts.some((part) => !part.available)}
                        >
                          {edition.label}
                        </option>
                      ))}
                    </MediaSelect>
                  )}
                </div>
              ))}
            </div>
          )}
          {!filtered.length && <p>{translate('media.season.noMatch')}</p>}
          {lastPage > 0 && (
            <nav className="media-toolbar" aria-label={translate('media.season.pages')}>
              <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
                {translate('media.page.previous')}
              </button>
              <span>
                {currentPage + 1} / {lastPage + 1}
              </span>
              <button disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>
                {translate('media.page.next')}
              </button>
            </nav>
          )}
        </>
      )}
      {error && (
        <p role="alert">
          {resolveLiveText(error)}
          <button disabled={busy || !queue.entries.length} onClick={() => void play()}>
            {translate('media.problem.retry')}
          </button>
        </p>
      )}
    </section>
  );
}
