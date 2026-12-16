import { render } from '../../../shared/ui/render-root.ts';
import { MiniNowPlaying } from '../components/mini-now-playing.tsx';
import { readPlaybackPreferences } from './playback-preferences.ts';
import { createElement } from 'react';
import { Icon } from '../../../ui/icon.tsx';
import { MediaApi } from '../api/media-api.ts';
import type { Part, Playback, Progress } from '../api/media-api.ts';
import { PlaybackLease } from './playback-lease.ts';
import { SubtitleControls } from '../components/subtitles.ts';
import { AudioTrackControls } from '../components/audio-tracks.ts';
import { NativeAudio } from './native-audio.ts';
import { playbackSupport, playbackFailure, type PlaybackStream } from './playback-support.ts';
import { newId } from '../../../core/id.ts';

import { playModes, type PlayMode } from './play-mode.ts';
import { subscribeLocale, t } from '../../../shared/i18n/index.ts';
import { LocalizedError } from '../../../formats/localized-error.ts';
import { errorLiveText, liveText, resolveLiveText, type LiveText } from './localized-text.ts';
export { playModes, type PlayMode };
/** Lives outside screen mounts. Navigation must not destroy background audio. */
export class MediaPlayer extends EventTarget {
  readonly element = document.createElement('div');
  readonly audio = document.createElement('audio');
  readonly video = document.createElement('video');
  readonly videoControlsHost = document.createElement('div');
  private readonly videoWorkspace = document.createElement('div');
  private customVideoControls = false;
  private webVideo: { destroy?: () => void } | null = null;
  private webVideoLoading: Promise<void> | null = null;
  private ensureWebVideo() {
    return (this.webVideoLoading ??= import('../components/web-video.ts')
      .then(({ enhanceVideo }) => {
        this.webVideo = enhanceVideo(this.video, () => this.toggle());
      })
      .catch(() => {
        this.webVideoLoading = null;
        this.video.controls = true;
      }));
  }
  private readonly mini = document.createElement('div');
  private readonly miniTitle = document.createElement('button');
  private readonly miniToggle = document.createElement('button');
  private readonly miniClose = document.createElement('button');
  private readonly miniTime = document.createElement('span');
  private readonly miniProgress = document.createElement('progress');
  private readonly audioControls = document.createElement('div');
  private readonly chapterSeek = document.createElement('input');
  private seekSession: Playback | null = null;
  private readonly volumeLabel = document.createElement('label');
  private session: Playback | null = null;
  private media: HTMLMediaElement = this.audio;
  private generation = 0;
  private sequence = 0;
  private finishedSession = '';
  private ready = false;
  private completed = false;
  private saving: Promise<void> = Promise.resolve();
  private readonly pendingProgress = new WeakMap<
    Playback,
    { sequence: number; revision: number; position: number; completed: boolean }
  >();
  private lastSave = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  sleepAt = 0;
  private sleepTicker: ReturnType<typeof setInterval> | null = null;
  get sleepRemainingMinutes() {
    return this.sleepAt ? Math.max(0, Math.ceil((this.sleepAt - Date.now()) / 60000)) : 0;
  }
  private lease: PlaybackLease | null = null;
  private playbackBlocked = false;
  get playbackUnavailable() {
    return this.playbackBlocked;
  }
  get playbackErrorCode() {
    return this.nativeActive ? undefined : this.media.error?.code;
  }
  private resumeIntent = 0;
  private readonly subtitles: SubtitleControls;
  private readonly audioTracks: AudioTrackControls;
  private readonly native = NativeAudio.available();
  private nativeActive = false;
  private nativeQueueId = '';
  private restoreNative = false;
  private readonly nativeControls = document.createElement('div');
  private queue: Array<{ part: Part; title: string; video: boolean; credit?: string }> = [];
  private queueIndex = 0;
  private switching = false;
  playbackRate = 1;
  /** How the queue advances: in order, at random without repeats, or the same entry again. */
  playMode: PlayMode = 'sequential';
  private shuffleTrail: number[] = [];
  private trailBack = false;
  /** Pause once the current entry (chapter, track or episode) ends. */
  sleepAfterPart = false;
  // The Android service owns its own queue and has no mode or end-of-entry command, so these stay web-only.
  get canChoosePlayMode() {
    return this.active && !this.nativeActive;
  }
  get canSleepAfterPart() {
    return this.active && !this.nativeActive;
  }
  setPlayMode(mode: PlayMode) {
    if (!this.canChoosePlayMode || !playModes.includes(mode)) return;
    this.playMode = mode;
    this.shuffleTrail = [this.queueIndex];
    this.changed();
  }
  setSleepAfterPart(on: boolean) {
    if (on && !this.canSleepAfterPart) return;
    if (on) this.sleep(0);
    this.sleepAfterPart = on;
    this.changed();
  }
  private pickShuffle(): number {
    const others = this.queue.map((_, index) => index).filter((index) => index !== this.queueIndex);
    const fresh = others.filter((index) => !this.shuffleTrail.includes(index));
    if (!fresh.length) this.shuffleTrail = [this.queueIndex];
    const pool = fresh.length ? fresh : others;
    return pool[Math.floor(Math.random() * pool.length)]!;
  }
  get isVideo() {
    return this.media === this.video;
  }
  get isWebVideo() {
    return this.isVideo && !this.nativeActive;
  }
  get canOpenNativeVideo() {
    return !!this.native && this.active && this.media === this.video;
  }
  async openNativeVideo() {
    if (!this.canOpenNativeVideo) return;
    if (this.nativeActive) {
      this.native!.command('showVideo');
      return;
    }
    try {
      await this.play(this.queue, this.queueIndex, true);
    } catch (error) {
      this.errorSource = errorLiveText(error, () => t('media.player.nativeVideoFailed'));
      this.changed();
    }
  }
  private titleSource: LiveText = '';
  get title(): string {
    return resolveLiveText(this.titleSource);
  }
  set title(value: string) {
    this.titleSource = value;
  }
  private errorSource: LiveText = '';
  get error(): string {
    return resolveLiveText(this.errorSource);
  }
  set error(value: string) {
    this.errorSource = value;
  }
  private supportSource: LiveText = '';
  get support(): string {
    return resolveLiveText(this.supportSource);
  }
  set support(value: string) {
    this.supportSource = value;
  }
  private loadingSource: LiveText = '';
  get loadingStatus(): string {
    return resolveLiveText(this.loadingSource);
  }
  set loadingStatus(value: string) {
    this.loadingSource = value;
  }
  private proxyFallback = false;
  private corsRetry = false;
  private allowAutomaticFallback = false;
  private sourceAttempt = 0;
  private startupTimer: ReturnType<typeof setTimeout> | undefined;
  private startupAt = 0;
  private clearStartupTimer() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
  }
  private watchStartup(generation: number) {
    this.clearStartupTimer();
    this.startupTimer = setTimeout(() => {
      if (generation !== this.generation || !this.active) return;
      if (this.retryWithProxy()) return;
      ++this.sourceAttempt;
      this.media.pause();
      this.loadingSource = '';
      this.errorSource = liveText(() => t('media.player.timeout'));
      this.changed();
    }, 20000);
  }
  retryPlayback() {
    if (!this.active || this.playbackBlocked || this.loadingStatus) return;
    void this.resume();
  }
  get canRetryViaProxy() {
    return this.active && !this.nativeActive && !this.playbackBlocked && !this.proxyFallback;
  }
  retryViaProxy() {
    this.allowAutomaticFallback = true;
    this.retryWithProxy(true);
  }
  private recoverWebPlayback(): boolean {
    if (
      this.session &&
      this.allowAutomaticFallback &&
      this.session.playbackMode === 'auto' &&
      !this.proxyFallback &&
      !this.corsRetry &&
      !this.nativeActive &&
      !this.playbackBlocked
    ) {
      this.corsRetry = true;
      this.clearStartupTimer();
      if (this.ready && Number.isFinite(this.media.currentTime)) this.session.position = this.media.currentTime;
      this.ready = false;
      this.errorSource = '';
      this.loadingSource = liveText(() => t('media.player.tryingCors'));
      this.media.crossOrigin = 'anonymous';
      (this.media as HTMLMediaElement & { referrerPolicy?: string }).referrerPolicy = 'no-referrer';
      this.media.src = this.api.streamUrl(this.session);
      const generation = this.generation;
      this.beginWebPlayback(generation);
      this.changed();

      return true;
    }
    return this.retryWithProxy();
  }
  private retryWithProxy(force = false): boolean {
    if (
      !this.session ||
      !this.allowAutomaticFallback ||
      (!force && this.session.playbackMode !== 'auto') ||
      this.proxyFallback ||
      this.nativeActive ||
      this.playbackBlocked
    )
      return false;
    this.proxyFallback = true;
    this.clearStartupTimer();
    if (this.ready && Number.isFinite(this.media.currentTime)) this.session.position = this.media.currentTime;
    this.ready = false;
    this.errorSource = '';
    this.loadingSource = liveText(() => t('media.player.viaServer'));
    this.media.removeAttribute('crossorigin');
    this.media.src = this.api.streamUrl(this.session) + '&proxy=1';
    this.beginWebPlayback(this.generation);
    this.changed();
    return true;
  }
  private beginWebPlayback(generation: number) {
    this.watchStartup(generation);
    const attempt = ++this.sourceAttempt;
    void this.media.play().catch((error) => {
      if (generation !== this.generation || attempt !== this.sourceAttempt) return;
      if (error?.name !== 'NotAllowedError' && error?.name !== 'AbortError' && this.recoverWebPlayback()) return;
      this.clearStartupTimer();
      this.loadingSource = '';
      const mediaCode = this.media.error?.code;
      this.errorSource = liveText(() => playbackFailure(error, mediaCode ? { code: mediaCode } : null));
      this.changed();
    });
  }
  active = false;
  private visible = true;
  setVisible(visible: boolean) {
    this.visible = visible;
    this.element.hidden = !visible || !this.active;
  }
  setControlsExpanded(expanded: boolean) {
    this.element.classList.toggle('media-player-expanded', expanded);
    this.miniTitle.setAttribute('aria-expanded', String(expanded));
    if (!expanded && document.fullscreenElement === this.element) void document.exitFullscreen().catch(() => {});
  }
  /** Reuse the live seek control, including its chapter/session guards. */
  mountAudioControls(host: HTMLElement): () => void {
    host.append(this.audioControls, this.miniTime, this.nativeControls, this.audioTracks.element);
    return () => {
      this.element.append(this.audioControls, this.nativeControls, this.audioTracks.element);
      this.mini.insertBefore(this.miniTime, this.miniProgress);
    };
  }
  mountVolumeControl(host: HTMLElement): () => void {
    host.append(this.volumeLabel);
    return () => {
      this.audioControls.append(this.volumeLabel);
    };
  }
  /** The video itself stays attached for its entire lifetime; only controls move. */
  mountVideoTimeline(host: HTMLElement): () => void {
    this.customVideoControls = true;
    this.video.controls = false;
    host.append(this.chapterSeek, this.miniTime);
    this.videoTimeline = true;
    this.relabel();
    return () => {
      this.customVideoControls = false;
      this.video.controls = !this.webVideo && !this.playbackBlocked;
      this.audioControls.prepend(this.chapterSeek);
      this.mini.insertBefore(this.miniTime, this.miniProgress);
      this.videoTimeline = false;
      this.relabel();
    };
  }
  /** The subtitle state the 字幕与音轨 sheet draws (web video only; native has its own menu). */
  get subtitleControls(): SubtitleControls {
    return this.subtitles;
  }
  /** 字号 in the subtitle sheet: drives `::cue` through a data attribute on the player. Per device. */
  subtitleSize: SubtitleSize = readSubtitleSize();
  setSubtitleSize(size: SubtitleSize) {
    if (!subtitleSizes.includes(size)) return;
    this.subtitleSize = size;
    this.element.dataset.subtitleSize = size;
    try {
      localStorage.setItem(subtitleSizeKey, size);
    } catch {
      /* the choice still applies for this session */
    }
    this.changed();
  }
  mountVideoTracks(host: HTMLElement, kind: 'subtitles' | 'tracks'): () => void {
    const control = kind === 'subtitles' ? this.subtitles.element : this.audioTracks.element;
    host.append(control);
    return () => {
      this.element.append(control);
    };
  }
  async fullscreenVideo(): Promise<void> {
    if (document.fullscreenElement === this.element) {
      await document.exitFullscreen();
      return;
    }
    if (this.element.requestFullscreen) {
      await this.element.requestFullscreen();
      return;
    }
    const video = this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    if (video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen();
      return;
    }
    throw new LocalizedError(() => t('media.player.noFullscreen'));
  }
  focusControlsEntry() {
    if (this.active && this.visible) this.miniTitle.focus({ preventScroll: true });
  }
  /** Whether the seek bar is mounted as the video timeline (it names itself differently there). */
  private videoTimeline = false;
  private readonly volumeCaption = document.createElement('span');
  private readonly volumeInput = document.createElement('input');
  private readonly nativeTrackCaption = document.createTextNode('');
  private readonly nativeTrackSelect = document.createElement('select');
  private nativeTracks: Array<{ id: string; groupId: string; label: string; supported: boolean; selected: boolean }> =
    [];
  private destroyed = false;
  private readonly offLocale: () => void;
  private readonly onNativeChange?: () => void;
  private renderNativeTracks() {
    this.nativeTrackSelect.replaceChildren();
    for (const track of this.nativeTracks) {
      const option = document.createElement('option');
      option.value = track.id;
      option.textContent = track.supported ? track.label : t('media.player.trackUnsupported', { label: track.label });
      option.disabled = !track.supported;
      option.selected = track.selected;
      this.nativeTrackSelect.append(option);
    }
  }
  /** The labels this long-lived DOM carries, reworded on every interface-language switch. */
  private relabel() {
    this.miniTitle.setAttribute('aria-label', t('media.player.openControls'));
    this.miniProgress.setAttribute('aria-label', t('media.player.chapterProgress'));
    this.miniClose.setAttribute('aria-label', t('media.player.close'));
    this.miniClose.title = t('media.player.close');
    this.chapterSeek.setAttribute(
      'aria-label',
      this.videoTimeline ? t('media.player.videoProgress') : t('media.player.chapterPosition'),
    );
    this.volumeInput.setAttribute('aria-label', t('media.player.volume'));
    this.volumeCaption.textContent = t('media.player.volume');
    this.nativeTrackCaption.data = t('media.audioTrack.caption');
    this.nativeTrackSelect.setAttribute('aria-label', t('media.player.nativeTrack'));
    if (this.nativeTracks.length) this.renderNativeTracks();
    this.audioTracks.relabel();
  }
  constructor(private readonly api: MediaApi) {
    super();
    this.element.className = 'media-player';
    this.element.hidden = true;
    this.mini.className = 'media-mini';
    this.miniTitle.className = 'media-mini-title';
    this.miniTitle.setAttribute('aria-expanded', 'false');
    this.miniTitle.addEventListener('click', () => this.dispatchEvent(new Event('open-controls')));
    this.miniToggle.setAttribute('aria-label', t('media.player.pauseAudio'));
    this.miniToggle.addEventListener('click', () => this.toggle());
    this.miniToggle.className = 'media-mini-toggle';
    this.miniTime.className = 'media-mini-time';
    this.miniProgress.className = 'media-mini-progress';
    this.miniClose.className = 'media-mini-close';
    this.miniClose.addEventListener('click', () => void this.stop());
    render(createElement(Icon, { name: 'close', size: 20 }), this.miniClose);
    this.mini.append(this.miniTitle, this.miniToggle, this.miniClose, this.miniTime, this.miniProgress);
    this.audioControls.className = 'media-audio-controls';
    this.chapterSeek.type = 'range';
    this.chapterSeek.min = '0';
    this.chapterSeek.step = '0.1';
    this.chapterSeek.addEventListener('input', () => {
      this.seekSession ??= this.session;
      this.chapterSeek.setAttribute('aria-valuetext', t('media.player.seconds', { count: this.chapterSeek.value }));
    });
    this.chapterSeek.addEventListener('change', () => {
      const origin = this.seekSession,
        value = Number(this.chapterSeek.value);
      this.seekSession = null;
      if (this.session && (!origin || origin === this.session)) this.seek(this.session.start + value);
      else this.updateMiniProgress();
    });
    const cancelSeek = () => {
      this.seekSession = null;
      this.updateMiniProgress();
    };
    this.chapterSeek.addEventListener('pointercancel', cancelSeek);
    this.chapterSeek.addEventListener('blur', cancelSeek);
    const volume = this.volumeInput;
    volume.type = 'range';
    volume.min = '0';
    volume.max = '1';
    volume.step = '0.05';
    volume.value = '1';
    volume.addEventListener('input', () => {
      this.media.volume = Number(volume.value);
      this.media.muted = false;
    });
    for (const media of [this.audio, this.video])
      media.addEventListener('volumechange', () => {
        if (media === this.media) volume.value = String(media.muted ? 0 : media.volume);
      });
    this.volumeLabel.className = 'media-volume';
    const volumeCaption = this.volumeCaption;
    volumeCaption.className = 'media-volume-label';
    this.volumeLabel.append(volumeCaption, volume);
    this.audioControls.append(this.chapterSeek, this.volumeLabel);
    this.subtitles = new SubtitleControls(api, this.video);
    this.element.dataset.subtitleSize = this.subtitleSize;
    this.audioTracks = new AudioTrackControls(api);
    this.nativeControls.className = 'media-native-controls';
    this.nativeControls.hidden = true;
    const nativeTrackLabel = document.createElement('label');
    nativeTrackLabel.hidden = true;
    const nativeTrackSelect = this.nativeTrackSelect;
    nativeTrackLabel.append(this.nativeTrackCaption, nativeTrackSelect);
    this.nativeControls.append(nativeTrackLabel);
    nativeTrackSelect.addEventListener('change', () => {
      const state = this.native?.state,
        track = state?.audioTracks?.find((value) => value.id === nativeTrackSelect.value);
      if (
        this.nativeActive &&
        state &&
        state.sessionId === this.session?.id &&
        track?.supported &&
        Number.isSafeInteger(state.tracksVersion)
      )
        this.native?.command('audioTrack', {
          sessionId: state.sessionId,
          id: track.id,
          groupId: track.groupId,
          tracksVersion: state.tracksVersion,
        });
    });
    const handleNativeChange = () => {
      if (this.destroyed) return;
      const state = this.native!.state;
      if (this.restoreNative && state.sessionId) {
        this.restoreNative = false;
        const identity = this.api.nativeCredentials();
        if (identity.userId !== state.userId || identity.baseUrl !== state.baseUrl) {
          this.native!.command('stop');
          return;
        }
        if (
          !state.partId ||
          !state.queueId ||
          typeof state.start !== 'number' ||
          !Number.isFinite(state.start) ||
          state.start < 0 ||
          (state.end !== null &&
            (typeof state.end !== 'number' || !Number.isFinite(state.end) || state.end < state.start))
        )
          return;
        this.nativeActive = true;
        this.active = true;
        this.nativeQueueId = state.queueId;
        this.nativeControls.hidden = false;
        this.media = state.video ? this.video : this.audio;
        this.audio.hidden = true;
        this.video.hidden = true;
        this.element.hidden = !this.visible;
        this.titleSource = state.title || liveText(() => t('nav.title.nowPlaying'));
        this.session = {
          id: state.sessionId,
          itemId: state.itemId || '',
          partId: state.partId,
          start: state.start!,
          end: state.end ?? null,
          position: state.position,
          expiresAt: 0,
          streamUrl: '',
          contentType: state.video ? 'video/native' : 'audio/native',
          revision: 0,
        };
      }
      if (!this.nativeActive || !this.session) return;
      if (state.queueId === this.nativeQueueId && state.sessionId && state.sessionId !== this.session.id) {
        this.session = {
          ...this.session,
          id: state.sessionId,
          itemId: state.itemId || '',
          partId: state.partId || '',
          start: state.start ?? 0,
          end: state.end ?? null,
        };
        this.queueIndex = state.queueIndex ?? this.queueIndex;
        if (state.title) this.titleSource = state.title;
      }
      if (state.sessionId !== this.session.id) return;
      const tracks = Array.isArray(state.audioTracks)
        ? state.audioTracks.filter(
            (track) =>
              track &&
              typeof track.id === 'string' &&
              typeof track.groupId === 'string' &&
              typeof track.label === 'string' &&
              typeof track.supported === 'boolean' &&
              typeof track.selected === 'boolean',
          )
        : [];
      nativeTrackLabel.hidden = tracks.length < 2;
      const signature = JSON.stringify(tracks);
      if (nativeTrackSelect.dataset.tracks !== signature) {
        nativeTrackSelect.dataset.tracks = signature;
        this.nativeTracks = tracks;
        this.renderNativeTracks();
      }
      if (typeof state.sleepAt === 'number' && Number.isFinite(state.sleepAt) && state.sleepAt >= 0)
        this.sleepAt = state.sleepAt;
      if (typeof state.speed === 'number' && Number.isFinite(state.speed) && state.speed >= 0.5 && state.speed <= 3)
        this.playbackRate = state.speed;
      this.ready = true;
      this.loadingSource = '';
      this.errorSource = state.error || '';
      // Native service owns end-of-part transitions even when this page is suspended.
      this.changed();
    };
    if (this.native) {
      this.onNativeChange = handleNativeChange;
      this.native.addEventListener('change', handleNativeChange);
    }
    this.audio.controls = false;
    this.video.controls = true;
    this.video.playsInline = true;
    for (const media of [this.audio, this.video]) {
      media.preload = 'metadata';
      media.addEventListener('loadedmetadata', () => {
        if (media === this.media) {
          this.loadingSource = liveText(() => t('media.player.buffering'));
          this.changed();
        }
      });
      media.addEventListener('waiting', () => {
        if (media === this.media) {
          this.loadingSource = liveText(() => t('media.player.buffering'));
          this.changed();
        }
      });
      media.addEventListener('playing', () => {
        if (media === this.media) {
          this.clearStartupTimer();
          this.loadingSource = '';
          this.errorSource = '';
          this.changed();
          console.info('[media-playback]', {
            stage: 'playing',
            elapsedMs: Math.round(performance.now() - this.startupAt),
            transport: this.proxyFallback ? 'proxy' : this.session?.playbackMode,
          });
        }
      });
      media.addEventListener('ratechange', () => {
        if (media === this.media && !this.nativeActive) {
          this.playbackRate = media.playbackRate;
          this.changed();
        }
      });
      media.addEventListener('loadedmetadata', () => {
        if (media === this.media && this.session) {
          media.currentTime = this.session.position;
          this.ready = true;
          this.updateMiniProgress();
        }
      });
      media.addEventListener('timeupdate', () => {
        if (media !== this.media || !this.session || !this.ready) return;
        this.updateMiniProgress();
        if (this.session.end !== null && media.currentTime >= this.session.end) {
          media.pause();
          void this.finished();
          return;
        }
        if (Date.now() - this.lastSave > 5000) {
          this.lastSave = Date.now();
          void this.flush();
        }
      });
      media.addEventListener('seeking', () => {
        if (media === this.media && this.session && this.ready) {
          this.completed = false;
          this.finishedSession = '';
          const bounded = Math.max(
            this.session.start,
            Math.min(media.currentTime, this.session.end ?? Number.MAX_SAFE_INTEGER),
          );
          if (media.currentTime !== bounded) media.currentTime = bounded;
        }
      });
      media.addEventListener('seeked', () => {
        if (media === this.media) void this.flush();
      });
      media.addEventListener('ended', () => {
        if (media === this.media) void this.finished();
      });
      media.addEventListener('pause', () => {
        if (media === this.media) {
          if (!this.completed) ++this.resumeIntent;
          void this.flush();
          this.changed();
        }
      });
      media.addEventListener('play', () => this.changed());
      media.addEventListener('error', () => {
        if (media === this.media) {
          if (this.recoverWebPlayback()) return;
          this.clearStartupTimer();
          this.loadingSource = '';
          const mediaCode = media.error?.code;
          this.errorSource = liveText(() => playbackFailure(undefined, mediaCode ? { code: mediaCode } : null));
          this.changed();
        }
      });
    }
    this.videoWorkspace.className = 'media-video-workspace';
    const stage = document.createElement('div');
    stage.className = 'media-video-stage';
    stage.append(this.video);
    this.videoWorkspace.append(stage, this.videoControlsHost);
    this.element.append(
      this.mini,
      this.audioControls,
      this.audio,
      this.videoWorkspace,
      this.nativeControls,
      this.subtitles.element,
      this.audioTracks.element,
    );
    this.relabel();
    // The player outlives every screen, so it follows the interface language itself.
    this.offLocale = subscribeLocale(() => {
      if (this.destroyed) return;
      this.relabel();
      if (this.active) this.changed();
    });
  }
  /** Idempotently unsubscribes global listeners and tears down timers/sub-controls. */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    ++this.generation;
    this.offLocale();
    if (this.onNativeChange) this.native?.removeEventListener('change', this.onNativeChange);
    this.clearStartupTimer();
    if (this.timer) clearTimeout(this.timer);
    if (this.sleepTicker) clearInterval(this.sleepTicker);
    this.timer = null;
    this.sleepTicker = null;
    this.lease?.stop();
    this.lease = null;
    this.subtitles.destroy();
    this.audioTracks.clear();
    this.webVideo?.destroy?.();
    this.webVideo = null;
    this.active = false;
    this.session = null;
    this.ready = false;
    this.loadingSource = '';
    this.errorSource = '';
    this.supportSource = '';
    this.nativeTracks = [];
    render(null, this.miniTitle);
    render(null, this.miniToggle);
    render(null, this.miniClose);
  }
  private changed() {
    if (this.destroyed) return;
    const audio = this.media === this.audio;
    this.element.classList.toggle('media-player-audio', audio);
    this.mini.hidden = false;
    this.element.classList.toggle('media-player-native-video', this.isVideo && this.nativeActive);
    render(
      createElement(MiniNowPlaying, { api: this.api, itemId: this.currentItemId, title: this.title }),
      this.miniTitle,
    );
    render(createElement(Icon, { name: this.paused ? 'play' : 'pause', size: 20 }), this.miniToggle);
    this.miniToggle.setAttribute(
      'aria-label',
      t(
        this.paused
          ? audio
            ? 'media.player.resumeAudio'
            : 'media.player.resumeVideo'
          : audio
            ? 'media.player.pauseAudio'
            : 'media.player.pauseVideo',
      ),
    );
    this.miniToggle.disabled = this.playbackBlocked;
    this.audio.controls = false;
    this.video.controls = !this.webVideo && !this.playbackBlocked && !this.customVideoControls;
    this.videoWorkspace.hidden = !this.isWebVideo;
    const volume = this.volumeLabel.querySelector('input');
    if (volume) volume.value = String(this.media.muted ? 0 : this.media.volume);
    this.audioControls.hidden = !audio && !this.nativeActive;
    this.volumeLabel.hidden = this.nativeActive;
    this.updateMiniProgress();
    this.dispatchEvent(new Event('change'));
  }
  private updateMiniProgress() {
    const session = this.session;
    if (!session) {
      this.seekSession = null;
      this.miniTime.textContent = '';
      this.miniProgress.hidden = true;
      return;
    }
    const raw = this.nativeActive
      ? this.native!.state.position
      : this.ready
        ? this.media.currentTime
        : session.position;
    const end =
      session.end ??
      (this.nativeActive
        ? this.native!.state.duration !== undefined
          ? session.start + this.native!.state.duration!
          : null
        : this.ready && Number.isFinite(this.media.duration)
          ? this.media.duration
          : null);
    const duration = end === null ? null : Math.max(0, end - session.start);
    const elapsed = Math.max(
      0,
      Math.min(Number.isFinite(raw) ? raw - session.start : 0, duration ?? Number.MAX_SAFE_INTEGER),
    );
    const clock = (seconds: number) => {
      const total = Math.floor(seconds);
      return (
        (total >= 3600 ? Math.floor(total / 3600) + ':' : '') +
        String(Math.floor(total / 60) % 60).padStart(2, '0') +
        ':' +
        String(total % 60).padStart(2, '0')
      );
    };
    const elapsedLabel = document.createElement('span'),
      separator = document.createElement('span'),
      durationLabel = document.createElement('span');
    elapsedLabel.textContent = clock(elapsed);
    separator.textContent = ' / ';
    separator.className = 'media-time-separator';
    durationLabel.textContent = duration === null ? t('media.player.unknownDuration') : clock(duration);
    this.miniTime.replaceChildren(elapsedLabel, separator, durationLabel);
    this.chapterSeek.style.setProperty('--media-progress', String(duration ? (elapsed / duration) * 100 : 0) + '%');
    this.miniProgress.hidden = duration === null || duration === 0;
    this.miniProgress.max = duration || 1;
    this.miniProgress.value = elapsed;
    this.miniProgress.setAttribute('aria-valuetext', this.miniTime.textContent);
    this.chapterSeek.max = String(duration || 1);
    if (this.seekSession !== session) this.chapterSeek.value = String(elapsed);
    this.chapterSeek.disabled = this.playbackBlocked || !this.ready || duration === null || duration === 0;
    if (this.seekSession !== session) this.chapterSeek.setAttribute('aria-valuetext', this.miniTime.textContent);
  }
  reconnectNative() {
    if (!this.native) return;
    this.restoreNative = !this.active;
    this.native.command('reconnect', this.api.nativeCredentials());
  }
  get currentItemId() {
    return this.session?.itemId || '';
  }
  get currentPartId() {
    return this.session?.partId || '';
  }
  get position() {
    return this.nativeActive
      ? this.native!.state.position
      : this.ready
        ? this.media.currentTime
        : (this.session?.position ?? 0);
  }
  get playlistPartIds(): string[] {
    if (!this.nativeActive) return this.queue.map((entry) => entry.part.id);
    const entries = this.native?.state.currentQueue ?? [];
    return entries.every((entry) => typeof entry.partId === 'string' && entry.partId.length > 0)
      ? entries.map((entry) => entry.partId!)
      : [];
  }
  get currentPlaylist() {
    const entries = this.nativeActive ? (this.native?.state.currentQueue ?? []) : this.queue;
    return entries.map((entry, index) => ({
      index,
      title: entry.title,
      credit: 'credit' in entry ? String(entry.credit || '') : '',
      duration: 'part' in entry && entry.part.end !== null ? Math.max(0, entry.part.end - entry.part.start) : null,
      current: index === (this.nativeActive ? this.native?.state.queueIndex : this.queueIndex),
    }));
  }
  get canSelectPlaylist() {
    return (
      this.active &&
      !this.switching &&
      !this.playbackBlocked &&
      (!this.nativeActive || !this.native?.state.queueSwitching)
    );
  }
  get canEditPlaylist() {
    return this.canSelectPlaylist && (!this.nativeActive || Number.isSafeInteger(this.native?.state.queueRevision));
  }
  editPlaylist(index: number, direction: -1 | 0 | 1) {
    const entries = this.currentPlaylist;
    if (
      !this.canEditPlaylist ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= entries.length ||
      ![-1, 0, 1].includes(direction)
    )
      return;
    if (direction === 0 ? entries[index]!.current : index + direction < 0 || index + direction >= entries.length)
      return;
    if (this.nativeActive) {
      this.native!.command('editQueue', {
        sessionId: this.session?.id,
        revision: this.native!.state.queueRevision,
        index,
        direction,
      });
      return;
    }
    const next = this.queue.slice();
    if (direction === 0) {
      next.splice(index, 1);
      if (index < this.queueIndex) this.queueIndex--;
    } else {
      const target = index + direction;
      [next[index], next[target]] = [next[target]!, next[index]!];
      if (this.queueIndex === index) this.queueIndex = target;
      else if (this.queueIndex === target) this.queueIndex = index;
    }
    this.queue = next;
    this.shuffleTrail = [this.queueIndex];
    this.changed();
  }
  get paused() {
    return this.nativeActive ? this.native!.state.paused : this.media.paused;
  }
  get hasQueueNavigation() {
    return (
      this.active &&
      (this.nativeActive
        ? this.native!.state.canPrevious === true ||
          this.native!.state.canNext === true ||
          this.native!.state.queueSwitching === true
        : this.queue.length > 1)
    );
  }
  get canPrevious() {
    return (
      this.active &&
      !this.switching &&
      !this.playbackBlocked &&
      (this.nativeActive
        ? this.native!.state.canPrevious === true
        : this.playMode === 'shuffle'
          ? this.shuffleTrail.length > 1
          : this.queueIndex > 0)
    );
  }
  get canNext() {
    return (
      this.active &&
      !this.switching &&
      !this.playbackBlocked &&
      (this.nativeActive
        ? this.native!.state.canNext === true
        : this.playMode === 'shuffle'
          ? this.queue.length > 1
          : this.queueIndex + 1 < this.queue.length)
    );
  }
  async move(direction: -1 | 1): Promise<void> {
    if (direction === -1 ? !this.canPrevious : direction === 1 ? !this.canNext : true) return;
    if (this.nativeActive) {
      this.native!.command(direction < 0 ? 'previous' : 'next');
      return;
    }
    if (this.playMode === 'shuffle') {
      if (direction === 1) {
        await this.selectPlaylist(this.pickShuffle());
        return;
      }
      const trail = this.shuffleTrail.slice(0, -1),
        target = trail.at(-1);
      if (target === undefined) return;
      this.trailBack = true;
      try {
        await this.selectPlaylist(target);
      } finally {
        this.trailBack = false;
      }
      if (this.queueIndex === target) this.shuffleTrail = trail;
      return;
    }
    await this.selectPlaylist(this.queueIndex + direction);
  }
  async selectPlaylist(target: number): Promise<void> {
    if (
      !this.canSelectPlaylist ||
      !Number.isInteger(target) ||
      target < 0 ||
      target >= this.currentPlaylist.length ||
      this.currentPlaylist[target]?.current
    )
      return;
    if (this.nativeActive) {
      this.native?.command('selectQueue', {
        sessionId: this.session?.id,
        index: target,
        revision: this.native?.state.queueRevision,
      });
      return;
    }
    const index = this.queueIndex,
      epoch = this.generation,
      session = this.session;
    this.switching = true;
    this.changed();
    try {
      this.pause();
      await this.flush();
      // The browser queues its pause event asynchronously; it may append another
      // save while the explicit flush is in flight. Wait for that writer as well.
      while (epoch === this.generation) {
        const saving = this.saving;
        await saving;
        if (saving === this.saving) break;
      }
      if (epoch !== this.generation) return;
      if (session && this.pendingProgress.has(session)) {
        this.errorSource = liveText(() => t('media.player.switchUnsaved'));
        return;
      }
      // Keep the current playback view mounted while only the session URL and
      // selected queue entry change. Re-opening controls here makes route based
      // screens look like they refreshed when switching episodes.
      await this.play(this.queue, target, false, { openControls: false });
    } catch (error) {
      if (this.session === session) {
        this.queueIndex = index;
        this.errorSource = errorLiveText(error, () => t('media.player.switchFailed'));
      }
    } finally {
      this.switching = false;
      this.changed();
    }
  }
  async play(
    parts: Array<{ part: Part; title: string; video: boolean; credit?: string }>,
    index = 0,
    nativeVideo = false,
    options: { autoplay?: boolean; signal?: AbortSignal; openControls?: boolean } = {},
  ): Promise<void> {
    if (options.signal?.aborted) return;
    this.restoreNative = false;
    const selected = parts[index];
    if (!selected) return;
    const generation = ++this.generation;
    this.pause();
    await this.flush();
    if (generation !== this.generation || options.signal?.aborted) return;
    const session = await (options.signal
      ? this.api.playback(selected.part.id, options.signal)
      : this.api.playback(selected.part.id));
    if (generation !== this.generation || options.signal?.aborted) return;
    if (selected.video && !nativeVideo) {
      await this.ensureWebVideo();
      if (generation !== this.generation || options.signal?.aborted) return;
    }
    if (parts !== this.queue || !this.shuffleTrail.length) this.shuffleTrail = [index];
    else if (!this.trailBack && this.shuffleTrail.at(-1) !== index)
      this.shuffleTrail = [...this.shuffleTrail, index].slice(-200);
    this.queue = parts;
    this.queueIndex = index;
    this.lease?.stop();
    this.lease = null;
    if (!this.active) this.playbackRate = readPlaybackPreferences(this.api.preferenceScope()).defaultRate;
    this.session = session;
    this.sequence = 0;
    this.finishedSession = '';
    this.ready = false;
    this.completed = false;
    this.titleSource = selected.title;
    this.errorSource = '';
    this.active = true;
    this.playbackBlocked = false;
    this.proxyFallback = false;
    this.corsRetry = false;
    this.startupAt = performance.now();
    this.loadingSource = options.autoplay === false ? '' : liveText(() => t('media.player.connecting'));
    this.allowAutomaticFallback = options.autoplay !== false;
    if (!this.native || (selected.video && !nativeVideo))
      this.lease = new PlaybackLease(this.api, session, (_message, terminal) => {
        if (this.session !== session) return;
        this.errorSource = liveText(() => t(terminal ? 'media.lease.lost' : 'media.lease.retrying'));
        if (terminal) {
          this.playbackBlocked = true;
          this.pause();
        }
        this.changed();
      });
    this.media = selected.video ? this.video : this.audio;
    // Anonymous CORS mode makes the browser attach Origin to the media
    // request and to redirected HLS segment requests such as media-0.ts.
    this.media.crossOrigin = 'anonymous';
    (this.media as HTMLMediaElement & { referrerPolicy?: string }).referrerPolicy = 'no-referrer';
    const rate = this.playbackRate;
    this.media.defaultPlaybackRate = rate;
    this.media.playbackRate = rate;
    if (this.nativeActive) this.native?.command('stop');
    this.nativeActive = !!this.native && (!selected.video || nativeVideo);
    this.supportSource = this.nativeActive
      ? liveText(() => t('media.player.nativeSupport'))
      : liveText(() => playbackSupport(this.media, session.contentType));
    if (!this.nativeActive)
      void this.api
        .request<{ probe: { info: { streams: PlaybackStream[] } | null } }>(
          'assets/' + encodeURIComponent(selected.part.assetId),
        )
        .then((resource) => {
          if (generation !== this.generation || this.session !== session) return;
          const streams = resource.probe.info?.streams ?? [];
          this.supportSource = liveText(() => playbackSupport(this.media, session.contentType, streams));
          this.changed();
        })
        .catch(() => {
          /* Technical details are advisory; playback remains available if this request fails. */
        });
    this.nativeControls.hidden = !this.nativeActive;
    this.subtitles.clear();
    this.audioTracks.clear();
    if (selected.video && !this.nativeActive) void this.subtitles.load(selected.part.assetId);
    this.audio.hidden = selected.video || this.nativeActive;
    this.video.hidden = !selected.video || this.nativeActive;
    this.element.hidden = !this.visible;
    if (this.nativeActive) {
      this.nativeQueueId = newId();
      this.native!.command('play', {
        sessionId: session.id,
        url: this.api.streamUrl(session),
        title: this.title,
        position: session.position,
        plan: {
          ...this.api.nativePlan(session),
          video: selected.video,
          queueId: this.nativeQueueId,
          queueIndex: index,
          queue: parts.map((entry) => ({ partId: entry.part.id, title: entry.title.slice(0, 200) })),
        },
      });
      this.changed();
      return;
    }
    this.media.crossOrigin = 'anonymous';
    this.media.src = this.api.streamUrl(session);
    void this.audioTracks.load(this.media, selected.part.assetId);
    this.changed();
    if (selected.video && options.openControls !== false) this.dispatchEvent(new Event('open-controls'));
    if (options.autoplay === false) this.media.load();
    else {
      this.beginWebPlayback(generation);
    }
  }
  private async finished() {
    const session = this.session,
      generation = this.generation,
      intent = this.resumeIntent;
    if (!session || this.finishedSession === session.id) return;
    this.finishedSession = session.id;
    this.completed = true;
    await this.flush(true);
    // The chapter-boundary pause may enqueue another save after this one.
    while (generation === this.generation) {
      const saving = this.saving;
      await saving;
      if (saving === this.saving) break;
    }
    if (generation !== this.generation) return;
    if (this.pendingProgress.has(session) || this.playbackBlocked || !this.ready) {
      this.finishedSession = '';
      this.errorSource = liveText(() => t('media.player.chapterUnsaved'));
      this.changed();
      return;
    }
    if (intent !== this.resumeIntent) {
      this.finishedSession = '';
      return;
    }
    if (this.sleepAfterPart) {
      this.sleepAfterPart = false;
      this.changed();
      return;
    }
    if (this.playMode === 'repeat-one') {
      await this.play(this.queue, this.queueIndex);
      return;
    }
    if (this.playMode === 'shuffle' && this.queue.length > 1) {
      await this.play(this.queue, this.pickShuffle());
      return;
    }
    if (readPlaybackPreferences(this.api.preferenceScope()).continuous && this.queueIndex + 1 < this.queue.length)
      await this.play(this.queue, this.queueIndex + 1);
  }
  async flush(completed = false): Promise<void> {
    if (this.nativeActive) return; // The service owns both the revision and background persistence.
    const currentTime = this.nativeActive ? this.native!.state.position : this.media.currentTime;
    const session = this.session;
    if (!session || !this.ready || this.playbackBlocked || !Number.isFinite(currentTime)) return;
    const lease = this.lease;
    const position = Math.max(session.start, Math.min(currentTime, session.end ?? Number.MAX_SAFE_INTEGER));
    const sequence = this.sequence++;
    const finished = completed || this.completed;
    this.saving = this.saving.then(async () => {
      try {
        if (session.expiresAt - Date.now() <= 2 * 60_000) await lease?.ensure();
        const pending = this.pendingProgress.get(session);
        if (pending) {
          const saved = await this.saveProgress(session.id, pending);
          session.revision = saved.revision;
          this.pendingProgress.delete(session);
        }
        const payload = { sequence, revision: session.revision, position, completed: finished };
        this.pendingProgress.set(session, payload);
        const response = await this.saveProgress(session.id, payload);
        session.revision = response.revision;
        this.pendingProgress.delete(session);
      } catch (error) {
        if (this.session === session) {
          this.errorSource = errorLiveText(error, () => t('media.player.progressFailed'));
          this.changed();
        }
      }
    });
    return this.saving;
  }
  pause() {
    ++this.resumeIntent;
    this.allowAutomaticFallback = false;
    this.clearStartupTimer();
    this.loadingStatus = '';
    if (this.nativeActive) this.native?.command('pause');
    else this.media.pause();
  }
  private async saveProgress(
    id: string,
    payload: { sequence: number; revision: number; position: number; completed: boolean },
  ): Promise<Progress> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new LocalizedError(() => t('media.player.progressTimeout')));
        controller.abort();
      }, 15000);
    });
    try {
      return await Promise.race([
        this.api.request<Progress>(`playback/${id}/progress`, 'PUT', payload, controller.signal),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  private async resume() {
    const generation = this.generation,
      session = this.session,
      intent = ++this.resumeIntent;
    if (!session || this.playbackBlocked) return;
    try {
      if (!this.nativeActive && this.completed && this.finishedSession === '') {
        await this.finished();
        return;
      }
      await this.lease?.ensure();
      if (generation !== this.generation || intent !== this.resumeIntent || this.playbackBlocked) return;
      if (this.nativeActive) {
        this.native!.command('resume');
        return;
      }
      this.allowAutomaticFallback = true;
      if (this.media.error && this.recoverWebPlayback()) return;
      if (this.media.error) {
        if (this.ready && Number.isFinite(this.media.currentTime)) session.position = this.media.currentTime;
        this.ready = false;
        this.media.load();
      }
      this.errorSource = '';
      this.loadingSource = liveText(() => t('media.player.connecting'));
      this.watchStartup(generation);
      this.changed();
      const attempt = ++this.sourceAttempt;
      try {
        await this.media.play();
      } catch (error) {
        if (generation === this.generation && attempt === this.sourceAttempt) {
          const name = (error as { name?: string })?.name;
          if (name !== 'NotAllowedError' && name !== 'AbortError' && this.recoverWebPlayback()) return;
          this.clearStartupTimer();
          this.loadingSource = '';
          const mediaCode = this.media.error?.code;
          this.errorSource = liveText(() => playbackFailure(error, mediaCode ? { code: mediaCode } : null));
          this.changed();
        }
        return;
      }
      if (generation === this.generation) {
        this.errorSource = '';
        this.changed();
      }
    } catch {
      if (generation === this.generation) {
        if (!this.errorSource) this.errorSource = liveText(() => t('media.player.recoverFailed'));
        this.changed();
      }
    }
  }
  seek(position: number) {
    const session = this.session;
    if (
      !session ||
      !this.active ||
      this.playbackBlocked ||
      !Number.isFinite(position) ||
      (!this.nativeActive && !this.ready)
    )
      return;
    const duration = this.nativeActive
      ? this.native!.state.duration !== undefined
        ? session.start + this.native!.state.duration!
        : undefined
      : Number.isFinite(this.media.duration)
        ? this.media.duration
        : undefined;
    const end = session.end ?? duration ?? Number.MAX_SAFE_INTEGER;
    const bounded = Math.max(session.start, Math.min(position, end));
    if (this.nativeActive) this.native?.command('seek', { position: bounded });
    else {
      this.media.currentTime = bounded;
      this.completed = false;
      this.finishedSession = '';
      void this.flush();
    }
    this.changed();
  }
  skip(seconds: number) {
    if (Number.isFinite(seconds))
      this.seek((this.nativeActive ? this.native!.state.position : this.media.currentTime) + seconds);
  }
  toggle() {
    if (this.paused) void this.resume();
    else this.pause();
  }
  speed(value: number) {
    if (Number.isFinite(value) && value >= 0.5 && value <= 3) {
      this.playbackRate = value;
      if (this.nativeActive) this.native?.command('speed', { value });
      else {
        this.media.defaultPlaybackRate = value;
        this.media.playbackRate = value;
      }
      this.changed();
    }
  }
  sleep(minutes: number) {
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) return;
    this.sleepAfterPart = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.sleepTicker) clearInterval(this.sleepTicker);
    this.timer = null;
    this.sleepTicker = null;
    this.sleepAt = minutes > 0 ? Date.now() + minutes * 60000 : 0;
    if (this.nativeActive) this.native?.command('sleep', { minutes });
    else if (minutes > 0) {
      this.timer = setTimeout(() => {
        this.sleepAt = 0;
        this.timer = null;
        if (this.sleepTicker) clearInterval(this.sleepTicker);
        this.sleepTicker = null;
        this.pause();
        this.changed();
      }, minutes * 60000);
      this.sleepTicker = setInterval(() => this.changed(), 30000);
    }
    this.changed();
  }
  async stop() {
    this.restoreNative = false;
    ++this.generation;
    this.clearStartupTimer();
    this.loadingStatus = '';
    this.error = '';
    this.pause();
    const pending = this.flush();
    this.native?.command('stop');
    this.nativeActive = false;
    this.nativeControls.hidden = true;
    this.subtitles.clear();
    this.audioTracks.clear();
    this.lease?.stop();
    this.lease = null;
    this.session = null;
    this.ready = false;
    this.audio.removeAttribute('src');
    this.video.removeAttribute('src');
    this.audio.load();
    this.video.load();
    this.active = false;
    this.element.hidden = true;
    this.sleep(0);
    this.queue = [];
    this.shuffleTrail = [];
    this.changed();
    await pending;
  }
}

export const subtitleSizes = ['small', 'normal', 'large'] as const;
export type SubtitleSize = (typeof subtitleSizes)[number];
const subtitleSizeKey = 'reader.media.subtitle-size.v1';
function readSubtitleSize(): SubtitleSize {
  try {
    const stored = localStorage.getItem(subtitleSizeKey);
    return subtitleSizes.includes(stored as SubtitleSize) ? (stored as SubtitleSize) : 'normal';
  } catch {
    return 'normal';
  }
}
