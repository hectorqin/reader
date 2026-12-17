import { Icon } from '../../../ui/icon.tsx';
import { VideoEpisodeRail } from './video-episode-rail.tsx';
import { SleepTimerOptions } from './sleep-timer.tsx';
import { Sheet } from '../../../ui/sheet.tsx';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { subtitleSizes, type MediaPlayer, type SubtitleSize } from '../services/player.ts';
import type { Detail, MediaApi } from '../api/media-api.ts';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { PlaybackProblem } from './playback-problem.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

type Tool = 'episodes' | 'subtitles' | 'tracks' | 'volume' | 'more' | 'versions' | 'speed';
const titleKeys = {
  episodes: 'media.episodes.title',
  subtitles: 'media.video.subtitlesAndTracks',
  tracks: 'media.video.subtitlesAndTracks',
  volume: 'media.player.volume',
  more: 'media.controls.moreOptions',
  versions: 'media.video.subtitlesAndTracks',
  speed: 'media.controls.speed',
} as const;
/** 字幕, 音轨 and 版本 are tabs of one sheet (prototype 12); switching tabs keeps it open. */
const trackTabs = [
  { tool: 'subtitles', labelKey: 'media.subtitle.label' },
  { tool: 'tracks', labelKey: 'media.audioTrack.label' },
  { tool: 'versions', labelKey: 'media.version' },
] as const;
const isTrackTab = (tool: Tool) => trackTabs.some((tab) => tab.tool === tool);
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const sizeLabelKeys = {
  small: 'media.video.sizeSmall',
  normal: 'media.video.sizeNormal',
  large: 'media.video.sizeLarge',
} as const satisfies Record<SubtitleSize, string>;
const speedLabel = (rate: number) => `${Number.isInteger(rate) ? rate.toFixed(1) : String(rate)}×`;

