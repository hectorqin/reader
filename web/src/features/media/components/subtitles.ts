import type { MediaApi } from '../api/media-api.ts';
import {
  decodeSubtitleBytes,
  subtitleFormatOf,
  subtitleTextToVtt,
  SubtitleFormatError,
} from '../services/subtitle-format.ts';
import { subscribeLocale, t } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

interface Subtitle {
  id: string;
  label: string;
  language: string;
  format: string;
  source?: 'embedded' | 'external';
}
interface LocalSubtitle {
  id: string;
  label: string;
  format: string;
  webvtt: string;
}

/** One row of the 字幕 list: what it is, and where it came from (外挂 · srt, 内嵌). */
export interface SubtitleOption {
  value: string;
  label: string;
  note: string;
}

/**
 * Embedded decoder tracks, fetched sidecars and files picked from this device share one
 * exclusive selector. The `<select>` is the imperative control (kept for the Android
 * shell and the tests); the 字幕与音轨 sheet draws the same state from `options` and
 * listens for `change`.
 */
export class SubtitleControls extends EventTarget {
  readonly element = document.createElement('label');
  private readonly select = document.createElement('select');
  private readonly status = document.createElement('span');
  private readonly caption = document.createTextNode('');
  private notice: '' | 'listFailed' | 'loading' | 'loadFailed' | 'custom' = '';
  private customNotice: LiveText = '';
  private destroyed = false;
  private readonly offLocale: () => void;
  private listing: AbortController | null = null;
  private loading: AbortController | null = null;
  private assetId = '';
  private items: Subtitle[] = [];
  private track: HTMLTrackElement | null = null;
  private url = '';
  private active = false;
  private listFailed = false;
  private embedded: TextTrack[] = [];
  private textTracks: TextTrackList | null = null;
  private externalSelection = '';
  private locals: LocalSubtitle[] = [];
  private delayMs = 0;
  /** Each cue's own timing, so a delay is always an offset from the file, never cumulative. */
  private readonly originals = new WeakMap<TextTrackCue, [number, number]>();
  private revision = 0;
  private notify() {
    this.revision += 1;
    this.dispatchEvent(new Event('change'));
  }
  private relabel() {
    this.caption.data = t('media.subtitle.caption');
    this.select.setAttribute('aria-label', t('media.subtitle.label'));
    this.renderStatus();
  }
  private renderStatus() {
    this.status.textContent =
      this.notice === 'listFailed'
        ? t('media.subtitle.listFailed')
        : this.notice === 'loading'
          ? t('common.state.loading')
          : this.notice === 'loadFailed'
            ? t('media.subtitle.loadFailed')
            : this.notice === 'custom'
              ? resolveLiveText(this.customNotice)
              : '';
  }
  private setNotice(notice: '' | 'listFailed' | 'loading' | 'loadFailed' | 'custom', custom: LiveText = '') {
    this.notice = notice;
    this.customNotice = custom;
    this.renderStatus();
  }
  private readonly refreshEmbedded = () => {
    if (!this.active) return;
    this.relabel();
    const selected = this.select.value;
    this.embedded = Array.from(this.video.textTracks).filter(
      (track) => track !== this.track?.track && (track.kind === 'subtitles' || track.kind === 'captions'),
    );
    // Browsers may automatically re-enable an in-band track when a sidecar is
    // appended. An explicit sidecar choice owns selection until changed here.
    if (this.externalSelection)
      for (const track of this.embedded) if (track.mode !== 'disabled') track.mode = 'disabled';
    const off = document.createElement('option');
    off.value = '';
    off.textContent = t('media.subtitle.off');
    this.select.replaceChildren(off);
    this.embedded.forEach((track, index) => {
      const option = document.createElement('option');
      option.value = `embedded:${index}`;
      option.textContent = t('media.subtitle.selectEmbedded', {
        label: track.label || track.language || t('media.subtitle.numbered', { number: index + 1 }),
      });
      this.select.append(option);
    });
    for (const item of this.items) {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = t(
        item.source === 'embedded' ? 'media.subtitle.selectExtracted' : 'media.subtitle.selectExternal',
        { label: item.label, format: item.format.toUpperCase() },
      );
      this.select.append(option);
    }
    for (const local of this.locals) {
      const option = document.createElement('option');
      option.value = local.id;
      option.textContent = t('media.subtitle.selectLocal', {
        label: local.label,
        format: local.format.toUpperCase(),
      });
      this.select.append(option);
    }
    const showingIndex = this.embedded.findIndex((track) => track.mode === 'showing');
    if (showingIndex >= 0) {
      this.loading?.abort();
      this.releaseTrack();
      this.setNotice('');
    }
    this.select.value =
      this.externalSelection ||
      (showingIndex >= 0
        ? `embedded:${showingIndex}`
        : [...this.items, ...this.locals].some((item) => item.id === selected)
          ? selected
          : '');
    this.select.hidden = this.items.length + this.embedded.length + this.locals.length === 0;
    this.element.hidden = this.select.hidden && !this.listFailed;
    this.notify();
  };

