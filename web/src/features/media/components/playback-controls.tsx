import { Icon } from '../../../ui/icon.tsx';
import { MediaSelect } from './select.tsx';
import { SleepTimerOptions } from './sleep-timer.tsx';
import { PlayModeCycle, PlayModeSegments } from './play-mode.tsx';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import type { MediaPlayer } from '../services/player.ts';
import { useEffect, useState, useRef, useLayoutEffect, useReducer } from 'react';
import type { Detail, MediaApi, Part } from '../api/media-api.ts';
import { MediaCover } from './cover.tsx';
import { AudiobookChapters } from './audiobook-chapters.tsx';
import type { ChapterPosition } from './edition-details.tsx';
import { SavePlaylist } from './save-playlist.tsx';
import { Lyrics } from './lyrics.tsx';
import { AudioToolSheet, PlaybackFavorite } from './audio-tools.tsx';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { PlaybackProblem } from './playback-problem.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, liveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

function PlayingArtwork({
  api,
  item,
  failed,
  onRetry,
  player,
  lyrics,
}: {
  api: MediaApi;
  item: Detail | null;
  failed: boolean;
  onRetry: () => void;
  player: MediaPlayer;
  lyrics: boolean;
}) {
  const { t } = useI18n();
  const field = (key: string) => item?.overrides[key] ?? item?.metadata[key];
  const edition = item?.editions?.find((entry) => entry.parts.some((part) => part.id === player.currentPartId)),
    chapter = edition?.parts.find((part) => part.id === player.currentPartId);
  const book = item?.kind === 'audiobook';
  const credit = book
    ? [
        field('narrator') && t('media.credit.narrator', { name: String(field('narrator')) }),
        field('author') && t('media.credit.author', { name: String(field('author')) }),
      ]
        .filter(Boolean)
        .join(' · ')
    : [field('artist'), field('album')].filter(Boolean).join(' · ');
  const title = book ? chapter?.title || item.title : item?.kind === 'track' ? item.title : player.title;
  return (
    <>
      {lyrics ? (
        <>
          <div className="media-lyrics-heading">
            <h2 className="media-playing-title">{title}</h2>
            {credit && <p>{credit}</p>}
          </div>
          <Lyrics key={player.currentPartId} api={api} player={player} />
        </>
      ) : (
        <div className="media-playing-artwork">
          {!item && !failed && <FloatingNotice message={t('media.controls.loadingMeta')} busy />}
          {item ? (
            <MediaCover api={api} item={item} square={!book} retryable />
          ) : (
            <div
              className="media-artwork-placeholder"
              role="status"
              aria-label={failed ? t('media.controls.metaUnavailable') : t('media.controls.loadingMetaLabel')}
            >
              {failed ? t('media.controls.metaUnavailable') : null}
            </div>
          )}
          <div className="media-playing-copy">
            <div>
              {book && chapter && (
                <p className="media-playing-chapter">
                  {t('media.controls.chapterPosition', {
                    current: edition!.parts.indexOf(chapter) + 1,
                    total: edition!.parts.length,
                    title: item.title,
                  })}
                </p>
              )}
              <h2 className="media-playing-title">{title}</h2>
              {credit && <p>{credit}</p>}
              {failed && (
                <p role="alert">
                  {t('media.controls.metaFailedNotice')}
                  <button onClick={onRetry}>{t('media.controls.retryMeta')}</button>
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function PlayingChapters({
  api,
  player,
  item,
  error,
  cause,
  onRetry,
}: {
  api: MediaApi;
  player: MediaPlayer;
  item: Detail | null;
  error: string;
  cause: unknown;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const [editionId, setEditionId] = useState('');
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<LiveText>(''),
    [position, setPosition] = useState<ChapterPosition>({ query: '', page: 0 });
  useEffect(() => {
    if (item)
      setEditionId((previous) =>
        item.editions.some((entry) => entry.id === previous)
          ? previous
          : item.editions.find((entry) => entry.parts.some((part) => part.id === player.currentPartId))?.id ||
            item.editions[0]?.id ||
            '',
      );
  }, [item]);
  async function run(action: () => Promise<void>, queue = false) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await action();
      if (queue) setNotice(liveText(() => t('media.controls.addedToQueue')));
    } catch (error) {
      const base = errorLiveText(error, () => t('media.action.failed'));
      setNotice(liveText(() => resolveLiveText(base) + (queue ? ' ' + t('media.controls.checkQueueHint') : '')));
    } finally {
      setBusy(false);
    }
  }
  if (!item && !error) return <MediaLoading layout="tracks" label={t('media.controls.loadingChapters')} />;
  if (!item)
    return (
      <MediaScreenError
        error={cause}
        message={error}
        busy={false}
        onRetry={onRetry}
        retryLabel={t('media.controls.retryChapters')}
      />
    );
  return (
    <>
      <AudiobookChapters
        api={api}
        item={item}
        editionId={editionId}
        currentPartId={player.currentPartId}
        busy={busy}
        onEditionChange={(id) => {
          setEditionId(id);
          setPosition({ query: '', page: 0 });
          setNotice('');
        }}
        onPlay={(parts: Part[], index: number) =>
          void run(() =>
            player.play(
              parts.map((part) => ({ part, title: item.title + ' · ' + part.title, video: false })),
              index,
            ),
          )
        }
        onQueue={(ids) =>
          void run(async () => {
            await api.request('queue', 'POST', { partIds: ids });
          }, true)
        }
        onRefresh={onRetry}
        position={position}
        onPositionChange={setPosition}
      />
      {notice && <p role="status">{resolveLiveText(notice)}</p>}
    </>
  );
}

/** The player is an imperative EventTarget: queue edits (上移 / 移除, native queue
 * updates, track changes) only announce themselves through its `change` event. */
function usePlayerChanges(player: MediaPlayer) {
  const [, changed] = useReducer((version: number) => version + 1, 0);
  useEffect(() => {
    if (typeof player.addEventListener !== 'function') return;
    const listener = () => changed();
    player.addEventListener('change', listener);
    return () => player.removeEventListener('change', listener);
  }, [player]);
}

function CurrentPlaylist({ player, modes }: { player: MediaPlayer; modes: boolean }) {
  const { t } = useI18n();
  usePlayerChanges(player);
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const [editing, setEditing] = useState(false),
    [selected, setSelected] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(player.currentPlaylist.length > 10);
  const entries = player.currentPlaylist,
    filtered = entries.filter((entry) => entry.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const last = Math.max(0, Math.ceil(filtered.length / 50) - 1),
    currentPage = Math.min(page, last);
  const active = entries.find((entry) => entry.index === selected);
  return (
    <section className="media-current-playlist" aria-label={t('media.controls.currentPlaylist')}>
      <div className="media-playlist-toolbar">
        <h2>{t('media.controls.currentQueue')}</h2>
        <small>
          {t('media.controls.queueSummary', {
            count: entries.length,
            current:
              Math.max(
                0,
                entries.findIndex((entry) => entry.current),
              ) + 1,
          })}
        </small>
        <ActionMenu
          className="media-playlist-tools media-icon-button"
          label={t('media.controls.queueActions')}
          items={[
            {
              label: searchOpen ? t('media.controls.hideSearch') : t('media.album.findTrack'),
              icon: <Icon name="search" size={18} />,
              onSelect: () => {
                setSearchOpen(!searchOpen);
                if (searchOpen) {
                  setQuery('');
                  setPage(0);
                }
              },
            },
            {
              label: editing ? t('media.queue.doneEditing') : t('media.queue.edit'),
              icon: <Icon name="edit" size={18} />,
              disabled: !player.canEditPlaylist,
              onSelect: () => setEditing(!editing),
            },
          ]}
        />
      </div>
      {modes && player.canChoosePlayMode && <PlayModeSegments player={player} />}
      {searchOpen && (
        <div className="media-playlist-search">
          <label>
            {t('media.controls.findTrackOrChapter')}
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
              setPage(
                Math.floor(
                  Math.max(
                    0,
                    entries.findIndex((entry) => entry.current),
                  ) / 50,
                ),
              );
            }}
          >
            {t('media.controls.locateCurrent')}
          </button>
        </div>
      )}
      {editing && <p>{t('media.controls.editHint')}</p>}
      <ol start={currentPage * 50 + 1}>
        {filtered.slice(currentPage * 50, currentPage * 50 + 50).map((entry) => (
          <li key={entry.index}>
            <button
              className="media-playlist-select"
              aria-current={entry.current ? 'true' : undefined}
              disabled={!player.canSelectPlaylist || entry.current}
              onClick={() => void player.selectPlaylist(entry.index)}
            >
              <span className="media-playlist-number" aria-hidden="true">
                {entry.current ? <Icon name="speaker" size={16} /> : String(entry.index + 1).padStart(2, '0')}
              </span>
              <span>
                <strong>{entry.title}</strong>
                {entry.credit && <small>{entry.credit}</small>}
              </span>
            </button>
            {editing && (
              <div className="media-playlist-edit">
                <button
                  aria-label={t('media.queue.moveUpItem', { title: entry.title })}
                  title={t('media.queue.moveUp')}
                  disabled={!player.canEditPlaylist || entry.index === 0}
                  onClick={() => player.editPlaylist(entry.index, -1)}
                >
                  <Icon name="arrow-up" size={16} />
                </button>
                <button
                  aria-label={t('media.queue.moveDownItem', { title: entry.title })}
                  title={t('media.queue.moveDown')}
                  disabled={!player.canEditPlaylist || entry.index === entries.length - 1}
                  onClick={() => player.editPlaylist(entry.index, 1)}
                >
                  <Icon name="arrow-down" size={16} />
                </button>
              </div>
            )}
            {entry.duration !== null && entry.duration !== undefined && (
              <time>
                {Math.floor(entry.duration / 60)}:{String(Math.floor(entry.duration) % 60).padStart(2, '0')}
              </time>
            )}
            {editing ? (
              <button
                className="media-playlist-remove"
                aria-label={t('media.queue.removeItem', { title: entry.title })}
                title={t('media.controls.removeFromCurrent')}
                disabled={!player.canEditPlaylist || entry.current}
                onClick={() => player.editPlaylist(entry.index, 0)}
              >
                <Icon name="close" size={16} />
              </button>
            ) : (
              <button
                className="media-playlist-more"
                aria-label={t('media.controls.moreItemActions', { title: entry.title })}
                onClick={() => setSelected(entry.index)}
              >
                <Icon name="more" size={20} />
              </button>
            )}
          </li>
        ))}
      </ol>
      {active && (
        <AudioToolSheet title={active.title} onClose={() => setSelected(null)}>
          <button
            disabled={!player.canSelectPlaylist || active.current}
            onClick={() => {
              void player.selectPlaylist(active.index);
              setSelected(null);
            }}
          >
            {t('media.controls.playThis')}
          </button>
          <button
            disabled={!player.canEditPlaylist || active.current}
            onClick={() => {
              player.editPlaylist(active.index, 0);
              setSelected(null);
            }}
          >
            {t('media.controls.removeFromQueue')}
          </button>
        </AudioToolSheet>
      )}
      {!filtered.length && <p>{t('media.controls.noMatch')}</p>}
      {last > 0 && (
        <nav aria-label={t('media.controls.playlistPages')}>
          <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
            {t('media.page.previous')}
          </button>
          <span>
            {currentPage + 1} / {last + 1}
          </span>
          <button disabled={currentPage === last} onClick={() => setPage(currentPage + 1)}>
            {t('media.page.next')}
          </button>
        </nav>
      )}
    </section>
  );
}

function AudioTimeline({ player }: { player: MediaPlayer }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (host.current ? player.mountAudioControls?.(host.current) : undefined), [player]);
  return <div className="media-inline-timeline" ref={host} />;
}

function VolumeControl({ player }: { player: MediaPlayer }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (host.current ? player.mountVolumeControl?.(host.current) : undefined), [player]);
  return <div ref={host} />;
}

export type PlaybackPanel = 'main' | 'lyrics' | 'queue' | 'chapters';
export function PlaybackControls({
  player,
  api,
  panel,
  onPanelChange,
  onBack,
  onFavoriteChange,
}: {
  player: MediaPlayer;
  api: MediaApi;
  panel?: PlaybackPanel;
  onPanelChange?: (panel: PlaybackPanel) => void;
  onBack?: () => void;
  onFavoriteChange?: (id: string, favorite: boolean) => void;
}) {
  const { t } = useI18n();
  usePlayerChanges(player);
  const [localPanel, setLocalPanel] = useState<PlaybackPanel>('main');
  const [detail, setDetail] = useState<Detail | null>(null),
    [failed, setFailed] = useState<LiveText>(''),
    [cause, setCause] = useState<unknown>(),
    [retry, setRetry] = useState(0);
  const [tool, setTool] = useState<'more' | 'versions' | 'sleep' | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<LiveText>('');
  const itemId = player.currentItemId;
  useEffect(() => {
    const abort = new AbortController();
    setDetail(null);
    setFailed('');
    setCause(undefined);
    if (itemId)
      void api
        .detail(itemId, abort.signal)
        .then((value) => {
          if (!abort.signal.aborted) setDetail(value);
        })
        .catch((error) => {
          if (!abort.signal.aborted) {
            setFailed(errorLiveText(error, () => t('media.controls.metaFailed')));
            setCause(error);
          }
        });
    return () => abort.abort();
  }, [api, itemId, retry]);
  useEffect(() => {
    setTool(null);
    setNotice('');
  }, [itemId]);
  const item = detail?.id === itemId ? detail : null;
  // The browsing channel can differ from the still-playing item's channel.
  const channel = player.isVideo
    ? 'video'
    : item?.kind === 'audiobook'
      ? 'audiobook'
      : item?.kind === 'track'
        ? 'music'
        : undefined;
  const requestedView = panel ?? localPanel,
    view =
      requestedView === 'chapters' && !!channel && channel !== 'audiobook'
        ? 'main'
        : requestedView === 'lyrics' && channel !== 'music'
          ? 'main'
          : requestedView,
    lyrics = view === 'lyrics';
  const setView = (value: PlaybackPanel) => {
    if (onPanelChange) onPanelChange(value);
    else setLocalPanel(value);
  };
  const edition = item?.editions?.find((entry) => entry.parts.some((part) => part.id === player.currentPartId));
  const partLabel =
    channel === 'audiobook'
      ? t('media.part.chapter')
      : channel === 'music'
        ? t('media.part.track')
        : channel === 'video'
          ? t('media.part.episode')
          : undefined;
  function open(value: 'more' | 'versions' | 'sleep') {
    setNotice('');
    setTool(value);
  }
  async function changeVersion(id: string) {
    if (busy || !item) return;
    const target = item.editions.find((entry) => entry.id === id);
    if (!target || !target.parts.length || target.parts.some((part) => !part.available)) return;
    setBusy(true);
    setNotice('');
    try {
      await player.play(target.parts.map((part) => ({ part, title: item.title + ' · ' + part.title, video: false })));
      if (!player.error) setTool(null);
    } catch (error) {
      setNotice(errorLiveText(error, () => t('media.controls.versionSwitchFailed')));
    } finally {
      setBusy(false);
    }
  }
  if (!player.active) return null;
  const speed = (
    <div className="media-speed-control" title={t('media.controls.playbackSpeed')}>
      <Icon name="speed" size={18} />
      <span className="media-speed-label">{t('media.controls.speed')}</span>
      <MediaSelect
        aria-label={t('media.controls.speed')}
        value={player.playbackRate}
        onChange={(e) => player.speed(Number(e.currentTarget.value))}
      >
        {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((value) => (
          <option key={value} value={value}>
            {Number.isInteger(value) ? value.toFixed(1) : value}×
          </option>
        ))}
      </MediaSelect>
    </div>
  );
  return (
    <>
      {onBack && (
        <header className="media-heading media-audio-heading">
          <button
            className="media-back-button"
            aria-label={
              requestedView === 'main' ? t('media.playerPage.backAria') : t('media.controls.backPlaybackAria')
            }
            title={requestedView === 'main' ? t('media.problem.back') : t('media.controls.backPlayback')}
            onClick={onBack}
          >
            <Icon name="chevron-left" size={20} />
          </button>
          <strong>
            {view === 'chapters'
              ? t('media.detail.chapterList')
              : view === 'lyrics'
                ? t('media.lyrics.title')
                : view === 'queue'
                  ? t('media.controls.queueTitle')
                  : channel === 'music'
                    ? t('media.controls.musicPlayer')
                    : channel === 'audiobook'
                      ? t('media.controls.audiobookPlayer')
                      : channel === 'video'
                        ? t('media.playerPage.video')
                        : t('nav.title.nowPlaying')}
          </strong>
          <button
            className="media-icon-button"
            aria-label={t('media.controls.moreOptions')}
            title={t('media.controls.moreOptions')}
            onClick={() => open('more')}
          >
            <Icon name="more" size={20} />
          </button>
        </header>
      )}
      <section
        className="media-playback-status"
        data-panel={view}
        data-channel={channel ?? 'unknown'}
        aria-label={t('media.controls.sectionLabel')}
      >
        {(player.isVideo || !itemId) && (
          <header className="media-now-playing">
            <div>
              <small>{t('nav.title.nowPlaying')}</small>
              <strong>{player.title}</strong>
            </div>
            <button
              className="media-symbol-button"
              aria-label={t('media.controls.stopShort')}
              title={t('media.controls.stop')}
              onClick={() => void player.stop()}
            >
              <Icon name="stop" size={18} />
            </button>
          </header>
        )}
        {player.error && (
          <PlaybackProblem
            player={player}
            {...(item?.editions.length ? { onVersions: () => open('versions') } : {})}
            {...(onBack ? { onBack } : {})}
            backLabel={view === 'main' ? t('media.problem.back') : t('media.controls.backPlayback')}
          />
        )}
        {!player.error && player.loadingStatus && <FloatingNotice message={player.loadingStatus} busy />}
        {player.canOpenNativeVideo && (
          <button onClick={() => void player.openNativeVideo()}>{t('media.controls.openAndroidVideo')}</button>
        )}
        {view === 'chapters' ? (
          <PlayingChapters
            key={itemId}
            player={player}
            api={api}
            item={item}
            error={resolveLiveText(failed)}
            cause={cause}
            onRetry={() => setRetry((value) => value + 1)}
          />
        ) : view === 'queue' ? (
          <CurrentPlaylist player={player} modes={channel === 'music'} />
        ) : (
          !player.isVideo &&
          itemId && (
            <PlayingArtwork
              api={api}
              item={item}
              failed={!!failed}
              onRetry={() => setRetry((value) => value + 1)}
              player={player}
              lyrics={lyrics}
            />
          )
        )}
        {view !== 'queue' && view !== 'chapters' && (
          <div className="media-audio-bottom">
            {!player.isVideo && <AudioTimeline player={player} />}
            <div className="media-transport">
              {channel === 'audiobook' && (
                <button
                  className="media-symbol-button media-skip"
                  aria-label={t('media.controls.rewind15')}
                  title={t('media.controls.rewind15')}
                  disabled={player.playbackUnavailable}
                  onClick={() => player.skip(-15)}
                >
                  <Icon name="rewind" size={24} />
                  <small aria-hidden="true">15</small>
                </button>
              )}
              {channel === 'music' && <PlayModeCycle player={player} />}
              {channel !== 'audiobook' && (
                <button
                  className="media-symbol-button"
                  aria-label={t('media.controls.previous')}
                  title={t('media.controls.previous')}
                  disabled={!player.canPrevious}
                  onClick={() => void player.move(-1)}
                >
                  <Icon name="step-backward" size={24} />
                </button>
              )}
              <button
                disabled={player.playbackUnavailable}
                className="media-toggle-play"
                aria-label={
                  player.playbackUnavailable
                    ? t('media.problem.reselect')
                    : player.paused
                      ? t('media.controls.resume')
                      : t('media.controls.pause')
                }
                onClick={() => player.toggle()}
              >
                {player.paused ? <Icon name="play" size={32} filled /> : <Icon name="pause" size={32} filled />}
              </button>
              {channel !== 'audiobook' && (
                <button
                  className="media-symbol-button"
                  aria-label={t('media.controls.next')}
                  title={t('media.controls.next')}
                  disabled={!player.canNext}
                  onClick={() => void player.move(1)}
                >
                  <Icon name="step-forward" size={24} />
                </button>
              )}
              {channel === 'music' && (
                <button
                  className="media-symbol-button"
                  aria-label={t('media.controls.queueTitle')}
                  title={t('media.controls.queueTitle')}
                  onClick={() => setView('queue')}
                >
                  <Icon name="playlist" size={20} />
                </button>
              )}
              {channel === 'audiobook' && (
                <button
                  className="media-symbol-button media-skip"
                  aria-label={t('media.controls.forward30')}
                  title={t('media.controls.forward30')}
                  disabled={player.playbackUnavailable}
                  onClick={() => player.skip(30)}
                >
                  <Icon name="fast-forward" size={24} />
                  <small aria-hidden="true">30</small>
                </button>
              )}
            </div>
            <div className="media-playback-options">
              {channel === 'music' ? (
                <PlaybackFavorite
                  key={itemId}
                  api={api}
                  itemId={itemId}
                  {...(onFavoriteChange ? { onChanged: onFavoriteChange } : {})}
                />
              ) : (
                speed
              )}
              <button
                className="media-lyrics-toggle"
                aria-label={t('media.controls.sleepTimer')}
                aria-haspopup="dialog"
                onClick={() => open('sleep')}
              >
                <Icon name="timer" size={18} />
                <span>
                  {player.sleepAt
                    ? t('media.minutes', { count: player.sleepRemainingMinutes })
                    : player.sleepAfterPart && partLabel
                      ? t('media.sleep.afterPart', { part: partLabel })
                      : t('media.controls.timerShort')}
                </span>
              </button>
              {channel !== 'music' && (
                <button
                  className="media-lyrics-toggle"
                  aria-label={channel === 'audiobook' ? t('media.chapters.all') : t('media.controls.queueTitle')}
                  onClick={() => setView(channel === 'audiobook' ? 'chapters' : 'queue')}
                >
                  {channel === 'audiobook' ? <Icon name="book" size={18} /> : <Icon name="playlist" size={18} />}
                  <span>{channel === 'audiobook' ? t('media.controls.chaptersShort') : t('media.menu.queue')}</span>
                </button>
              )}
              {channel === 'audiobook' ? (
                <button
                  className="media-lyrics-toggle"
                  aria-label={t('media.detail.playVersions')}
                  onClick={() => open('versions')}
                >
                  <Icon name="versions" size={18} />
                  <span>{t('media.version')}</span>
                </button>
              ) : channel === 'music' ? (
                <button
                  className="media-lyrics-toggle"
                  aria-label={lyrics ? t('media.controls.cover') : t('media.lyrics.title')}
                  aria-pressed={lyrics}
                  onClick={() => setView(lyrics ? 'main' : 'lyrics')}
                >
                  <Icon name="lyrics" size={18} />
                  <span>{lyrics ? t('media.controls.cover') : t('media.lyrics.title')}</span>
                </button>
              ) : null}
              {!onBack && (
                <button
                  className="media-lyrics-toggle"
                  aria-label={t('media.controls.moreOptions')}
                  onClick={() => open('more')}
                >
                  <Icon name="more" size={20} />
                </button>
              )}
            </div>
          </div>
        )}
        {tool && (
          <AudioToolSheet
            key={tool}
            compact={tool === 'more'}
            title={
              tool === 'sleep'
                ? t('media.controls.sleepTimer')
                : tool === 'more'
                  ? t('media.controls.moreOptions')
                  : t('media.detail.playVersions')
            }
            onClose={() => {
              if (!busy) setTool(null);
            }}
          >
            {tool === 'sleep' ? (
              <SleepTimerOptions
                player={player}
                {...(partLabel ? { partLabel } : {})}
                onSelected={() => setTool(null)}
              />
            ) : tool === 'versions' ? (
              <div className="media-audio-versions">
                {item?.editions?.map((value) => (
                  <button
                    key={value.id}
                    disabled={
                      busy ||
                      (value.id === edition?.id && !player.error) ||
                      !value.parts.length ||
                      value.parts.some((part) => !part.available)
                    }
                    aria-current={value.id === edition?.id ? 'true' : undefined}
                    onClick={() => void changeVersion(value.id)}
                  >
                    <strong>{value.label}</strong>
                    <small>
                      {value.parts.some((part) => !part.available)
                        ? t('media.missingResource')
                        : value.id === edition?.id
                          ? t('media.controls.currentVersion')
                          : t('media.controls.chapterCount', { count: value.parts.length })}
                    </small>
                  </button>
                ))}
              </div>
            ) : (
              <>
                <section
                  className={`media-audio-section${channel === 'audiobook' ? ' media-audio-volume-only' : ''}`}
                  aria-label={channel === 'audiobook' ? t('media.player.volume') : t('media.controls.volumeAndSpeed')}
                >
                  <h3>{channel === 'audiobook' ? t('media.player.volume') : t('media.controls.volumeAndSpeed')}</h3>
                  <VolumeControl player={player} />
                  {channel !== 'audiobook' && <div className="media-audio-speed">{speed}</div>}
                </section>
                <section className="media-audio-section" aria-label={t('media.play')}>
                  <h3>{t('media.play')}</h3>
                  <div className="media-audio-shortcuts">
                    <button
                      aria-label={t('media.controls.previous')}
                      disabled={!player.canPrevious}
                      onClick={() => void player.move(-1)}
                    >
                      <Icon name="step-backward" size={18} />
                      {channel === 'music' ? t('media.controls.prevTrack') : t('media.controls.prevChapter')}
                    </button>
                    <button
                      aria-label={t('media.controls.next')}
                      disabled={!player.canNext}
                      onClick={() => void player.move(1)}
                    >
                      <Icon name="step-forward" size={18} />
                      {channel === 'music' ? t('media.controls.nextTrack') : t('media.controls.nextChapter')}
                    </button>
                  </div>
                  <div className="media-audio-shortcuts">
                    <button
                      aria-label={t('media.controls.rewind15')}
                      disabled={player.playbackUnavailable}
                      onClick={() => player.skip(-15)}
                    >
                      <Icon name="rewind" size={18} />
                      {t('media.player.seconds', { count: 15 })}
                    </button>
                    <button
                      aria-label={t('media.controls.forward30')}
                      disabled={player.playbackUnavailable}
                      onClick={() => player.skip(30)}
                    >
                      <Icon name="fast-forward" size={18} />
                      {t('media.player.seconds', { count: 30 })}
                    </button>
                  </div>
                </section>
                <section className="media-audio-section media-audio-queue" aria-label={t('media.menu.queue')}>
                  <h3>{t('media.menu.queue')}</h3>
                  {channel === 'audiobook' && (
                    <button
                      aria-label={t('media.controls.queueTitle')}
                      onClick={() => {
                        setTool(null);
                        setView('queue');
                      }}
                    >
                      {t('media.controls.currentPlayQueue')}
                    </button>
                  )}
                  <SavePlaylist api={api} player={player} />
                </section>
                <section className="media-audio-section" aria-label={t('media.controls.other')}>
                  <h3>{t('media.controls.other')}</h3>
                  {player.support && <p className="media-audio-support">{player.support}</p>}
                  <button className="media-end-playback" onClick={() => void player.stop()}>
                    <Icon name="stop" size={16} />
                    {t('media.controls.stop')}
                  </button>
                </section>
              </>
            )}
            {(notice || player.error) && (
              <p role="alert" className="media-error">
                {resolveLiveText(notice) || player.error}
              </p>
            )}
          </AudioToolSheet>
        )}
      </section>
    </>
  );
}