/** 字幕 tab: the list (关闭, 内嵌, 外挂), 添加外挂字幕, 字幕延迟 and 字号. Web video only. */
function SubtitlePanel({ player }: { player: MediaPlayer }) {
  const { t } = useI18n();
  const controls = player.subtitleControls;
  useSyncExternalStore(
    (notify) => {
      controls?.addEventListener('change', notify);
      return () => controls?.removeEventListener('change', notify);
    },
    () => controls?.version ?? 0,
  );
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<LiveText>(''),
    [size, setSize] = useState<SubtitleSize>(player.subtitleSize ?? 'normal');
  if (!controls || !player.isWebVideo)
    return <p className="media-video-empty-track">{t('media.video.androidSubtitlesHint')}</p>;
  const options = controls.options,
    value = controls.value;
  const add = async (picked: File | undefined) => {
    if (!picked) return;
    setError('');
    try {
      await controls.addLocal(picked);
    } catch (cause) {
      setError(errorLiveText(cause, () => t('media.video.subtitleReadFailed')));
    } finally {
      if (file.current) file.current.value = '';
    }
  };
  const nudge = (delta: number) => controls.setDelay(controls.delay + delta);
  return (
    <div className="media-subtitle-panel">
      <div className="media-subtitle-list" role="radiogroup" aria-label={t('media.subtitle.label')}>
        {options.map((option) => (
          <button
            type="button"
            role="radio"
            key={option.value || 'off'}
            aria-checked={value === option.value}
            onClick={() => controls.pick(option.value)}
          >
            <span>
              <strong>{option.label}</strong>
              {option.note && <small>{option.note}</small>}
            </span>
            {value === option.value && <Icon name="check" size={18} />}
          </button>
        ))}
      </div>
      {controls.message && (
        <p className="media-subtitle-status" role="status">
          {controls.message}
        </p>
      )}
      <button type="button" className="media-subtitle-add" onClick={() => file.current?.click()}>
        <Icon name="upload" size={18} />
        {t('media.video.addExternalSubtitle')}
      </button>
      <input
        ref={file}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        hidden
        aria-label={t('media.video.chooseSubtitleFile')}
        onChange={(event) => void add(event.currentTarget.files?.[0])}
      />
      {error && (
        <p className="media-error" role="alert">
          {resolveLiveText(error)}
        </p>
      )}
      <div className="media-subtitle-row">
        <span>{t('media.video.subtitleDelay')}</span>
        <div className="media-subtitle-steps" role="group" aria-label={t('media.video.subtitleDelay')}>
          <button type="button" disabled={!controls.canDelay} onClick={() => nudge(-0.5)}>
            −0.5s
          </button>
          <button
            type="button"
            disabled={!controls.canDelay || controls.delay === 0}
            aria-label={t('media.video.resetSubtitleDelay')}
            title={t('media.video.resetSubtitleDelay')}
            onClick={() => controls.setDelay(0)}
          >
            {controls.delay > 0 ? '+' : ''}
            {controls.delay.toFixed(1)}s
          </button>
          <button type="button" disabled={!controls.canDelay} onClick={() => nudge(0.5)}>
            +0.5s
          </button>
        </div>
      </div>
      {!controls.canDelay && value !== '' && (
        <p className="media-subtitle-hint">{t('media.video.embeddedDelayUnsupported')}</p>
      )}
      <div className="media-subtitle-row">
        <span>{t('media.video.fontSize')}</span>
        <div className="media-subtitle-sizes" role="group" aria-label={t('media.video.subtitleFontSize')}>
          {subtitleSizes.map((option) => (
            <button
              type="button"
              key={option}
              aria-pressed={size === option}
              onClick={() => {
                player.setSubtitleSize(option);
                setSize(option);
              }}
            >
              {t(sizeLabelKeys[option])}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function SpeedOptions({ player, rate, onDone }: { player: MediaPlayer; rate: number; onDone?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="media-video-speeds" role="group" aria-label={t('media.video.playbackSpeed')}>
      {speeds.map((value) => (
        <button
          type="button"
          key={value}
          aria-pressed={rate === value}
          onClick={() => {
            player.speed(value);
            onDone?.();
          }}
        >
          {speedLabel(value)}
        </button>
      ))}
    </div>
  );
}

function TrackOptions({ player, kind }: { player: MediaPlayer; kind: 'subtitles' | 'tracks' }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (host.current ? player.mountVideoTracks(host.current, kind) : undefined), [player, kind]);
  return (
    <>
      <div className="media-video-track-host" ref={host} />
      <p className="media-video-empty-track">
        {kind === 'subtitles' ? t('media.video.noSubtitles') : t('media.video.noAudioTracks')}
      </p>
    </>
  );
}

function Volume({ player }: { player: MediaPlayer }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (host.current ? player.mountVolumeControl(host.current) : undefined), [player]);
  return <div ref={host} />;
}

function ToolSheet({
  tool,
  onClose,
  children,
  tabs,
}: {
  tool: Tool;
  onClose: () => void;
  children: ReactNode;
  tabs?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Sheet className="media-video-sheet" title={t(titleKeys[tool])} onClose={onClose}>
      {tabs}
      {children}
    </Sheet>
  );
}

/** Rendered in the permanent player's controls host, alongside the live video. */
export function VideoControls({ player, api, onBack }: { player: MediaPlayer; api: MediaApi; onBack?: () => void }) {
  const { t } = useI18n();
  const rate = useSyncExternalStore(
    (notify) => {
      player.addEventListener('change', notify);
      return () => player.removeEventListener('change', notify);
    },
    () => player.playbackRate ?? 1,
  );
  const [tool, setTool] = useState<Tool | null>(null),
    [detail, setDetail] = useState<Detail | null>(null),
    [plot, setPlot] = useState(''),
    [failed, setFailed] = useState(false),
    [cause, setCause] = useState<unknown>(),
    [retry, setRetry] = useState(0),
    [notice, setNotice] = useState<LiveText>(''),
    [busy, setBusy] = useState(false);
  const itemId = player.currentItemId;
  useEffect(() => {
    const abort = new AbortController();
    setDetail(null);
    setPlot('');
    setFailed(false);
    setCause(undefined);
    if (itemId)
      void api
        .detail(itemId, abort.signal)
        .then(async (value) => {
          let current = value;
          let text = String(
            current.overrides.plot ??
              current.overrides.description ??
              current.metadata.plot ??
              current.metadata.description ??
              '',
          ).trim();
          for (let depth = 0; !text && current.parentId && depth < 3; depth++) {
            current = await api.detail(current.parentId, abort.signal);
            text = String(
              current.overrides.plot ??
                current.overrides.description ??
                current.metadata.plot ??
                current.metadata.description ??
                '',
            ).trim();
          }
          if (!abort.signal.aborted) {
            setDetail(value);
            setPlot(text);
          }
        })
        .catch((error) => {
          if (!abort.signal.aborted) {
            setFailed(true);
            setCause(error);
          }
        });
    return () => abort.abort();
  }, [api, itemId, retry]);
  const item = detail?.id === itemId ? detail : null,
    edition = item?.editions.find((entry) => entry.parts.some((part) => part.id === player.currentPartId));
  const entries = player.currentPlaylist;
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const filtered = entries.filter((entry) =>
      entry.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    ),
    last = Math.max(0, Math.ceil(filtered.length / 50) - 1),
    currentPage = Math.min(page, last);
  function open(value: Tool) {
    setNotice('');
    setTool(value);
    setQuery('');
    setPage(0);
  }
  // ---- landscape / fullscreen (prototype 13) ----
  const [fullscreen, setFullscreen] = useState(false),
    [locked, setLocked] = useState(false),
    [fill, setFill] = useState(false);
  useEffect(() => {
    const sync = () => {
      const on = !!player.element && document.fullscreenElement === player.element;
      setFullscreen(on);
      if (!on) setLocked(false);
    };
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [player]);
  useEffect(() => {
    const element = player.element;
    if (!element) return;
    if (locked) element.dataset.locked = 'true';
    else delete element.dataset.locked;
    return () => {
      delete element.dataset.locked;
    };
  }, [player, locked]);
  useEffect(() => {
    const element = player.element;
    if (!element) return;
    if (fill) element.dataset.fit = 'cover';
    else delete element.dataset.fit;
    return () => {
      delete element.dataset.fit;
    };
  }, [player, fill]);
  const orientation = () =>
    (typeof screen !== 'undefined' ? screen.orientation : undefined) as
      (ScreenOrientation & { lock?: (value: string) => Promise<void> }) | undefined;
  async function toggleFullscreen() {
    try {
      const entering = document.fullscreenElement !== player.element;
      await player.fullscreenVideo();
      // Phones turn sideways for a film; desktop browsers refuse, which is fine.
      if (entering)
        await orientation()
          ?.lock?.('landscape')
          .catch(() => undefined);
      else orientation()?.unlock?.();
    } catch (error) {
      setNotice(errorLiveText(error, () => t('media.video.fullscreenFailed')));
    }
  }
  async function run(action: () => Promise<void>, close = false) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await action();
      if (close && !player.error) setTool(null);
    } catch (error) {
      setNotice(errorLiveText(error, () => t('media.action.failedRetry')));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="media-playback-status media-video-controls" aria-label={t('media.controls.sectionLabel')}>
      <div className="media-video-caption">
        <div>
          <strong>{item?.title || player.title}</strong>
          {edition && <small>{edition.label}</small>}
        </div>
      </div>
      <div className="media-video-toolbar media-video-tools">
        {entries.length > 1 && (
          <button onClick={() => open('episodes')}>
            <Icon name="episodes" size={20} />
            {t('media.episodes.title')}
          </button>
        )}
        <button onClick={() => open('subtitles')}>
          <Icon name="subtitles" size={20} />
          {t('media.subtitle.label')}
        </button>
        <button onClick={() => open('tracks')}>
          <Icon name="audio-track" size={20} />
          {t('media.audioTrack.label')}
        </button>
        <button onClick={() => open('versions')}>
          <Icon name="versions" size={20} />
          {t('media.version')}
        </button>
        {player.isWebVideo && (
          <button aria-label={t('media.video.fullscreenAria')} onClick={() => void toggleFullscreen()}>
            <Icon name="fullscreen" size={20} />
            {t('media.video.fullscreen')}
          </button>
        )}
        <button aria-label={t('media.controls.moreOptions')} onClick={() => open('more')}>
          <Icon name="more" size={20} />
          {t('media.video.more')}
        </button>
      </div>
      {fullscreen && (
        <div className="media-video-landscape" data-locked={locked ? 'true' : undefined}>
          {locked ? (
            <button
              type="button"
              className="media-video-unlock"
              aria-label={t('media.video.unlock')}
              onClick={() => setLocked(false)}
            >
              <Icon name="unlock" size={20} />
            </button>
          ) : (
            <>
              <div className="media-video-landscape-title">
                <button
                  type="button"
                  className="media-video-icon"
                  aria-label={t('media.video.exitFullscreen')}
                  onClick={() => void toggleFullscreen()}
                >
                  <Icon name="fullscreen-exit" size={20} />
                </button>
                <strong>{item?.title || player.title}</strong>
              </div>
              <div className="media-video-landscape-tools" role="toolbar" aria-label={t('media.video.landscapeTools')}>
                {entries.length > 1 && (
                  <button type="button" onClick={() => open('episodes')}>
                    <Icon name="episodes" size={18} />
                    {t('media.episodes.title')}
                  </button>
                )}
                <button type="button" onClick={() => open('speed')}>
                  <Icon name="speed" size={18} />
                  {t('media.controls.speed')} {speedLabel(rate)}
                </button>
                <button type="button" aria-pressed={fill} onClick={() => setFill((value) => !value)}>
                  {fill ? <Icon name="fit-whole" size={18} /> : <Icon name="fit-fill" size={18} />}
                  {fill ? t('media.video.fitWhole') : t('media.video.fitFill')}
                </button>
                <button type="button" onClick={() => open('subtitles')}>
                  <Icon name="subtitles" size={18} />
                  {t('media.subtitle.label')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTool(null);
                    setLocked(true);
                  }}
                >
                  <Icon name="lock" size={18} />
                  {t('media.video.lock')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {player.error && (
        <PlaybackProblem
          player={player}
          {...(item?.editions.length ? { onVersions: () => open('versions') } : {})}
          {...(onBack ? { onBack } : {})}
        />
      )}
      {notice && (
        <p className="media-error" role="alert">
          {resolveLiveText(notice)}
        </p>
      )}
      {plot && (
        <details className="media-video-description" open>
          <summary>{t('media.detail.plot')}</summary>
          <p>{plot}</p>
        </details>
      )}
      {item?.kind === 'episode' && item.parentId && (
        <VideoEpisodeRail key={item.parentId} api={api} item={item} player={player} />
      )}
      {!item && itemId && !failed && <MediaLoading layout="tracks" count={2} label={t('media.controls.loadingMeta')} />}
      {failed && (
        <MediaScreenError
          error={cause}
          message={t('media.video.metaFailed')}
          busy={false}
          onRetry={() => setRetry((value) => value + 1)}
          retryLabel={t('media.video.retryMeta')}
        />
      )}
      {tool && (
        <ToolSheet
          key={isTrackTab(tool) ? 'tracks' : tool}
          tool={tool}
          onClose={() => {
            if (!busy) setTool(null);
          }}
          tabs={
            isTrackTab(tool) ? (
              <div className="media-video-tabs" role="tablist" aria-label={t('media.video.subtitlesAndTracks')}>
                {trackTabs.map((tab) => (
                  <button
                    type="button"
                    role="tab"
                    key={tab.tool}
                    aria-selected={tool === tab.tool}
                    onClick={() => setTool(tab.tool)}
                  >
                    {t(tab.labelKey)}
                  </button>
                ))}
              </div>
            ) : undefined
          }
        >
          {tool === 'volume' ? (
            <Volume player={player} />
          ) : tool === 'subtitles' ? (
            <SubtitlePanel player={player} />
          ) : tool === 'tracks' ? (
            <TrackOptions player={player} kind={tool} />
          ) : tool === 'speed' ? (
            <SpeedOptions player={player} rate={rate} onDone={() => setTool(null)} />
          ) : tool === 'episodes' ? (
            <>
              <p>{t('media.video.sessionPlaylist', { count: entries.length })}</p>
              {entries.length > 10 && (
                <label className="media-video-search">
                  {t('media.season.findEpisodes')}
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
              <div className="media-video-episodes">
                {filtered.slice(currentPage * 50, currentPage * 50 + 50).map((entry) => (
                  <button
                    key={entry.index}
                    aria-current={entry.current ? 'true' : undefined}
                    disabled={busy || entry.current || !player.canSelectPlaylist}
                    onClick={() => void run(() => player.selectPlaylist(entry.index), true)}
                  >
                    <span>{entry.index + 1}</span>
                    <span>{entry.title}</span>
                    {entry.current && <Icon name="check" size={16} label={t('nav.title.nowPlaying')} />}
                  </button>
                ))}
              </div>
              {!filtered.length && <p>{t('media.season.noMatch')}</p>}
              {last > 0 && (
                <nav aria-label={t('media.season.pages')}>
                  <button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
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
            </>
          ) : tool === 'versions' ? (
            <div className="media-video-episodes">
              {item?.editions.map((value) => (
                <button
                  disabled={
                    busy ||
                    (value.id === edition?.id && !player.error) ||
                    !value.parts.length ||
                    value.parts.some((part) => !part.available)
                  }
                  aria-current={value.id === edition?.id ? 'true' : undefined}
                  onClick={() =>
                    void run(
                      () =>
                        player.play(
                          value.parts.map((part) => ({ part, title: item.title + ' · ' + part.title, video: true })),
                        ),
                      true,
                    )
                  }
                >
                  <span>{value.label}</span>
                  <small>
                    {value.parts.some((part) => !part.available)
                      ? t('media.missingResource')
                      : value.id === edition?.id
                        ? t('media.controls.currentVersion')
                        : t('media.video.partCount', { count: value.parts.length })}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <>
              {entries.length > 1 && item?.kind !== 'episode' && (
                <button onClick={() => open('episodes')}>
                  {t('media.video.sessionPlaylist', { count: entries.length })}
                </button>
              )}
              <p className="media-video-more-label">{t('media.video.speedValue', { rate: speedLabel(rate) })}</p>
              <SpeedOptions player={player} rate={rate} />
              <div className="media-video-seek">
                <button disabled={player.playbackUnavailable} onClick={() => player.skip(-15)}>
                  {t('media.controls.rewind15')}
                </button>
                <button disabled={player.playbackUnavailable} onClick={() => player.skip(30)}>
                  {t('media.controls.forward30')}
                </button>
              </div>
              <SleepTimerOptions player={player} />
              {player.canOpenNativeVideo && (
                <button onClick={() => void player.openNativeVideo()}>{t('media.controls.openAndroidVideo')}</button>
              )}
              {player.support && <p>{player.support}</p>}
              <button className="media-video-end" onClick={() => void player.stop()}>
                <Icon name="stop" size={16} />
                {t('media.controls.stop')}
              </button>
            </>
          )}
          {(player.error || notice) && (
            <p role="alert" className="media-error">
              {player.error || resolveLiveText(notice)}
            </p>
          )}
        </ToolSheet>
      )}
    </section>
  );
}