  constructor(
    private readonly api: MediaApi,
    private readonly video: HTMLVideoElement,
  ) {
    super();
    this.element.className = 'media-subtitle-controls';
    this.element.hidden = true;
    this.relabel();
    this.element.append(this.caption, this.select, this.status);
    this.status.setAttribute('role', 'status');
    this.select.addEventListener('change', () => {
      void this.choose(this.select.value);
    });
    this.offLocale = subscribeLocale(() => {
      if (this.destroyed) return;
      this.relabel();
      if (this.active) this.refreshEmbedded();
    });
  }
  /** Idempotently detaches global locale listeners and clears active subtitle resources. */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.offLocale();
    this.clear();
  }
  async load(assetId: string) {
    this.clear();
    this.assetId = assetId;
    this.active = true;
    this.textTracks = this.video.textTracks;
    for (const event of ['addtrack', 'removetrack', 'change'])
      this.textTracks.addEventListener?.(event, this.refreshEmbedded);
    this.video.addEventListener('loadedmetadata', this.refreshEmbedded);
    this.refreshEmbedded();
    const controller = new AbortController();
    this.listing = controller;
    try {
      const result = await this.api.request<{ items: Subtitle[] }>(
        `assets/${encodeURIComponent(assetId)}/subtitles`,
        'GET',
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!Array.isArray(result.items)) throw new Error('Invalid subtitle list');
      this.items = result.items;
      this.refreshEmbedded();
    } catch {
      if (!controller.signal.aborted) {
        this.listFailed = true;
        this.setNotice('listFailed');
        this.refreshEmbedded();
      }
    }
  }
  private releaseTrack() {
    if (this.track) {
      if (this.track.track) this.track.track.mode = 'disabled';
      this.track.remove();
      this.track = null;
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
  }
  private async choose(id: string) {
    this.externalSelection = [...this.items, ...this.locals].some((item) => item.id === id) ? id : '';
    this.loading?.abort();
    this.releaseTrack();
    this.setNotice('');
    const embedded = id.startsWith('embedded:') ? this.embedded[Number(id.slice(9))] : null;
    for (const track of this.embedded) track.mode = track === embedded ? 'showing' : 'disabled';
    this.notify();
    if (embedded) return;
    if (!id) return;
    const local = this.locals.find((candidate) => candidate.id === id);
    if (local) {
      this.attach(local.label, 'und', local.webvtt);
      return;
    }
    const item = this.items.find((candidate) => candidate.id === id);
    if (!item) return;
    const controller = new AbortController();
    this.loading = controller;
    this.setNotice('loading');
    this.notify();
    try {
      const result = await this.api.request<{ webvtt: string }>(
        `assets/${encodeURIComponent(this.assetId)}/subtitles/${encodeURIComponent(id)}`,
        'GET',
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      this.attach(item.label, item.language, result.webvtt);
    } catch (error) {
      if (!controller.signal.aborted) {
        this.externalSelection = '';
        this.setNotice(
          'custom',
          errorLiveText(error, () => t('media.subtitle.loadFailed')),
        );
        this.select.value = '';
        this.notify();
      }
    }
  }
  /** Shows WebVTT as a sidecar `<track>` on the video; the delay is applied once its cues load. */
  private attach(label: string, language: string, webvtt: string) {
    this.url = URL.createObjectURL(new Blob([webvtt], { type: 'text/vtt' }));
    const track = document.createElement('track');
    this.track = track;
    track.kind = 'subtitles';
    track.label = label;
    track.srclang = language;
    track.src = this.url;
    track.addEventListener('load', () => {
      if (this.track !== track) return;
      track.track.mode = 'showing';
      this.setNotice('');
      this.shiftCues();
      this.notify();
    });
    track.addEventListener('error', () => {
      if (this.track === track) {
        this.externalSelection = '';
        this.setNotice('loadFailed');
        this.select.value = '';
        this.releaseTrack();
        this.notify();
      }
    });
    this.video.append(track);
    if (track.track) track.track.mode = 'showing';
    this.notify();
  }
  private shiftCues() {
    const cues = this.track?.track?.cues;
    if (!cues) return;
    for (const cue of Array.from(cues)) {
      let original = this.originals.get(cue);
      if (!original) {
        original = [cue.startTime, cue.endTime];
        this.originals.set(cue, original);
      }
      const start = Math.max(0, original[0] + this.delayMs / 1000);
      cue.startTime = start;
      cue.endTime = Math.max(start, original[1] + this.delayMs / 1000);
    }
  }

  // ---- the 字幕与音轨 sheet ----

  /** Changes whenever the list, the selection or the status does (for useSyncExternalStore). */
  get version(): number {
    return this.revision;
  }
  get value(): string {
    return this.select.value;
  }
  get message(): string {
    return this.status.textContent ?? '';
  }
  get options(): SubtitleOption[] {
    return [
      { value: '', label: t('media.subtitle.off'), note: '' },
      ...this.embedded.map((track, index) => ({
        value: `embedded:${index}`,
        label: track.label || track.language || t('media.subtitle.numbered', { number: index + 1 }),
        note: t('media.subtitle.noteEmbedded'),
      })),
      ...this.items.map((item) => ({
        value: item.id,
        label: item.label,
        note:
          item.source === 'embedded'
            ? t('media.subtitle.noteEmbedded')
            : t('media.subtitle.noteExternal', { format: item.format.toLowerCase() }),
      })),
      ...this.locals.map((local) => ({
        value: local.id,
        label: local.label,
        note: t('media.subtitle.noteLocal', { format: local.format }),
      })),
    ];
  }
  /** Picks a row, exactly as choosing it in the `<select>` would. */
  pick(value: string) {
    this.select.value = value;
    void this.choose(value);
  }
  /** 添加外挂字幕: converts a device file to WebVTT here and selects it. Session-only. */
  async addLocal(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<void> {
    if (!this.active) throw new SubtitleFormatError(() => t('media.subtitle.playFirst'));
    const format = subtitleFormatOf(file.name);
    if (!format) throw new SubtitleFormatError(() => t('media.subtitle.pickFormat'));
    const webvtt = subtitleTextToVtt(decodeSubtitleBytes(new Uint8Array(await file.arrayBuffer())), format);
    if (!this.active) return;
    const local: LocalSubtitle = {
      id: `local:${this.locals.length + 1}`,
      label: file.name.replace(/\.[^.]+$/, '') || t('media.subtitle.localFallback'),
      format,
      webvtt,
    };
    this.locals.push(local);
    this.refreshEmbedded();
    this.pick(local.id);
  }
  /** Seconds the subtitles are moved by: positive shows them later. Sidecar and local files only. */
  get delay(): number {
    return this.delayMs / 1000;
  }
  get canDelay(): boolean {
    return this.track !== null;
  }
  setDelay(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    this.delayMs = Math.round(Math.max(-60, Math.min(60, seconds)) * 10) * 100;
    this.shiftCues();
    this.notify();
  }
  clear() {
    this.active = false;
    this.externalSelection = '';
    for (const event of ['addtrack', 'removetrack', 'change'])
      this.textTracks?.removeEventListener?.(event, this.refreshEmbedded);
    this.video.removeEventListener('loadedmetadata', this.refreshEmbedded);
    for (const track of this.embedded) track.mode = 'disabled';
    this.textTracks = null;
    this.embedded = [];
    this.listFailed = false;
    this.listing?.abort();
    this.loading?.abort();
    this.releaseTrack();
    this.items = [];
    this.locals = [];
    this.delayMs = 0;
    this.assetId = '';
    this.setNotice('');
    this.select.replaceChildren();
    this.select.hidden = false;
    this.element.hidden = true;
    this.notify();
  }
}
