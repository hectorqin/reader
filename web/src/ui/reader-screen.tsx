import {
  readThemePreference,
  resolveAppTheme,
  resolveReaderSurface,
  resolveReadingTheme,
  saveThemePreference,
  subscribeTheme,
  systemPrefersDark,
} from '../shared/theme/theme.ts';
import { applyCorrections, emptyOverrides, type ReadingOverrides } from './reading-overrides.ts';
import { loadTxt } from '../formats/txt.ts';
import { ApiError } from '../api/errors.ts';
import { formatApiError, getLocale, subscribeLocale, t, type MessageKey } from '../shared/i18n/index.ts';
import { LocalizedError } from '../formats/localized-error.ts';
import { dismissNotice, notify } from './notifications.ts';
import { cachedChapterLacksStyles, renditionRef } from './rendition.ts';
import type { ReaderApi } from '../api/client.ts';
import type { Book, BookContent, Manifest, Note } from '../api/types.ts';
import { loadBook, isImagePath, extensionOf } from '../formats/index.ts';
import type { OfflineStore } from '../store/offline.ts';
import type { SyncEngine, SyncStatus } from '../core/sync.ts';
import type { Platform } from '../core/platform.ts';
import { ReaderView, type Position, type ViewSettings } from './reader-view.ts';
import { readBilingualPreferences, translationBatches, type BilingualPreferences } from './bilingual.ts';
import { makeAssetSigner } from '../net/asset-url.ts';
import { attachGestures } from './gestures.ts';
import { DEFAULT_APP_SETTINGS, READOUT_FIELDS, type AppSettings } from '../store/settings.ts';
import { createStagedDoc, isStagedKind, windowIndexOf } from '../formats/windowed.ts';
import { pdfPageOf, pdfSectionId } from '../formats/pdf.ts';
import { PdfRegionPainter } from '../formats/pdf-regions.ts';
import type { BookDoc } from '../formats/types.ts';
import type { ContentItem, TocEntry } from '../api/types.ts';

/** The directory of a chapter book, straight from its items: volumes and notes included. */
const tocOf = (items: ContentItem[]): ChromeTocEntry[] =>
  items
    .filter((item) => !item.continues)
    .map((item) => ({
      id: item.href,
      label: item.title,
      depth: 0,
      spine: item.seq,
      ...(item.volume ? { volume: item.volume } : {}),
      ...(item.note ? { note: item.note } : {}),
    }));
import type { NativePageHost } from './native-page.ts';
import { TtsEngine, type TtsSnapshot } from '../render/tts.ts';
import { endsSpokenSentence, type SpokenChunk } from '../render/tts-text.ts';
import {
  createSpeechEngine,
  speechAvailability,
  SPEECH_ENGINE_LABELS,
  type SpeechEngine,
  type SpeechEngineKind,
} from '../render/speech.ts';
import type { NativeSpeechBridge } from '../android-bridge.ts';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ReaderChrome, type ChromeState, type ChromeTocEntry } from './reader-chrome.tsx';
import { OFFLINE_FILE, PublicationCache, publicationScope } from '../store/publications.ts';
import { ReadingTools, type SearchSection } from './reading-tools.tsx';
import { decodeAnchor, encodeAnchor, searchableReading, type ReadingMap, type TextAnchor } from './text-anchor.ts';
import { AnnotationPopover, type AnnotationTarget } from './annotation-popover.tsx';
import { newId } from '../core/id.ts';
import { htmlToText, isTextOnlyMarkup, textToChapterHtml } from '../formats/segments.ts';
import { parseLocator } from './locator.ts';
import { tapActionAt } from './tap-zones.ts';
import { ReadingTimeTracker } from '../features/stats/reading-time.ts';
import { noteInMarkup } from './footnote.ts';
import { AiAssistSheet, type AssistAction } from './ai-assist.tsx';
import { AiCompanionSheet, GlossaryEntrySheet, type CompanionEntity } from './ai-companion.tsx';
import { ImageViewer, type ViewerImage } from './image-viewer.tsx';
import { Sheet } from './sheet.tsx';
import { Button } from './toolkit.tsx';

const HTTP_SPEECH_CHUNK_LIMIT = 700;

export interface ReaderScreenOptions {
  /** Where the shared app theme is stored (see the media theme service). */
  themeScope?: string;
  api: ReaderApi;
  offline: OfflineStore;
  sync: SyncEngine;
  platform: Platform;
  settings: AppSettings;
  /**
   * Native renderer for fixed-layout pages, when the host provides one.
   *
   * Optional because the browser has none and must not be given a stub that
   * pretends otherwise: `undefined` means "draw everything here", which is the
   * behaviour the H5 build has always had.
   */
  pageHost?: NativePageHost;
  /**
   * The Android shell's own speech engine, when it has one.
   *
   * Optional for the same reason as `pageHost`: a browser has none, and a shell
   * older than version 3 has none either. `undefined` means "the WebView's own
   * synthesizer is the best available engine", which is a perfectly good
   * outcome — it is what every browser build does today.
   */
  speechBridge?: NativeSpeechBridge;
  onBack(): void;
  onSettingsChange(patch: Partial<AppSettings>): void;
  onSignedOut(): void;
}

interface LoadedBook {
  doc: BookDoc;
  notes: string[];
}

/**
 * The reading screen: format loading, gestures, the chrome and position sync.
 *
 * Ordering here is not arbitrary. The book is loaded into memory *before* the
 * network is consulted for the reading position, because the position format is
 * defined in terms of a section id that only exists after the format loader has
 * parsed the book. Doing it the other way round was the first thing I wrote and
 * it produced a resumed position with no matching section — a silent jump to
 * page one, which is the worst possible failure for a reading app.
 *
 * ## The boundary this screen keeps
 *
 * The *stage* — everything below the chrome: pagination, injected documents, the
 * shadow root, column measurement, the gesture surface — stays imperative DOM
 * work, and deliberately so. A virtual DOM between this code and the layout it is
 * measuring is the one layer this product cannot afford to debug through, and no
 * framework makes `getBoundingClientRect()` less necessary.
 *
 * The *chrome* — topbar, footer, contents, the settings panel, the read-aloud
 * bar, the status line — is a component. It is state and events, not
 * measurement: seventeen node fields, four builders and an entire class of
 * "rebuild the speech rows in place" hacks are now one `ChromeState` and a tree
 * that is a function of it. The stage is handed in as children.
 */
export class ReaderScreen {
  private pdfLoading: AbortController | null = null;
  /** Draws a text-mode PDF's figures, tables and formulas from the PDF itself. */
  private pdfRegions: PdfRegionPainter | null = null;
  readonly element: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private readonly ui: Root;
  /**
   * Everything the chrome draws. Written by this class, read by the tree.
   *
   * The stage is deliberately *not* in here: it is a `ReaderView`'s canvas, and
   * putting a node with its own lifetime into a tree that re-renders is how a
   * chapter's shadow root ends up detached from the element the paginator
   * measured.
   */
  private chrome: ChromeState = {
    pdfMode: 'none',
    pdfModeBusy: false,
    title: '',
    author: '',
    chromeVisible: true,
    statusText: '',
    statusState: 'idle',
    progress: 0,
    chapterLabel: '',
    tocOpen: false,
    settingsOpen: false,
    toc: [],
    currentSectionId: '',
    pageInChapter: 0,
    chapterPages: 0,
    chapterIndex: 1,
    chapterCount: 0,
    navigating: false,
    // Settings rows, flattened for the panel. See `settingsView`.
    ...emptyChromeSettings(),
    tts: {
      active: false,
      state: 'idle',
      label: '',
      chip: t('reader.speech.fromStart'),
      index: 0,
      total: 0,
      sentenceIndex: -1,
      sentenceTotal: 0,
    },
    layout: 'reflowable',
    format: '',
  } as ChromeState;

  /**
   * The engine currently speaking.
   *
   * Held as the `SpeechEngine` interface rather than as `TtsEngine`, because
   * there are three implementations and which one is in use depends on the host
   * (see `speechAvailability`). Everything below this point — the queue, the
   * highlight, the bar — is identical for all three.
   */
  private tts: SpeechEngine | null = null;
  /** The sentence at the reader's own position, for "read from here". */
  private pendingSpeechAnchor: SpokenChunk | null = null;
  /** Chapter the current speech queue was built from. */
  private spokenSectionIndex = -1;
  private spokenContinuation: { view: ReaderView; index: number; text: string } | null = null;
  private speechQueueRequest = 0;
  /**
   * The engine's fragment list, which is what an engine index refers to.
   *
   * It differs from the view's own sentence list for the HTTP engine: a paragraph
   * with no punctuation is split before it is sent, and the engine counts
   * fragments while the reader counts sentences. Both lists are kept so the
   * highlight can be drawn from one and the progress bar counted in the other.
   */
  private lastSpeechQueue: SpokenChunk[] = [];
  /** What the server said it can synthesise. */
  private httpTtsAvailable = false;
  private httpTtsTimeoutMs = 20000;
  /** Probed once per screen; a server's capabilities do not change mid-book. */
  /** Voices the current engine reports, for the panel's select. */
  private voices: Array<{ id: string; name: string; lang: string; default: boolean }> = [];

  private view: ReaderView | null = null;
  private doc: BookDoc | null = null;
  /**
   * The windowed structure the server handed out, when the book is read in
   * windows.
   *
   * Kept beside `doc` rather than folded into it because the two answer different
   * questions: `doc` is what the *view* renders (the loaded window's sections),
   * and this is the whole book's shape — the group sizes a jump needs to compute
   * which window holds a chapter. It is the manifest's own `content`, passed to
   * `createStagedDoc` and kept here so a later jump does not have to re-fetch it.
   */
  private content: BookContent | null = null;
  /** Why the book could not be opened, kept so the failure page can be reworded on a language switch. */
  private openError: unknown = undefined;
  private book: Book | null = null;
  /** 时长统计: active reading time for the open book (see ReadingTimeTracker). */
  private readonly readingTime: ReadingTimeTracker;
  private manifest: Manifest | null = null;
  private chromeVisible = true;
  /**
   * True while a window is being fetched for a chapter jump.
   *
   * A guard *and* published state, because the footer's chapter buttons have to
   * say what is happening: a tap that fetches a window over a tunnel takes a
   * visible moment, and a button that looks dead for two seconds is the
   * difference between "slow" and "broken" to the reader pressing it.
   */
  private navigating = false;
  private detachGestures: (() => void) | null = null;
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private progressWrite: Promise<void> = Promise.resolve();
  private readonly noticeId = Symbol('reader-status');
  private disposed = false;
  private themeOff?: () => void;
  private localeOff?: () => void;
  private pendingPosition: Position | null = null;
  private readonly settings: AppSettings;
  private readonly listeners: Array<() => void> = [];
  private readonly viewListeners: Array<() => void> = [];
  private readonly publicationCache: PublicationCache;
  private loadingToken = 0;
  private overrides: ReadingOverrides = emptyOverrides();
  private toolsOpen = false;
  private annotation: AnnotationTarget | null = null;
  private annotationClosedAt = -Infinity;
  /** The note being read in place, and where its link leads if the reader wants to go there. */
  private footnote: { paragraphs: string[]; ref: string | null; fragment: string } | null = null;
  /** The chapter's pictures, open full screen on the one that was tapped. */
  private viewer: { images: ViewerImage[]; index: number } | null = null;
  /** True while the platform's own page was taken down so the viewer could be seen over it. */
  private viewerOverNativePage = false;
  /** Whether the server offers the AI 选区助手; unknown and old servers are "no". */
  private assistAvailable = false;
  private readonly bilingualScope: string;
  private bilingualRun: AbortController | null = null;
  private bilingualPreferences: BilingualPreferences = readBilingualPreferences(null, getLocale());
  /** The passage the AI sheet is open on. */
  private assist: { anchor: TextAnchor; quote: string; context: string } | null = null;
  /** Whether the spoiler-free AI companion sheet is open. */
  private companionOpen = false;
  /** Cached spoiler-free glossary entries for inline underlines in the open chapter. */
  private glossaryEntries = new Map<string, CompanionEntity>();
  private glossaryUptoSeq = 0;
  private activeGlossaryKey: string | null = null;
  private glossaryLoadedKey = '';
  private toolsSelection: TextAnchor | null = null;
  private toolsReturn = '';
  private preview: SpeechEngine | null = null;
  private previewRun: AbortController | null = null;
  private alternativeRef = '';
  private viewEpoch = 0;
  private alternativesRun: AbortController | null = null;
  private chapterRefresh: AbortController | null = null;
  private alternativeEpoch = 0;
  private qualityRun: AbortController | null = null;

  constructor(private readonly options: ReaderScreenOptions) {
    this.settings = { ...options.settings };
    const scope = publicationScope(
      options.api.baseUrl || (typeof location !== 'undefined' ? location.origin : ''),
      options.api.currentSession()?.user.id ?? '',
    );
    this.bilingualScope = `reader:bilingual:${encodeURIComponent(scope)}:`;
    this.publicationCache = new PublicationCache(options.platform.kv, options.platform.blobs, scope);

    // The stage is created here and never re-created: `ReaderView` attaches to it
    // on every chapter, and a container the tree replaced would take the reader's
    // scroll position and the shadow root with it.
    this.stage = document.createElement('div');
    this.stage.className = 'stage';
    // Any touch, click or wheel on the page is the reader being there; page turns and
    // scrolling also arrive through onPosition. Going to the background sends what is counted.
    this.readingTime = new ReadingTimeTracker(options.api, options.platform.kv);
    const active = (): void => this.readingTime.activity();
    this.stage.addEventListener('pointerdown', active, { passive: true });
    this.stage.addEventListener('wheel', active, { passive: true });
    const visibility = (): void => {
      if (document.visibilityState === 'hidden') void this.readingTime.flush();
    };
    document.addEventListener('visibilitychange', visibility);
    this.listeners.push(() => {
      this.stage.removeEventListener('pointerdown', active);
      this.stage.removeEventListener('wheel', active);
      document.removeEventListener('visibilitychange', visibility);
    });

    this.element = document.createElement('div');
    this.element.className = 'reader-screen';
    // Whether the chrome is on screen, as an attribute rather than a class per band.
    // The topbar and the footer are one state (see the stylesheet), and one attribute
    // is what makes "cannot be half-hidden" true by construction rather than by two
    // rules that have to be kept in agreement.
    this.element.dataset['chrome'] = 'visible';
    // The reading theme (the app's, or 黑白灰) and the reading paper, on this
    // container only; see resolveReaderSurface.
    this.applyReadingTheme();
    this.themeOff = subscribeTheme(this.themeScope(), () => {
      this.applyReadingTheme();
      if (!this.disposed) this.patch({});
    });
    // A language switch redraws the chrome and its panels in place; the book's own
    // text in the shadow tree is not interface wording and is left alone.
    this.localeOff = subscribeLocale(() => {
      if (!this.disposed) this.patch(this.localizedChrome());
    });
    this.element.style.cssText = 'flex:1 1 auto;min-height:0;display:flex;flex-direction:column;position:relative;';
    this.ui = createRoot(this.element);
    this.renderChrome();

    this.bindSyncStatus();
  }

  private themeScope(): string {
    return this.options.themeScope ?? 'default';
  }

  private readerSurface() {
    return resolveReaderSurface(
      readThemePreference(this.themeScope()),
      systemPrefersDark(),
      this.settings.paper ?? 'theme',
      this.settings.paperFollowsDark ?? true,
    );
  }

  private applyReadingTheme(): void {
    const surface = this.readerSurface();
    this.element.dataset['theme'] = surface.theme;
    this.element.dataset['mode'] = surface.mode;
    if (surface.paper) this.element.dataset['paper'] = surface.paper;
    else delete this.element.dataset['paper'];
  }

  private renderChrome(): void {
    flushSync(() =>
      this.ui.render(
        <ReaderChrome
          tools={
            <>
              {this.annotation && (
                <AnnotationPopover
                  key={this.annotation.note?.id ?? encodeAnchor(this.annotation.anchor)}
                  target={this.annotation}
                  save={(type, comment, color) => this.saveAnnotation(type, comment, color)}
                  remove={() => this.removeAnnotation()}
                  close={() => {
                    this.annotation = null;
                    this.annotationClosedAt = performance.now();
                    this.view?.clearSelection();
                    this.patch({});
                  }}
                  {...(this.assistAvailable ? { askAi: () => this.openAssist() } : {})}
                />
              )}
              {this.assist && (
                <AiAssistSheet
                  key={encodeAnchor(this.assist.anchor)}
                  quote={this.assist.quote}
                  ask={(action, question) => this.askAi(action, question)}
                  keep={(comment) => this.keepAnswer(comment)}
                  onClose={() => {
                    this.assist = null;
                    this.patch({});
                  }}
                />
              )}
              {this.companionOpen && this.book && (
                <AiCompanionSheet
                  key={`${this.book.id}:${this.chrome.chapterIndex}`}
                  load={({ window: windowSize, backfill, generateRecap }) =>
                    this.options.api.aiCompanion(this.book!.id, {
                      ...(this.chrome.chapterIndex > 0 ? { sectionIndex: this.chrome.chapterIndex - 1 } : {}),
                      window: windowSize,
                      ...(backfill ? { backfill: true } : {}),
                      ...(generateRecap !== undefined ? { generateRecap } : {}),
                    })
                  }
                  onLoaded={(data) => {
                    this.applyGlossary(data.entities, data.uptoSeq);
                  }}
                  onClose={() => {
                    this.companionOpen = false;
                    this.patch({});
                  }}
                />
              )}
              {this.activeGlossaryKey && this.glossaryEntries.has(this.activeGlossaryKey) && (
                <GlossaryEntrySheet
                  entity={this.glossaryEntries.get(this.activeGlossaryKey)!}
                  uptoSeq={this.glossaryUptoSeq}
                  onOpenCompanion={() => {
                    this.activeGlossaryKey = null;
                    this.companionOpen = true;
                    this.patch({});
                  }}
                  onClose={() => {
                    this.activeGlossaryKey = null;
                    this.patch({});
                  }}
                />
              )}
              {this.viewer && (
                <ImageViewer
                  key={this.viewer.images[this.viewer.index]?.src}
                  images={this.viewer.images}
                  start={this.viewer.index}
                  onClose={() => this.closeViewer()}
                />
              )}
              {this.footnote && (
                <Sheet
                  title={t('reader.footnote.title')}
                  size="compact"
                  className="footnote-sheet"
                  onClose={() => {
                    this.footnote = null;
                    this.patch({});
                  }}
                  footer={<Button onClick={() => this.goToNote()}>{t('reader.footnote.goTo')}</Button>}
                >
                  <div className="footnote-text">
                    {this.footnote.paragraphs.map((paragraph, index) => (
                      <p key={index}>{paragraph}</p>
                    ))}
                  </div>
                </Sheet>
              )}
              {this.toolsOpen && this.manifest ? (
                <ReadingTools
                  api={this.options.api}
                  cache={this.publicationCache}
                  offline={this.options.offline}
                  sync={this.options.sync}
                  manifest={this.manifest}
                  selection={this.toolsSelection}
                  readingQuote={(anchor) => this.readingQuote(anchor)}
                  locator={this.view?.position()?.locator ?? ''}
                  chapterTitle={this.view?.position()?.chapterTitle ?? ''}
                  returnLocator={this.toolsReturn}
                  sections={(signal) => this.searchSections(signal)}
                  navigate={(target) => this.navigateTool(target)}
                  overrides={this.overrides}
                  saveOverrides={(value) => this.saveOverrides(value)}
                  undoOverrides={() => this.undoOverrides()}
                  previewHeadings={(prefix) => this.previewHeadings(prefix)}
                  onNotes={() => this.paintNotes()}
                  onClose={() => {
                    this.toolsOpen = false;
                    this.patch({});
                  }}
                  previewSpeech={() => this.previewSpeech()}
                  stopPreview={() => this.stopPreview()}
                />
              ) : null}
            </>
          }
          state={this.chrome}
          stage={this.stage}
          handlers={{
            onTools: () => this.openTools(),
            onBack: () => this.options.onBack(),
            onRetryOpen: () => {
              if (this.book) void this.open(this.book);
            },
            onToggleBookmark: () => void this.toggleBookmark(),
            toggleToc: () => this.toggleToc(),
            toggleSettings: (tab) => this.toggleSettings(tab),
            onSetting: (patch) => void this.updateSetting(patch),
            onPdfMode: (mode) => void this.switchPdfMode(mode),
            theme: () => {
              const preference = readThemePreference(this.themeScope());
              const systemDark = systemPrefersDark();
              return {
                preference,
                app: resolveAppTheme(preference, systemDark),
                reading: resolveReadingTheme(preference, systemDark),
                surface: this.readerSurface(),
              };
            },
            onTheme: (patch) => {
              try {
                saveThemePreference(this.themeScope(), patch);
              } catch {
                /* the device refused storage; the choice simply does not stick */
              }
              this.patch({});
            },
            onSpeechSetting: (patch) => this.updateSpeechSetting(patch),
            onVoice: (voice) => this.updateSpeechSetting({ ttsVoice: voice }),
            onSpeakFromHere: () => void this.speakFromReaderPosition(),
            onSwitchEngine: (kind) => this.switchSpeechEngine(kind),
            onTocEntry: (ref) => void this.goToChapterRef(ref),
            onChapter: (delta) => void this.goToChapter(delta),
            onBookInfo: () => {
              const open = !this.chrome.bookInfoOpen;
              this.patch({ bookInfoOpen: open });
              if (open) void this.loadHistory();
            },
            onRetryHistory: () => void this.loadHistory(),
            onRestoreHistory: (locator) => void this.restoreHistory(locator),
            onAiSummary: () => void this.generateAiSummary(),
            onAiCompanion: () => {
              this.companionOpen = !this.companionOpen;
              this.patch({});
            },
            onBilingual: () => this.patch({ bilingualOpen: !this.chrome.bilingualOpen }),
            onBilingualSetting: (patch) => this.setBilingual(patch),
            onBilingualRetry: () => void this.translateChapter(),
            onRefresh: () => void this.refreshPublication(),
            onRefreshChapter: () => void this.refreshChapter(),
            onAlternatives: (cursor) => void this.loadAlternatives(cursor),
            onAlternative: (ref, title) => void this.previewAlternative(ref, title),
            onAlternativeChapter: (id) => {
              this.qualityRun?.abort();
              this.patch({
                alternativeChapter: id,
                alternativeQuality: null,
                alternativeQualityError: '',
                alternativeQualityBusy: false,
              });
            },
            onCheckAlternative: () => void this.checkAlternative(),
            onSwitchSource: () => void this.switchSource(),
            onCancelSwitch: () => this.closeAlternatives(),
            onCancelAlternative: () => {
              this.qualityRun?.abort();
              this.patch({
                alternativeChapters: undefined,
                alternativeChapter: '',
                alternativeQuality: null,
                alternativeQualityError: '',
                alternativeQualityBusy: false,
              });
            },
            onScrubPage: (page) => void this.scrubToPage(page),
            onScrubChapter: (chapter) => {
              if (!this.navigating && !this.chrome.refreshing && !this.chrome.switching)
                void this.goToSection(chapter - 1);
            },
            onTurnPage: (direction) => void this.turnPage(direction),
            onSpeechToggle: () => this.toggleSpeech(),
            onSpeechPrevious: () => void this.tts?.previous(),
            onSpeechNext: () => void this.tts?.next(),
            onSpeechScrub: (index) => this.onSpeechScrub(index),
            onStopSpeech: () => this.stopSpeech(),
          }}
        />,
      ),
    );
  }

  /**
   * Shows the note a reference points at without leaving the page.
   *
   * Returns whether the tap is being answered here. A note in the chapter on
   * screen is read straight from it. One in another chapter of the loaded window
   * (the usual "notes at the back of the book") has to be fetched first, so the
   * tap is claimed at once and falls back to the jump if what arrives is not a
   * note. A chapter outside the window is left to the jump, which already knows
   * how to fetch a window.
   */
  private previewNote(ref: string | null, fragment: string): boolean {
    const view = this.view,
      doc = this.doc;
    if (!view || !doc || this.toolsOpen || this.navigating) return false;
    const current = view.position().sectionIndex;
    const index = ref === null ? current : view.indexOfSection(this.localSectionId(ref));
    if (index < 0) return false;
    const show = (paragraphs: string[]): void => {
      this.annotation = null;
      this.footnote = { paragraphs, ref: index === current ? null : ref, fragment };
      this.patch({});
    };
    if (index === current) {
      const paragraphs = view.noteAt(fragment);
      if (paragraphs) show(paragraphs);
      return paragraphs !== null;
    }
    const epoch = this.viewEpoch;
    void (async () => {
      let paragraphs: string[] | null = null;
      try {
        const lazy = doc as BookDoc & {
          loadSection?(index: number): Promise<import('../formats/types.ts').Section | null>;
        };
        const section = lazy.loadSection ? await lazy.loadSection(index) : doc.sections[index];
        if (section?.html && section.bodyIsMarkup !== false) paragraphs = noteInMarkup(section.html, fragment);
      } catch {
        /* unreadable right now: the jump reports it in its own words */
      }
      if (epoch !== this.viewEpoch || this.disposed) return;
      if (paragraphs) show(paragraphs);
      else void this.goToChapterRef(`${ref}#${fragment}`);
    })();
    return true;
  }

  /**
   * Opens the AI sheet on the current selection.
   *
   * The context is taken now, from the chapter on screen: the paragraph the
   * selection sits in, which is what tells a model which "他" a sentence means,
   * or failing that the few characters the anchor carries on either side.
   */
  private openAssist(): void {
    const anchor = this.annotation?.anchor;
    if (!anchor) return;
    // Ruby annotations (<rt>) stay out of what the model sees: 漢字<rt>かんじ</rt> is 漢字.
    const quote = this.readingQuote(anchor);
    const context = this.view?.passageAround(anchor) || `${anchor.prefix}${anchor.quote}${anchor.suffix}`;
    this.assist = { anchor, quote, context };
    this.annotation = null;
    this.patch({});
  }

  private async askAi(action: AssistAction, question: string): Promise<string> {
    const book = this.book,
      assist = this.assist;
    if (!book || !assist) throw new LocalizedError(() => t('reader.screen.closed'));
    const { quote, context } = assist;
    const result = await this.options.api.aiAssist(book.id, {
      action,
      text: quote,
      ...(context !== quote ? { context } : {}),
      ...(question ? { question } : {}),
      ...(this.chrome.chapterIndex > 0 ? { sectionIndex: this.chrome.chapterIndex - 1 } : {}),
    });
    return result.answer;
  }

  /** Keeps an AI answer as an annotation on the passage it was about, so it shows in 读书笔记. */
  private async keepAnswer(comment: string): Promise<void> {
    const book = this.book,
      assist = this.assist;
    if (!book || !assist) throw new LocalizedError(() => t('reader.screen.closed'));
    const chapterTitle = this.view?.position()?.chapterTitle;
    await this.options.offline.upsertNotes([
      {
        id: newId(),
        bookId: book.id,
        type: 'note',
        locator: encodeAnchor(assist.anchor),
        text: assist.quote,
        comment,
        color: '#ffd54f',
        ...(chapterTitle !== undefined ? { chapterTitle } : {}),
        updatedAt: Date.now(),
      },
    ]);
    this.options.sync.schedule();
    this.paintNotes();
  }

  /**
   * Opens the comic page on screen in the picture viewer.
   *
   * On Android the page is drawn by the platform in a view above the WebView, and
   * a viewer inside the WebView would open underneath it. The native page is taken
   * down for as long as the viewer is open and drawn again when it closes.
   */
  private openPagePicture(): boolean {
    const picture = this.view?.pagePicture();
    if (!picture) return false;
    if (this.options.pageHost) {
      this.options.pageHost.hide();
      this.viewerOverNativePage = true;
    }
    this.viewer = picture;
    this.patch({});
    return true;
  }

  private closeViewer(): void {
    this.viewer = null;
    this.patch({});
    if (!this.viewerOverNativePage) return;
    this.viewerOverNativePage = false;
    const view = this.view;
    if (view) void view.open(view.currentSectionIndex(), 0).catch(() => undefined);
  }

  private goToNote(): void {
    const note = this.footnote;
    if (!note) return;
    this.footnote = null;
    this.patch({});
    if (note.ref === null) this.view?.revealFragment(note.fragment);
    else void this.goToChapterRef(`${note.ref}#${note.fragment}`);
  }

  private async generateAiSummary(): Promise<void> {
    if (this.chrome.aiSummary) {
      this.patch({ aiSummary: '' });
      return;
    }
    if (!this.book || !this.chrome.currentSectionId || this.chrome.aiSummaryBusy) return;
    const content = this.view?.chapterText() || this.stage.textContent?.trim() || '';
    if (!content) {
      this.flashStatus(t('reader.screen.summaryEmpty'), 2400);
      return;
    }
    this.patch({ aiSummaryBusy: true, aiSummary: '' });
    try {
      const result = await this.options.api.aiSummary(this.book.id, this.chrome.currentSectionId, content);
      this.patch({ aiSummary: result.summary, aiSummaryBusy: false });
    } catch (error) {
      this.patch({ aiSummaryBusy: false });
      this.flashStatus(error instanceof Error ? formatApiError(error) : t('reader.screen.summaryFailed'), 3200);
    }
  }

  /** Opens a book: fetch bytes, parse, restore position, start reporting. */
  /**
   * @param at A place to go to once the book is open (a note's locator, from 读书笔记),
   *   instead of staying at the saved reading position.
   */
  async open(book: Book, at = ''): Promise<void> {
    this.bilingualRun?.abort();
    this.pdfLoading?.abort();
    this.doc?.pdf?.dispose();
    this.pdfRegions?.dispose();
    this.pdfRegions = null;
    const pdfLoading = new AbortController();
    this.pdfLoading = pdfLoading;
    this.closeAlternatives();
    this.chapterRefresh?.abort();
    this.chapterRefresh = null;
    const token = ++this.loadingToken;
    this.toolsOpen = false;
    this.annotation = null;
    this.footnote = null;
    this.assist = null;
    this.viewer = null;
    this.viewerOverNativePage = false;
    this.toolsReturn = '';
    this.toolsSelection = null;
    this.stopPreview();
    this.content = null;
    this.book = book;
    let opened = false;
    if (book.title) document.title = `${book.title} · reader`;
    this.openError = undefined;
    this.patch({
      openFailure: '',
      title: book.title,
      author: book.author,
      description: book.description,
      bookInfoOpen: false,
      bilingualOpen: false,
      bilingualPreferences: null,
      bilingualStatus: 'idle',
      currentSectionId: '',
      canRefresh: book.format === 'chapters',
      canSwitch: false,
      alternatives: null,
      refreshingChapter: false,
      sourceName: '',
      chapterUrl: '',
      toc: [],
    });
    this.setStatus('loading', t('reader.screen.loading'));
    this.setChromeVisible(true);

    try {
      if (this.supportsBilingual(book)) {
        const stored = await this.options.platform.kv
          .get(this.bilingualScope + encodeURIComponent(book.id))
          .catch(() => null);
        if (token !== this.loadingToken) return;
        this.bilingualPreferences = readBilingualPreferences(stored, getLocale());
        this.patch({ bilingualPreferences: this.bilingualPreferences });
      }
      this.manifest = await this.loadManifest(book);
      if (book.format === 'pdf') {
        const content = this.manifest.content;
        this.patch({ pdfMode: content?.kind === 'reflowable' || contentNotice(content) ? 'enhanced' : 'pdfjs' });
        if (content?.kind === 'reflowable')
          this.pdfRegions = new PdfRegionPainter(async (signal) => {
            // The downloaded file when there is one; otherwise byte ranges, as the pages mode reads.
            const cached = await this.publicationCache.resource(book.id, OFFLINE_FILE);
            const source = cached?.byteLength ? cached : await this.options.api.pdfSource(book.id, { signal });
            const { openPdf } = await import('../formats/pdf-renderer.ts');
            return (await openPdf(source, signal)).renderer;
          });
      }
      if (token !== this.loadingToken) return;
      const storedOverrides = (await this.publicationCache.overrides(book.id)) ?? emptyOverrides();
      if (token !== this.loadingToken) return;
      this.overrides = storedOverrides;
      try {
        const remote = await this.options.api.readingOverrides(book.id);
        if (token !== this.loadingToken) return;
        if (remote && Number.isSafeInteger(remote.version) && Array.isArray(remote.corrections)) {
          this.overrides = remote;
          await this.publicationCache.putOverrides(book.id, remote).catch(() => undefined);
        }
      } catch (error) {
        if (error instanceof ApiError && error.isAuthFailure) throw error;
      }
      if (token !== this.loadingToken) return;
      // 无能力 → 不渲染 (ui.md §5): AI 总结 only appears when the server will answer it.
      // An older server without the endpoint keeps the button, as it always had.
      if (typeof this.options.api.aiCapabilities === 'function' && this.chrome.aiSummaryAvailable === undefined) {
        void this.options.api
          .aiCapabilities()
          .then((capabilities) => {
            if (token === this.loadingToken && !this.disposed) {
              this.assistAvailable = capabilities.assist === true;
              this.patch({
                aiSummaryAvailable: capabilities.summary,
                aiCompanionAvailable: capabilities.companion ?? capabilities.summary,
                bilingualAvailable: capabilities.bilingual === true,
              });
              if (capabilities.companion ?? capabilities.summary) void this.refreshGlossary();
              if (
                opened &&
                this.view &&
                this.bilingualPreferences.enabled &&
                capabilities.bilingual &&
                this.chrome.currentSectionId
              )
                void this.translateChapter();
            }
          })
          .catch((error) => {
            if (!this.disposed && error instanceof ApiError && error.kind === 'not_found')
              this.patch({ aiSummaryAvailable: true });
          });
      }
      if (book.format === 'chapters' && typeof this.options.api.sourceOptions === 'function') {
        void this.options.api
          .sourceOptions(book.id)
          .then((options) => {
            if (token === this.loadingToken) this.patch({ canSwitch: options.canSwitch });
          })
          .catch((error) => {
            if (token === this.loadingToken && error instanceof ApiError && error.isAuthFailure)
              this.options.onSignedOut();
          });
      }

      // A staged book is read through the windowed contract and never downloads
      // the file. That is the whole answer to "客户端需要下载完整的书籍，那消耗太大":
      // this manifest already carries the first window, so opening the book has
      // cost exactly one window of metadata.
      const staged = await this.openStaged(book, token);
      if (staged) {
        this.doc = staged.doc;
        opened = true;
        this.afterDocLoaded();
        // Cleared *after* the position is restored, not before. `restorePosition`
        // ends in `flashStatus('已恢复到上次阅读位置')`, and clearing the line first
        // meant that message was immediately replaced by nothing — so a reader
        // returning to a book saw no confirmation at all. The other order lets the
        // restore message overwrite "正在载入…", which is what it is there for.
        await this.restorePosition(book, token);
        if (this.chrome.statusState === 'loading') this.hideStatus();
        await this.openRequested(at, token);
        return;
      }

      let loaded: LoadedBook;
      if (book.format === 'pdf') {
        const cached = await this.publicationCache.resource(book.id, OFFLINE_FILE);
        const source = cached?.byteLength
          ? cached
          : await this.options.api.pdfSource(book.id, { signal: pdfLoading.signal });
        if (token !== this.loadingToken) return;
        const { loadPdf } = await import('../formats/pdf.ts');
        loaded = { doc: await loadPdf(source, pdfLoading.signal), notes: [] };
      } else {
        const bytes = await this.fetchBookBytes(book, this.manifest);
        if (token !== this.loadingToken) return;
        loaded = await this.loadDoc(book, this.manifest, bytes);
      }
      if (token !== this.loadingToken) {
        loaded.doc.pdf?.dispose();
        return;
      }

      this.doc = loaded.doc;
      opened = true;
      this.afterDocLoaded();
      if (loaded.notes.length > 0) this.setStatus('idle', loaded.notes.join(' · '));
      else this.hideStatus();

      await this.restorePosition(book, token);
      await this.openRequested(at, token);
      // Asked for as text, shown as pages: say why (a scan has no text layer).
      const notice = contentNotice(this.manifest?.content);
      if (notice && token === this.loadingToken) this.flashStatus(notice, 6000);
    } catch (err) {
      if (token !== this.loadingToken) return;
      this.handleLoadError(err);
      // A toast fades after a few seconds; an empty stage behind it must keep saying why.
      if (!opened && !this.disposed && (this.chrome.statusState === 'error' || this.chrome.statusState === 'offline')) {
        this.openError = err;
        this.patch({ openFailure: this.loadErrorText(err) || t('reader.open.failed') });
      }
    }
  }

  /**
   * Open the book through the windowed contract, when the server offers one.
   *
   * Returns null when the book has no addressable structure (an old server, a
   * format that exposes none), and the caller falls back to downloading the
   * file. That fallback is not a courtesy: it is what keeps this client working
   * against a server that predates the endpoint, which self-hosted users do not
   * upgrade on time.
   *
   * An EPUB is the case where the window is worth the most — a 1200-chapter
   * omnibus would otherwise be a 50MB download to show one page of chapter one.
   */
  private async openStaged(book: Book, token: number): Promise<{ doc: BookDoc } | null> {
    if (book.format === 'txt' && this.overrides.headingPrefix) return null;
    const manifest = this.manifest;
    const content = manifest?.content;
    // A downloaded whole file opens from the device — except a PDF read as text (增强解析),
    // whose chapters are the server's, not the file's.
    const pdfText = book.format === 'pdf' && !!content && isStagedKind(content.kind);
    if (
      !['chapters', 'txt'].includes(book.format) &&
      !pdfText &&
      (await this.publicationCache.resource(book.id, OFFLINE_FILE))
    )
      return null;
    if (!content || !isStagedKind(content.kind)) return null;

    // The manifest's own items are the fallback *and* the sanity check.
    //
    // The fallback half is the original reasoning: refusing to open a book because
    // its contents list failed is the wrong trade, and a window of chapter titles is
    // a worse table of contents and a perfectly usable one.
    //
    // The sanity check half is the part that was missing. `api.toc()` resolves to
    // `undefined` for a response shaped differently from what `docs/api.md`
    // describes — a proxy that re-wraps JSON, a server from another branch — and
    // `undefined.map(...)` is a TypeError that takes down the whole `open()`. The
    // reader then shows a raw JavaScript message where the book should be, and the
    // one thing a reader cannot do anything with is a TypeError. So the *shape* is
    // checked, not just the success, and a response that is not a list falls back
    // exactly like a failed request does.
    let toc: TocEntry[] = [];
    if (book.format !== 'chapters') {
      try {
        const fetched = await this.options.api.toc(book.id);
        if (Array.isArray(fetched)) {
          toc = fetched;
          await this.publicationCache.putToc(book.id, toc).catch(() => undefined);
        }
      } catch {
        toc = (await this.publicationCache.toc(book.id)) ?? [];
      }
    }
    if (toc.length === 0) {
      // A file that only continues the chapter before it is not a contents entry.
      toc = (content.items ?? [])
        .filter((item) => !item.continues)
        .map((item) => ({
          href: item.href,
          title: item.title,
          level: 0,
          spine: item.seq,
          ...(item.volume ? { volume: item.volume } : {}),
          ...(item.note ? { note: item.note } : {}),
        }));
    }
    if (token !== this.loadingToken) return null;

    this.patch({
      toc: toc.map((entry) => ({
        id: entry.href,
        label: entry.title,
        depth: entry.level,
        ...(entry.spine === undefined ? {} : { spine: entry.spine }),
        ...(entry.volume ? { volume: entry.volume } : {}),
        ...(entry.note ? { note: entry.note } : {}),
      })),
    });

    this.content = content;
    const doc = createStagedDoc({
      kind: content.kind,
      toc: toc.map((entry) => ({ id: entry.href, label: entry.title, depth: entry.level })),
      content,
      orderedByBook: true,
      loader: {
        read: (item) => this.readStagedSection(book, item),
      },
    });

    // The view drives window changes through this hook, so a jump to chapter 900
    // of a 1200-chapter book loads window 22 rather than doing nothing.
    (doc as BookDoc & { staged?: unknown }).staged = doc;
    return { doc };
  }

  /**
   * One section's bytes, by the server's own reference.
   *
   * The reference itself is opaque and passed through unchanged: the client must
   * not build it from an index, because the whole reason it is a reference is that
   * indices mean different chapters in different windows.
   *
   * What *is* derived here is which rendition to ask for. A TXT chapter has two of
   * them under one reference — plain characters and renderable markup — and the
   * reader needs the markup; a `format` the client does not recognise falls back to
   * the reference as-is, so an unknown value is a no-op rather than a failed
   * chapter.
   */
  private async readStagedSection(
    book: Book,
    item: { href: string; kind: string; mediaType: string; format?: string; resourceRef?: string },
  ): Promise<{ html?: string; image?: { mediaType: string; bytes: Uint8Array }; plainText?: boolean }> {
    const ref = renditionRef(item);
    // Keyed by the rendition, not just the section: a client that read the plain
    // text before this change and the markup after it must not serve the cached
    // plain text for a chapter it is now rendering as a document.
    let cached = await this.publicationCache.resource(book.id, ref);
    // A chapter cached before its stylesheets were embedded is fetched again once,
    // when the network allows; offline, the cached copy is still the chapter.
    let fresh: Blob | null = null;
    if (cached && cachedChapterLacksStyles(cached, item.mediaType)) {
      fresh = await this.options.api.asset(book.id, ref).catch(() => null);
      if (fresh) cached = null;
    }
    const blob = cached ? new Blob([toArrayBuffer(cached)]) : (fresh ?? (await this.options.api.asset(book.id, ref)));
    if (!cached) {
      // Cached per section, not per book, so a partially read book is partially
      // readable offline and re-opening one does not re-fetch what was read.
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await this.publicationCache.putResource(book.id, ref, bytes).catch(() => undefined);
    }
    if (item.kind === 'page') {
      return { image: { mediaType: item.mediaType, bytes: new Uint8Array(await blob.arrayBuffer()) } };
    }
    const body = await blob.text();
    // A text source's chapter is a scraped page fragment (`<div>…<br><br><br>`), not
    // an authored document: like legado-E, read a text-only one back as characters so
    // it gets the TXT paragraphs and the reader's indent. The plugin decides cleaning
    // by the source's declared type (text is paragraphed, image/comic sources are left
    // as they are); this only re-typesets, and applies when *read*, so chapters the
    // server cached before the plugin cleaned them are fixed too. A chapter with
    // images (every comic chapter) or tables keeps its markup; EPUBs never get here.
    if (
      book.format === 'chapters' &&
      item.kind === 'chapter' &&
      /html/i.test(item.mediaType) &&
      isTextOnlyMarkup(body)
    ) {
      return { html: htmlToText(body), plainText: true };
    }
    return { html: body };
  }

  dispose(): void {
    this.bilingualRun?.abort();
    this.pdfLoading?.abort();
    this.doc?.pdf?.dispose();
    this.pdfRegions?.dispose();
    this.pdfRegions = null;
    this.themeOff?.();
    this.localeOff?.();
    this.closeAlternatives();
    this.chapterRefresh?.abort();
    this.stopPreview();
    this.disposed = true;
    this.loadingToken += 1;
    this.viewEpoch += 1;
    this.tts?.dispose();
    this.tts = null;
    void this.flushProgress().catch(() => undefined);
    void this.readingTime.stop();
    this.book = null;
    if (this.progressTimer) clearTimeout(this.progressTimer);
    dismissNotice(this.noticeId);
    this.detachGestures?.();
    this.detachGestures = null;
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    for (const off of this.viewListeners) off();
    this.viewListeners.length = 0;
    this.view?.dispose();
    this.view = null;
    this.doc = null;
    this.manifest = null;
    this.ui.unmount();
    // A native page view is a sibling of the WebView's content, so it does not
    // go away with the DOM this screen owns. Leaving it would put a comic page
    // on top of the shelf.
    this.options.pageHost?.hide();
    this.element.remove();
  }

  private async previewHeadings(prefix: string): Promise<string[]> {
    if (!this.book || !this.manifest) throw new LocalizedError(() => t('reader.screen.closed'));
    const bytes = await this.fetchBookBytes(this.book, this.manifest);
    const result = loadTxt(
      { bytes, bookId: this.book.id, fileName: 'preview.txt' },
      { headingPrefix: prefix, ...(this.settings.txtEncoding ? { encoding: this.settings.txtEncoding } : {}) },
    );
    return result.doc.toc.map((entry) => entry.label);
  }
  private async saveOverrides(value: ReadingOverrides): Promise<void> {
    if (!this.book) return;
    const token = this.loadingToken;
    const next = await this.options.api.saveReadingOverrides(this.book.id, value);
    if (token === this.loadingToken) await this.applyOverrides(next);
  }
  private async undoOverrides(): Promise<void> {
    if (!this.book) return;
    const token = this.loadingToken;
    const next = await this.options.api.undoReadingOverrides(this.book.id, this.overrides.version);
    if (token === this.loadingToken) await this.applyOverrides(next);
  }
  private async applyOverrides(next: ReadingOverrides): Promise<void> {
    const book = this.book;
    if (!book) return;
    const oldPrefix = this.overrides.headingPrefix;
    this.overrides = next;
    await this.publicationCache.putOverrides(book.id, next).catch(() => undefined);
    if (oldPrefix !== next.headingPrefix) {
      await this.flushProgress();
      this.content = null;
      this.patch({ toc: [] });
      if (!this.manifest) return;
      const staged = await this.openStaged(book, this.loadingToken);
      this.doc =
        staged?.doc ?? (await this.loadDoc(book, this.manifest, await this.fetchBookBytes(book, this.manifest))).doc;
      this.afterDocLoaded();
      await this.view?.open(0, 0);
      this.toolsReturn = '';
    } else {
      const position = this.view?.position();
      if (position) await this.view?.openLocator(position.locator);
    }
    this.toolsSelection = null;
    this.paintNotes();
    this.patch({});
  }

  private openTools(): void {
    if (!this.manifest || !this.view) return;
    this.toolsSelection = this.view.selectionAnchor();
    this.annotation = null;
    if (!this.toolsReturn) this.toolsReturn = this.view.position()?.locator ?? '';
    this.toolsOpen = true;
    this.patch({ tocOpen: false, settingsOpen: false });
  }

  private paintNotes(): void {
    if (!this.book) return;
    this.view?.paintAnnotations(
      this.options.offline.notesFor(this.book.id).flatMap((note) => {
        const anchor = decodeAnchor(note.locator);
        return anchor && note.type !== 'bookmark'
          ? [
              {
                id: note.id,
                anchor: { ...anchor, sectionId: this.localSectionId(anchor.sectionId) },
                color: note.color || '#ffd54f',
              },
            ]
          : [];
      }),
    );
  }

  private applyGlossary(items: CompanionEntity[], uptoSeq: number): void {
    this.glossaryUptoSeq = uptoSeq;
    this.glossaryEntries = new Map(items.map((item) => [`${item.category}:${item.name}`, item]));
    this.view?.paintGlossary(
      items.map((item) => ({
        key: `${item.category}:${item.name}`,
        label: item.name,
        category: item.category,
        needles: [item.name, ...item.aliases],
      })),
    );
  }

  private async refreshGlossary(force = false): Promise<void> {
    const book = this.book;
    if (!book || !this.chrome.aiCompanionAvailable || typeof this.options.api.aiGlossary !== 'function') return;
    const sectionIndex = Math.max(0, this.chrome.chapterIndex - 1);
    const key = `${book.id}:${sectionIndex}`;
    if (!force && key === this.glossaryLoadedKey) {
      if (this.glossaryEntries.size > 0) this.applyGlossary([...this.glossaryEntries.values()], this.glossaryUptoSeq);
      return;
    }
    this.glossaryLoadedKey = key;
    try {
      const result = await this.options.api.aiGlossary(book.id, { sectionIndex });
      if (this.disposed || this.book?.id !== book.id) return;
      this.applyGlossary(result.items, result.uptoSeq);
    } catch {
      // Glossary underlines are a best-effort progressive enhancement.
    }
  }

  private async saveAnnotation(type: 'highlight' | 'note' | 'bookmark', comment: string, color: string): Promise<void> {
    if (!this.book || !this.annotation) return;
    const { anchor, note } = this.annotation;
    // A new note records the chapter on screen; an edited one keeps its chapter and its tags.
    const chapterTitle = note ? note.chapterTitle : this.view?.position()?.chapterTitle;
    await this.options.offline.upsertNotes([
      {
        id: note?.id ?? newId(),
        bookId: this.book.id,
        type,
        locator: encodeAnchor(anchor),
        // The quote as read (no ruby annotations); the locator keeps full-text offsets.
        text: this.readingQuote(anchor),
        comment,
        color,
        ...(chapterTitle !== undefined ? { chapterTitle } : {}),
        ...(note?.tags ? { tags: note.tags } : {}),
        updatedAt: Date.now(),
      },
    ]);
    this.options.sync.schedule();
    this.paintNotes();
  }
  private async removeAnnotation(): Promise<void> {
    if (!this.annotation?.note) return;
    await this.options.offline.deleteNote(this.annotation.note.id);
    this.options.sync.schedule();
    this.paintNotes();
  }

  private readingQuote(anchor: TextAnchor): string {
    return this.view?.readingQuote(anchor) || anchor.quote;
  }
  private searchText(html: string, sectionId: string): ReadingMap {
    const root = new DOMParser().parseFromString(html, 'text/html').body;
    applyCorrections(root, sectionId, this.overrides);
    return searchableReading(root.innerHTML);
  }
  private async *searchSections(signal: AbortSignal): AsyncGenerator<SearchSection> {
    const doc = this.doc,
      book = this.book,
      content = this.manifest?.content;
    // A PDF shown as pages is searched page by page in its own text layer.
    if (doc?.pdf) {
      for (let page = 1; page <= doc.sections.length; page += 1) {
        signal.throwIfAborted();
        yield {
          id: pdfSectionId(page),
          title: t('reader.page.label', { page }),
          text: await doc.pdf.pageText(page, signal),
        };
      }
      return;
    }
    if (!doc || !book || doc.layout === 'fixed') throw new LocalizedError(() => t('reader.screen.searchUnsupported'));
    if (this.content && content) {
      for (let group = 0; group < Math.max(1, content.groups.length); group++) {
        signal.throwIfAborted();
        const window = group === 0 ? content : await this.publicationCache.window(book.id, group);
        if (!window || window.revision !== content.revision)
          throw new LocalizedError(() => t('reader.screen.searchTocUncached'));
        for (const item of window.items) {
          signal.throwIfAborted();
          const ref = renditionRef(item);
          const bytes = await this.publicationCache.resource(book.id, ref);
          if (!bytes) throw new LocalizedError(() => t('reader.screen.searchChapterUncached'));
          const html = new TextDecoder().decode(bytes);
          yield {
            id: item.href,
            title: item.title,
            text: this.searchText(
              /(?:xhtml|html|xml)/i.test(item.mediaType) ? html : textToChapterHtml(html),
              item.href,
            ),
          };
        }
      }
    } else {
      const lazy = doc as BookDoc & {
        loadSection?(index: number): Promise<import('../formats/types.ts').Section | null>;
      };
      for (let i = 0; i < doc.sections.length; i++) {
        signal.throwIfAborted();
        const section = lazy.loadSection ? await lazy.loadSection(i) : doc.sections[i];
        if (section)
          yield {
            id: section.id,
            title: section.label,
            text: this.searchText(
              section.bodyIsMarkup === false ? textToChapterHtml(section.html ?? '') : (section.html ?? ''),
              section.id,
            ),
          };
      }
    }
  }

  private async readWindow(bookId: string, group: number, signal?: AbortSignal): Promise<BookContent> {
    try {
      const content = await this.options.api.items(bookId, group, signal ? { signal } : {});
      await this.publicationCache.putWindow(bookId, group, content).catch(() => undefined);
      return content;
    } catch (error) {
      if (error instanceof ApiError && !error.isConnectivity && error.kind !== 'server') throw error;
      const cached = await this.publicationCache.window(bookId, group);
      if (cached && cached.revision === this.manifest?.content?.revision) return cached;
      throw error;
    }
  }
  private localSectionId(id: string): string {
    // The loaded document is the authority on its own section ids. Guessing the
    // `xhtml:` prefix from the format alone is wrong for a windowed book whose ids
    // never had one, and a highlight whose id gains a prefix the chapter does not
    // have matches no chapter: saved, synced, and never drawn.
    const bare = id.replace(/^xhtml:/, '');
    const sections = this.doc?.sections ?? [];
    const known =
      sections.find((section) => section.id === id) ??
      sections.find((section) => section.id.replace(/^xhtml:/, '') === bare);
    if (known) return known.id;
    if (!this.content && this.book?.format === 'epub') return id.replace(/^xhtml:/, '');
    if (this.content && this.book?.format === 'epub' && !id.startsWith('xhtml:')) return 'xhtml:' + id;
    return id;
  }
  private compatibleLocator(locator: string): string {
    const match = /^r1:([^:]+):(.+)$/.exec(locator);
    return match ? 'r1:' + match[1] + ':' + this.localSectionId(match[2]!) : locator;
  }

  private async navigateTool(target: TextAnchor | string): Promise<void> {
    if (!this.view) throw new LocalizedError(() => t('reader.screen.closed'));
    // A hit in a PDF's pages lands on its page; the page is drawn, not text the anchor could mark.
    if (this.doc?.pdf && typeof target !== 'string') {
      await this.goToChapterRef(target.sectionId);
      return;
    }
    const locator = typeof target === 'string' ? /^r1:([^:]+):(.+)$/.exec(target) : null;
    const section = typeof target === 'string' ? (locator?.[2] ?? target) : target.sectionId;
    await this.goToChapterRef(section);
    if (typeof target === 'string') {
      if (!(await this.view.openLocator(this.compatibleLocator(target))))
        throw new LocalizedError(() => t('reader.screen.restoreFailed'));
      if (target === this.toolsReturn) this.toolsReturn = '';
    } else if (!this.view.showTextAnchor({ ...target, sectionId: this.localSectionId(target.sectionId) }))
      throw new LocalizedError(() => t('reader.screen.anchorMoved'));
    this.paintNotes();
  }

  private stopPreview(): void {
    this.previewRun?.abort();
    this.previewRun = null;
    this.preview?.dispose();
    this.preview = null;
  }

  private async previewSpeech(): Promise<string> {
    this.stopPreview();
    this.tts?.stop();
    const run = (this.previewRun = new AbortController());
    const requested = this.settings.ttsEngine;
    const available = this.speechAvailability();
    const kind = requested === 'auto' ? available.preferred : requested;
    if (!kind) throw new LocalizedError(() => t('reader.speech.noVoice'));
    if (kind === 'http') {
      try {
        await this.options.api.testSpeech(this.settings.ttsVoice, this.settings.ttsRate, { signal: run.signal });
      } catch (error) {
        const labels: Record<string, string> = {
          TTS_DISABLED: t('reader.speech.test.TTS_DISABLED'),
          TTS_AUTH: t('reader.speech.test.TTS_AUTH'),
          TTS_TIMEOUT: t('reader.speech.test.TTS_TIMEOUT'),
          TTS_EMPTY: t('reader.speech.test.TTS_EMPTY'),
          TTS_CONTENT: t('reader.speech.test.TTS_CONTENT'),
          TTS_UPSTREAM: t('reader.speech.test.TTS_UPSTREAM'),
        };
        if (error instanceof ApiError) throw new Error(labels[error.code] ?? error.message);
        throw error;
      }
    }
    run.signal.throwIfAborted();
    let failure = '';
    const engine = createSpeechEngine({
      kind,
      baseUrl: this.options.api.baseUrl,
      accessToken: () => this.options.api.currentSession()?.accessToken ?? null,
      resourceToken: () => this.options.api.currentSession()?.resourceToken ?? null,
      prepareRequest: () => this.prepareSpeechRequest(),
      nativeBridge: this.options.speechBridge ?? null,
      onError: (message) => {
        failure = message;
        this.flashStatus(message, 6000);
      },
    });
    if (!engine) throw new LocalizedError(() => t('reader.speech.engineUnavailable'));
    this.preview = engine;
    engine.setRate(this.settings.ttsRate);
    engine.setPitch(this.settings.ttsPitch);
    engine.setVolume(this.settings.ttsVolume);
    engine.setVoice(this.settings.ttsVoice);
    engine.loadQueue = async (from) => ({
      chunks: from ? [] : [{ text: t('reader.speech.sample'), node: null, start: 0, blockIndex: 0 }],
      startIndex: 0,
    });
    await engine.play(0);
    if (failure) throw new Error(failure);
    return t('reader.speech.previewStarted', { engine: SPEECH_ENGINE_LABELS[kind] });
  }

  // ---- loading ----

  private async loadManifest(book: Book): Promise<Manifest> {
    try {
      const received = await this.options.api.manifest(book.id);
      const manifest = { ...received, book: received.book ?? book };
      await this.publicationCache.putManifest(book.id, manifest).catch(() => undefined);
      return manifest;
    } catch (error) {
      // Authentication failures must never be hidden behind cached content.
      if (error instanceof ApiError && !error.isConnectivity && error.kind !== 'server') throw error;
      const cached = await this.publicationCache.manifest(book.id);
      if (cached) return cached;
      throw error;
    }
  }

  private async sourceAction(action: () => Promise<void>): Promise<void> {
    if (this.chrome.switching || this.chrome.refreshing || this.chrome.refreshingChapter || this.navigating) return;
    const token = this.loadingToken;
    this.patch({ switching: true });
    try {
      await action();
    } catch (error) {
      if (token !== this.loadingToken) return;
      if (error instanceof ApiError && error.isAuthFailure) this.options.onSignedOut();
      else this.flashStatus(error instanceof Error ? formatApiError(error) : t('reader.screen.switchFailed'), 5000);
    } finally {
      if (token === this.loadingToken) this.patch({ switching: false });
    }
  }
  private closeAlternatives(): void {
    this.qualityRun?.abort();
    this.qualityRun = null;
    this.alternativeEpoch++;
    this.alternativesRun?.abort();
    this.alternativesRun = null;
    this.patch({
      alternatives: null,
      alternativeChecks: {},
      alternativesSearching: false,
      alternativeChapters: undefined,
      alternativeChapter: '',
      alternativeQuality: null,
      alternativeQualityError: '',
      alternativeQualityBusy: false,
    });
  }
  private async loadAlternatives(_cursor?: string): Promise<void> {
    const book = this.book,
      token = this.loadingToken;
    if (!book) return;
    this.closeAlternatives();
    const run = new AbortController();
    this.alternativesRun = run;
    const sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    this.patch({ alternatives: { items: [] }, alternativesSearching: true, tocOpen: false, settingsOpen: false });
    try {
      for await (const page of this.options.api.alternatives(book.id, { sessionId }, { signal: run.signal })) {
        if (run.signal.aborted || token !== this.loadingToken) return;
        const items = new Map((this.chrome.alternatives?.items ?? []).map((entry) => [entry.ref, entry]));
        for (const entry of page.items) items.set(entry.ref, entry);
        const errors = new Map(
          [...(this.chrome.alternatives?.errors ?? []), ...(page.errors ?? [])].map((error) => [
            error.source + ':' + error.code,
            error,
          ]),
        );
        this.patch({ alternatives: { ...page, items: [...items.values()], errors: [...errors.values()] } });
      }
    } catch (error) {
      if (!run.signal.aborted && token === this.loadingToken) this.handleLoadError(error);
    } finally {
      if (this.alternativesRun === run) {
        this.alternativesRun = null;
        this.patch({ alternativesSearching: false });
      }
    }
  }
  private async refreshChapter(): Promise<void> {
    const book = this.book,
      content = this.content,
      token = this.loadingToken;
    const item = content?.items.find((value) => value.href === this.chrome.currentSectionId);
    if (
      !book ||
      !content ||
      !item ||
      this.chapterRefresh ||
      this.chrome.refreshing ||
      this.chrome.switching ||
      this.navigating
    )
      return;
    const run = new AbortController();
    this.chapterRefresh = run;
    this.patch({ refreshingChapter: true });
    this.setStatus('loading', t('reader.screen.reloadingChapter'));
    try {
      const blob = await this.options.api.refreshChapter(book.id, item.resourceRef ?? item.href, {
        signal: run.signal,
      });
      if (token !== this.loadingToken || run.signal.aborted) return;
      await this.publicationCache.putResource(book.id, renditionRef(item), new Uint8Array(await blob.arrayBuffer()));
      const toc = tocOf(content.items);
      const doc = createStagedDoc({
        kind: content.kind,
        content,
        toc,
        orderedByBook: true,
        loader: { read: (value) => this.readStagedSection(book, value) },
      });
      (doc as BookDoc & { staged?: unknown }).staged = doc;
      // Navigation remains possible during the network request; restore the current landing chapter.
      let parsed = parseLocator(this.view?.position().locator ?? '', doc);
      let index = Math.max(
        0,
        doc.sections.findIndex((section) => section.id === (parsed?.sectionId ?? item.href)),
      );
      while (true) {
        await doc.loadSection(index);
        if (token !== this.loadingToken || run.signal.aborted || this.content !== content) return;
        parsed = parseLocator(this.view?.position().locator ?? '', doc);
        const latest = Math.max(
          0,
          doc.sections.findIndex((section) => section.id === (parsed?.sectionId ?? item.href)),
        );
        if (latest === index) break;
        index = latest;
      }
      this.stopSpeech();
      await this.flushProgress();
      if (token !== this.loadingToken || run.signal.aborted) return;
      this.doc = doc;
      this.afterDocLoaded();
      await this.view?.open(index, parsed?.offset ?? 0);
      this.flashStatus(t('reader.screen.chapterUpdated'));
    } catch (error) {
      if (!run.signal.aborted && token === this.loadingToken) {
        if (error instanceof ApiError && error.isAuthFailure) this.options.onSignedOut();
        else this.flashStatus(t('reader.screen.chapterReloadFailed'), 4000);
      }
    } finally {
      if (this.chapterRefresh === run) {
        this.chapterRefresh = null;
        this.patch({ refreshingChapter: false });
      }
    }
  }
  private async previewAlternative(ref: string, title: string): Promise<void> {
    const book = this.book,
      token = this.loadingToken;
    if (!book) return;
    this.qualityRun?.abort();
    this.qualityRun = null;
    const epoch = ++this.alternativeEpoch;
    await this.sourceAction(async () => {
      const preview = await this.options.api.switchPreview(book.id, ref);
      if (token !== this.loadingToken) return;
      if (epoch !== this.alternativeEpoch) return;
      this.alternativeRef = ref;
      const label = this.chrome.toc.find((entry) => entry.id === this.chrome.currentSectionId)?.label;
      const matching = preview.chapters.filter((chapter) => chapter.title === label);
      this.patch({
        alternativeChapters: preview.chapters,
        alternativeTitle: title,
        alternativeLatest: preview.latestChapter ?? '',
        alternativeQuality: null,
        alternativeQualityError: '',
        alternativeQualityBusy: false,
        alternativeChapter: matching.length === 1 ? matching[0]!.id : '',
      });
    });
  }
  private async checkAlternative(): Promise<void> {
    const book = this.book,
      ref = this.alternativeRef,
      chapter = this.chrome.alternativeChapter;
    if (!book || !ref || !chapter) return;
    this.qualityRun?.abort();
    const run = (this.qualityRun = new AbortController());
    this.patch({ alternativeQuality: null, alternativeQualityError: '', alternativeQualityBusy: true });
    try {
      const quality = await this.options.api.switchQuality(book.id, ref, chapter, { signal: run.signal });
      if (!run.signal.aborted && this.qualityRun === run)
        this.patch({
          alternativeQuality: quality,
          alternativeLatest: quality.latestChapter,
          alternativeChecks: { ...this.chrome.alternativeChecks, [ref]: { quality, chapter: quality.title } },
        });
    } catch (error) {
      if (!run.signal.aborted && this.qualityRun === run) {
        if (error instanceof ApiError && error.isAuthFailure) this.options.onSignedOut();
        else {
          const message = error instanceof Error ? formatApiError(error) : t('reader.screen.chapterFetchFailed');
          const title = this.chrome.alternativeChapters?.find((item) => item.id === chapter)?.title ?? chapter;
          this.patch({
            alternativeQualityError: message,
            alternativeChecks: { ...this.chrome.alternativeChecks, [ref]: { error: message, chapter: title } },
          });
        }
      }
    } finally {
      if (this.qualityRun === run) {
        this.qualityRun = null;
        this.patch({ alternativeQualityBusy: false });
      }
    }
  }
  private async switchSource(): Promise<void> {
    const book = this.book,
      previous = this.manifest,
      token = this.loadingToken;
    if (!book || !previous || !this.alternativeRef || !this.chrome.alternativeChapter) return;
    await this.sourceAction(async () => {
      await this.flushProgress();
      if (token !== this.loadingToken) return;
      const result = await this.options.api.switchSource(
        book.id,
        this.alternativeRef,
        this.chrome.alternativeChapter!,
        String(this.content?.revision ?? previous.content?.revision ?? previous.revision),
      );
      if (token !== this.loadingToken) return;
      const content = result.content,
        toc = tocOf(content.items);
      const doc = createStagedDoc({
        kind: content.kind,
        content,
        toc,
        orderedByBook: true,
        loader: { read: (item) => this.readStagedSection(book, item) },
      });
      (doc as BookDoc & { staged?: unknown }).staged = doc;
      const index = doc.sections.findIndex((section) => section.id === result.href);
      if (index < 0) throw new LocalizedError(() => t('reader.screen.chapterMissingInToc'));
      await doc.loadSection(index);
      if (token !== this.loadingToken) return;
      this.stopSpeech();
      this.pendingPosition = null;
      if (this.progressTimer) clearTimeout(this.progressTimer);
      this.manifest = { ...previous, ...content, content };
      this.content = content;
      this.doc = doc;
      void this.publicationCache.putManifest(book.id, this.manifest).catch(() => undefined);
      this.closeAlternatives();
      this.patch({ toc, alternatives: null, alternativeChapters: undefined, tocOpen: false });
      this.afterDocLoaded();
      await this.view?.open(index, 0);
      this.onPosition(this.view?.position() ?? null);
      await this.flushProgress();
      this.flashStatus(t('reader.screen.switched'), 4000);
    });
  }

  private async refreshPublication(): Promise<void> {
    const book = this.book;
    const previousManifest = this.manifest;
    if (
      !book ||
      book.format !== 'chapters' ||
      !previousManifest ||
      this.chrome.refreshing ||
      this.chrome.switching ||
      this.navigating
    )
      return;
    const token = this.loadingToken;
    const previousHrefs = new Set(previousManifest.content?.items.map((item) => item.href));
    this.patch({ refreshing: true });
    this.setStatus('loading', t('reader.screen.refreshingToc'));
    try {
      const content = await this.options.api.refreshPublication(book.id);
      if (token !== this.loadingToken) return;
      const toc = tocOf(content.items);
      const doc = createStagedDoc({
        kind: content.kind,
        content,
        toc,
        orderedByBook: true,
        loader: { read: (item) => this.readStagedSection(book, item) },
      });
      (doc as BookDoc & { staged?: unknown }).staged = doc;
      let locator = this.view?.position().locator ?? '';
      let parsed = locator ? parseLocator(locator, doc) : null;
      let index = parsed ? doc.sections.findIndex((section) => section.id === parsed?.sectionId) : 0;
      // Fetch the landing chapter before replacing the current view. A failed
      // refresh or an unavailable new resource must leave the old page readable.
      while (doc.sections.length) {
        await doc.loadSection(index);
        if (token !== this.loadingToken) return;
        // The reader may keep scrolling while the source is being refreshed,
        // or a chapter request started before refresh may finish meanwhile.
        locator = this.view?.position().locator ?? '';
        const latest = locator ? parseLocator(locator, doc) : null;
        const latestIndex = latest ? doc.sections.findIndex((section) => section.id === latest.sectionId) : 0;
        parsed = latest;
        if (index === latestIndex) break;
        index = latestIndex;
      }
      const manifest: Manifest = { ...previousManifest, ...content, content };
      if (token !== this.loadingToken) return;
      this.stopSpeech();
      await this.flushProgress();
      if (token !== this.loadingToken) return;
      this.manifest = manifest;
      this.content = content;
      this.doc = doc;
      void this.publicationCache.putManifest(book.id, manifest).catch(() => undefined);
      this.patch({ toc });
      this.afterDocLoaded();
      await this.view?.open(index, parsed?.offset ?? 0);
      const added = content.items.filter((item) => !previousHrefs.has(item.href)).length;
      this.flashStatus(
        locator && !parsed
          ? t('reader.screen.tocUpdatedRemoved')
          : added > 0
            ? t('reader.screen.tocUpdatedAdded', { count: added })
            : t('reader.screen.tocUpdatedNone'),
        3200,
      );
    } catch (error) {
      if (token !== this.loadingToken) return;
      if (error instanceof ApiError && error.isAuthFailure) this.options.onSignedOut();
      else this.flashStatus(t('reader.screen.tocRefreshFailed'), 3200);
    } finally {
      if (token === this.loadingToken) this.patch({ refreshing: false });
    }
  }

  private async fetchBookBytes(book: Book, manifest: Manifest): Promise<Uint8Array> {
    // Offline first, always. A cached book must open with no network at all —
    // that is the whole point of the按书粒度 download.
    const cached = await this.publicationCache.resource(book.id, OFFLINE_FILE);
    if (cached && cached.byteLength > 0) {
      // Refresh in the background only when the file has not been superseded.
      // Book bytes are immutable per hash, so this is genuinely optional.
      return cached;
    }
    const bytes = await this.options.api.bookBytes(book.id);
    await this.publicationCache.putResource(book.id, OFFLINE_FILE, bytes).catch(() => undefined);
    void manifest;
    return bytes;
  }

  private async loadDoc(book: Book, manifest: Manifest, bytes: Uint8Array): Promise<LoadedBook> {
    const primary = manifest.files.find((file) => file.missing === 0) ?? manifest.files[0];
    const fileName = primary?.rel_path?.split('/').pop() ?? book.title;
    const extension = extensionOf(fileName).toLowerCase();

    // A comic stored as a folder of images has no single file to stream, so the
    // manifest's file list *is* the book. Detect it before dispatching, because
    // the format layer needs the page list rather than the bytes.
    const imageFiles = manifest.files.filter((file) => file.missing === 0 && isImagePath(file.rel_path));
    if (imageFiles.length > 1 && !['epub', 'pdf', 'cbz', 'txt'].includes(extension)) {
      return loadBook(
        { bytes, fileName, bookId: book.id },
        {
          fileName,
          comicPages: imageFiles.map((file) => file.rel_path),
          resolvePage: (path) => this.fetchResourceBytes(book, path),
        },
      );
    }

    return loadBook(
      { bytes, fileName, bookId: book.id },
      {
        fileName,
        ...(this.settings.txtEncoding ? { encoding: this.settings.txtEncoding } : {}),
        ...(this.overrides.headingPrefix ? { headingPrefix: this.overrides.headingPrefix } : {}),
      },
    );
  }

  /**
   * Fetches one page of a directory comic.
   *
   * Each page is cached individually, so a partially read comic is still
   * partially readable offline, and re-opening it does not re-download pages
   * the reader has already seen.
   */
  private async fetchResourceBytes(book: Book, relPath: string): Promise<Uint8Array> {
    const key = `page:${book.id}:${relPath}`;
    const cached = await this.options.platform.blobs.get(key);
    if (cached) return cached;
    const response = await this.options.platform.transport.send({
      url: `/api/v1/books/${encodeURIComponent(book.id)}/file?path=${encodeURIComponent(relPath)}`,
      method: 'GET',
      headers: await this.authHeaders(),
      binary: true,
    });
    const bytes = response.bytes ?? new Uint8Array();
    await this.options.platform.blobs.put(key, bytes);
    return bytes;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const session = this.options.api.currentSession();
    return session ? { authorization: `Bearer ${session.accessToken}`, accept: '*/*' } : { accept: '*/*' };
  }

  /** Publishes what the chrome needs to know about the book that just loaded. */
  private afterDocLoaded(): void {
    if (this.book) this.readingTime.start(this.book.id);
    this.patch({
      layout: this.doc?.layout ?? 'reflowable',
      format: this.doc?.format ?? '',
      // The window's own length is a page count for the first window and a
      // chapter count for the rest; `chapterCount` is corrected from the whole
      // book's total below, which is what the server reports and the window does
      // not.
      chapterCount: this.chapterCount,
    });
    this.buildView();
    void this.renderToc();
  }

  private prepareSpeechRequest(): Promise<void> | void {
    const session = this.options.api.currentSession();
    if (
      session &&
      Math.min(session.accessTokenExpiresAt, session.resourceTokenExpiresAt ?? Infinity) <= Date.now() + 5 * 60_000
    ) {
      return this.options.api.renewSessionIfNeeded();
    }
  }

  /**
   * Builds the view, the gestures and the key bindings against the stage.
   *
   * All of it is imperative by nature: a `ReaderView` owns a shadow root it
   * measures, `attachGestures` owns touch tracking, and neither has any markup
   * for a diff to describe.
   */
  private buildView(): void {
    this.bilingualRun?.abort();
    const loadingToken = this.loadingToken;
    const epoch = ++this.viewEpoch;
    this.detachGestures?.();
    for (const off of this.viewListeners) off();
    this.viewListeners.length = 0;
    this.view?.dispose();
    if (!this.doc) return;
    const doc = this.doc;
    const signAssetUrl = makeAssetSigner({
      baseUrl: this.options.api.baseUrl,
      accessToken: () => this.options.api.currentSession()?.accessToken ?? null,
      resourceToken: () => this.options.api.currentSession()?.resourceToken ?? null,
    });
    this.view = new ReaderView({
      onSelection: (anchor, rect) => {
        if (
          epoch !== this.viewEpoch ||
          this.toolsOpen ||
          this.annotation?.note ||
          this.element.querySelector('dialog[open]')
        )
          return;
        if (anchor && rect && anchor.quote.trim()) {
          this.annotation = { anchor, rect };
          this.patch({});
        } else if (this.annotation) {
          this.annotation = null;
          this.patch({});
        }
      },
      onAnnotation: (id, rect) => {
        if (epoch !== this.viewEpoch || !this.book || this.toolsOpen) return;
        const note = this.options.offline.notesFor(this.book.id).find((note) => note.id === id);
        const anchor = note && decodeAnchor(note.locator);
        if (note && anchor) {
          this.view?.clearSelection();
          this.annotation = { anchor, rect, note };
          this.patch({});
        }
      },
      onGlossary: (key) => {
        if (epoch !== this.viewEpoch || !this.book || this.toolsOpen) return;
        if (this.glossaryEntries.has(key)) {
          this.view?.clearSelection();
          this.activeGlossaryKey = key;
          this.patch({});
        }
      },
      transformText: (root, sectionId) => {
        applyCorrections(root, sectionId, this.overrides);
        void this.pdfRegions?.paint(root);
      },
      container: this.stage,
      doc,
      ...(this.options.pageHost ? { pageHost: this.options.pageHost } : {}),
      ...(signAssetUrl ? { signAssetUrl } : {}),
      onPositionChange: (position) => {
        if (epoch === this.viewEpoch) this.onPosition(position);
      },
      // A book's own table-of-contents page is a chapter like any other, and its
      // links are the same destination the 目录 panel offers. Routing them through
      // `goToChapterRef` rather than through the browser is what makes a tap on
      // "第三章" a chapter change — window fetch included — instead of a download of
      // another chapter's document.
      onChapterLink: (ref) => {
        if (epoch !== this.viewEpoch) return false;
        void this.goToChapterRef(ref);
        return true;
      },
      onNoteLink: (link) => epoch === this.viewEpoch && this.previewNote(link.ref, link.fragment),
      onChapterChange: (index, section) => {
        if (epoch !== this.viewEpoch) return;
        this.annotation = null;
        // One patch, and `syncTocPosition` folds its own correction into the same
        // one rather than issuing a second. A chapter change is the one moment
        // several pieces of chrome move together (label, section, progress, the
        // contents highlight), and publishing them separately means the diff runs
        // — and the sync status line repaints — once per field.
        this.patch({ chapterLabel: section.label, currentSectionId: section.id });
        this.syncTocPosition();
        if (loadingToken === this.loadingToken) void this.translateChapter();
        // The previous chapter's sentence nodes are gone the moment this fires,
        // so the engine is holding a queue that can never be spoken. It is told
        // to refill from the new chapter rather than left to speak into the void:
        // that is what makes the highlight follow the voice across a boundary
        // instead of stopping dead while the toolbar still says "playing".
        if (this.tts?.active && index !== this.spokenSectionIndex) {
          this.spokenSectionIndex = index;
          if (this.tts.kind === 'http') {
            this.stopSpeech();
            queueMicrotask(() => {
              if (epoch === this.viewEpoch && this.view?.currentSectionIndex() === index) {
                void this.speakFromReaderPosition();
              }
            });
          } else {
            void this.tts.jump(0);
          }
        }
      },
    });
    this.view.applySettings(this.viewSettings());
    this.view.setBilingualCss(this.settings.bilingualCss);

    if (doc.layout === 'reflowable') {
      // On the *scroll container*, which is the host element and not the stage
      // around it. A `scroll` event does not bubble, so a listener on the stage
      // sees nothing at all: the reading position never advanced past the first
      // screen, the footer's page counter stayed at 1, and — because a position
      // change is also what schedules the progress write — a reader could scroll
      // through a whole chapter and have the app believe they never moved.
      this.viewListeners.push(
        addDebouncedListener(
          this.view.elementHost,
          'scroll',
          () => this.onPosition(this.view?.position() ?? null),
          250,
        ),
      );
      this.viewListeners.push(
        bindChapterPull(
          this.view.elementHost,
          () => this.settings.mode !== 'paged',
          (direction) => void this.turnPage(direction),
        ),
      );
    }

    // Paged mode moves the page with the finger: a drag starts once the finger has
    // clearly gone sideways, and the release decides between turning and springing
    // back (see ReaderView.beginDrag). Mouse drags stay text selection.
    let following = false;
    this.detachGestures = attachGestures(this.stage, {
      onTapZone: (column, row) => this.onTapZone(column, row),
      onSwipe: (direction) => {
        // Swiping is only a page turn in fixed layout or paged mode. In scroll
        // mode a horizontal swipe has no meaning and hijacking it would fight
        // the reader's own scrolling.
        if (doc.layout !== 'fixed' && this.settings.mode !== 'paged') return;
        // Right-to-left (a manga) is read by swiping the other way.
        const rtl = this.isRtl();
        if (direction === (rtl ? 'right' : 'left')) void this.turnPage('next');
        else if (direction === (rtl ? 'left' : 'right')) void this.turnPage('previous');
      },
      onDragDelta: (deltaX, deltaY, pointerType) => {
        const view = this.view;
        if (!view) return;
        if (!following) {
          if (pointerType === 'mouse' || Math.abs(deltaX) <= 12 || Math.abs(deltaX) <= Math.abs(deltaY)) return;
          if (this.chrome.refreshing || hasTextSelection(this.stage) || !view.beginDrag()) return;
          following = true;
        }
        view.dragTo(deltaX);
      },
      onRelease: (deltaX, _deltaY, duration) => {
        if (!following) return false;
        following = false;
        // A flick turns as a swipe always has; a slow drag turns once it has carried
        // the page a third of the way, which is where the next page is mostly in view.
        const turn = (Math.abs(deltaX) >= 48 && duration < 800) || Math.abs(deltaX) > this.stage.clientWidth * 0.3;
        const forward = this.isRtl() ? deltaX > 0 : deltaX < 0;
        void this.finishDrag(turn ? (forward ? 'next' : 'previous') : null);
        return true;
      },
      // On a comic a tap turns the page, so its page is opened as a picture by a
      // long press; everywhere else a long press brings the bars back.
      onLongPress: () => {
        if (!this.openPagePicture()) this.setChromeVisible(true);
      },
      // A tap on a picture opens it, with the rest of the chapter's pictures behind it.
      onTapTarget: (path) => {
        const pictures = this.view?.picturesAt(path);
        if (!pictures) return false;
        this.annotation = null;
        this.viewer = pictures;
        this.patch({});
        return true;
      },
      hasSelection: () => hasTextSelection(this.stage),
    });

    // Hardware keys: a desktop keyboard and a Bluetooth page-turner. Space and
    // Shift+Space page as they do in every browser; S starts or pauses 朗读. The
    // arrows follow the reading direction, so in a right-to-left comic ← is forward.
    this.viewListeners.push(
      bindKeys(this.element, (key, shift) => {
        const rtl = this.isRtl();
        if (key === 'PageDown' || (key === ' ' && !shift) || key === (rtl ? 'ArrowLeft' : 'ArrowRight'))
          void this.turnPage('next');
        else if (key === 'PageUp' || (key === ' ' && shift) || key === (rtl ? 'ArrowRight' : 'ArrowLeft'))
          void this.turnPage('previous');
        else if (key === 'Escape') this.setChromeVisible(false);
        // 专注模式 reads a paragraph at a time; outside it the arrows are not ours.
        else if (key === 'ArrowDown' || key === 'ArrowUp')
          return this.view?.focusStep(key === 'ArrowDown' ? 1 : -1) ?? false;
        else this.letterKey(key.toLowerCase());
        return false;
      }),
    );
  }

  /**
   * The reader's single-key commands (docs/ui.md §3.10).
   *
   * Each is something a button already does; the key only saves the reach for it.
   * `bindKeys` has already ruled out a modifier, a text field and an open sheet,
   * so a letter here is never somebody typing.
   */
  private letterKey(key: string): void {
    if (key === 's') this.toggleSpeech();
    else if (key === 't') {
      this.setChromeVisible(true);
      this.toggleToc();
    } else if (key === 'f') this.openTools();
    else if (key === 'b') void this.toggleBookmark();
    else if (key === '[') void this.goToChapter(-1);
    else if (key === ']') void this.goToChapter(1);
    else if (key === 'h' && this.annotation && !this.annotation.note) {
      // The selection toolbar's own 高亮, in the default colour.
      void this.saveAnnotation('highlight', '', '#ffd54f')
        .then(() => {
          this.annotation = null;
          this.annotationClosedAt = performance.now();
          this.view?.clearSelection();
          this.patch({});
        })
        .catch((error: unknown) =>
          this.flashStatus(error instanceof Error ? formatApiError(error) : t('reader.screen.highlightFailed'), 2600),
        );
    }
  }

  /** Whether forward is to the left: a comic set to 右→左, or a right-to-left book. */
  private isRtl(): boolean {
    return (this.doc?.layout === 'fixed' ? this.settings.comicDirection : this.doc?.direction) === 'rtl';
  }

  private viewSettings(): Partial<ViewSettings> {
    return {
      mode: this.settings.mode,
      fontScale: this.settings.fontScale,
      lineHeight: this.settings.lineHeight,
      theme: this.settings.theme,
      fit: this.settings.fit,
      direction: this.doc?.layout === 'fixed' ? this.settings.comicDirection : (this.doc?.direction ?? 'ltr'),
      fontFamily: this.settings.fontFamily,
      pageMargin: this.settings.pageMargin,
      textAlign: this.settings.textAlign,
      brightness: this.settings.brightness,
      pageAnimation: this.settings.pageAnimation,
      focus: this.settings.focus,
      tapZone: this.settings.tapZone,
      txtIndent: this.settings.txtIndent,
      txtParagraphGap: this.settings.txtParagraphGap,
    };
  }

  /**
   * A page turn with the animation and the spoken-position bookkeeping.
   *
   * Every page turn in this screen goes through here. That is not tidiness: the
   * TTS engine anchors itself to a DOM node in the chapter that is on screen, so
   * a turn that bypassed this method would leave the engine speaking from a
   * detached node, which sounds exactly like the reader being ignored.
   */
  /** Ends a followed drag: the page glides on, springs back, or crosses the chapter. */
  private async finishDrag(direction: 'next' | 'previous' | null): Promise<void> {
    const view = this.view;
    if (!view) return;
    if (view.endDrag(direction)) this.pendingSpeechAnchor = null;
    else if (direction) await this.turnPage(direction);
  }

  private async turnPage(direction: 'next' | 'previous'): Promise<void> {
    if (this.chrome.refreshing) return;
    const view = this.view;
    if (!view) return;
    let moved: boolean;
    try {
      moved = direction === 'next' ? await view.next() : await view.previous();
    } catch (error) {
      this.handleLoadError(error);
      return;
    }
    if (!moved) {
      this.flashStatus(direction === 'next' ? t('reader.screen.lastPage') : t('reader.screen.firstPage'));
      return;
    }
    view.animatePage(direction);
    this.pendingSpeechAnchor = null;
  }

  /**
   * Tap zones, in priority order.
   *
   * The order is the whole content of this method, and getting it wrong is the
   * difference between a reader and a puzzle:
   *
   *   1. **A panel that is open owns the tap.** The contents and settings panels
   *      are half-screen sheets over the text; a tap in the strip of text still
   *      visible beside one is a tap on the panel's backdrop, and turning the page
   *      behind an open panel is the bug the reader reports as "翻页和设置抢事件".
   *      The gesture layer cannot enforce this — it sees the stage, and the panel
   *      is a sibling — so it is enforced here.
   *   2. **What the cell means is the reader's 点击区域 grid** (`tap-zones.ts`),
   *      by default 左/右 = 翻页, 中 = 显隐工具栏 — one meaning per cell. The grid
   *      describes a left-to-right book and is mirrored for a right-to-left one.
   *   3. **菜单 toggles the chrome, in both directions; nothing else reveals it.**
   *
   * The third rule is the one that changed, and the report behind it is the whole
   * of it: "在点击左右两边时只需要翻页、不需要显示工具栏，只有在中间点击时才需要切换
   * 工具栏显隐". The outer thirds used to page-turn *and* force the chrome back on
   * whenever it was hidden, on the reasoning that a hidden bar leaves the reader no
   * other way back. The reasoning was sound and the result fights the gesture: a
   * reader who tapped the right third to go forward got the next page *and* a
   * toolbar across the text they had just turned to, so the immersive state was
   * impossible to stay in — every page turn undid it. And the reader who *did* want
   * the toolbar back had a dedicated, discoverable way to ask for it: a 菜单 cell,
   * of which the grid always keeps at least one.
   *
   * One step further, by request ("点击翻页时自动隐藏工具栏"): a page or chapter turn
   * *hides* a toolbar that is showing. A reader who turns the page has gone back to
   * reading, and the bars would otherwise sit over the page they just turned to.
   * Hiding never moves the text — the bars float over a constant page (see
   * `.reader-screen` in reader.css) — so this costs no reflow. 无操作 does nothing
   * at all, including hiding the bars.
   */
  private onTapZone(column: number, row: number): void {
    if (this.chrome.tocOpen || this.chrome.settingsOpen) return;
    // The tap that dismissed a note card (it closes on pointerdown) is spent on that:
    // it must not also turn the page or toggle the bars (ui.md §3.8).
    if (performance.now() - this.annotationClosedAt < 600) return;

    const action = tapActionAt(this.settings.tapZones, column, row, this.isRtl());
    if (action === 'none') return;
    if (action === 'menu') {
      this.setChromeVisible(!this.chromeVisible);
      return;
    }
    if (this.chromeVisible) this.setChromeVisible(false);
    if (action === 'next' || action === 'previous') void this.turnPage(action);
    else void this.goToChapter(action === 'next-chapter' ? 1 : -1);
  }

  private async restorePosition(book: Book, token: number): Promise<void> {
    let latest = await this.options.offline.getProgress(book.id);
    let fromElsewhere = false;
    try {
      const remote = await this.options.api.getProgress(book.id, { signal: AbortSignal.timeout(5000) });
      // A newer offline edit wins; a stale device must not reopen its old page
      // and immediately publish it as a new reading action.
      const local = await this.options.offline.getProgress(book.id);
      latest = local ?? latest;
      if (remote?.locator && (!latest || remote.updatedAt > latest.updatedAt)) {
        // This device had its own position and the server's is newer: the page about
        // to open is not where this device left off, which is worth saying outright.
        fromElsewhere = latest !== null && latest !== undefined && remote.locator !== latest.locator;
        latest = remote;
      }
    } catch (err) {
      if (err instanceof ApiError && err.isAuthFailure) this.options.onSignedOut();
    }
    const locator = latest?.locator ?? '';

    if (token !== this.loadingToken) return;
    if (locator && this.view) {
      const match = /^r1:([^:]+):(.+)$/.exec(this.compatibleLocator(locator));
      if (match && this.view.indexOfSection(match[2]!) < 0 && this.content) await this.goToChapterRef(match[2]!);
      const restored = await this.view.openLocator(this.compatibleLocator(locator));
      if (restored) {
        this.flashStatus(
          fromElsewhere ? t('reader.screen.restoredElsewhere') : t('reader.screen.restored'),
          fromElsewhere ? 4000 : 2400,
        );
        return;
      }
      // A locator that cannot be resolved means the book changed on disk under
      // the reader's feet. Say so rather than jumping to page one silently.
      this.flashStatus(t('reader.screen.positionLost'), 3200);
    }
    await this.view?.open(0, 0);
  }

  // ---- position and progress ----

  /**
   * Publishes a new reading position to the chrome, once.
   *
   * **One** patch, not one per field. The old version called `patch()` up to three
   * times per position — once for the numbers, once for the chapter label, once for
   * the current section — and `patch` re-renders the whole chrome tree. A scroll
   * produces a position per frame (the view throttles nothing; the debounce is
   * below), so a reader dragging a finger down a chapter was re-rendering the
   * topbar, the footer and both panels sixty times a second *three times over*.
   * On a phone that is the difference between a smooth flick and a stutter, and it
   * is also what made the status line flicker: every one of those renders walked
   * the sync state machine's status text.
   *
   * The fields are merged into one object so the diff sees them arrive together,
   * which is also what makes the three of them consistent with each other — they
   * come from a single `position()` call and must not be published from three.
   *
   * Nothing here writes to the network. The position is held in `pendingPosition`
   * and the *write* is debounced below, because a scroll is a gesture in progress
   * rather than a sequence of decisions to persist.
   */
  /**
   * Reads 阅读记录 for 书籍信息. The position on screen is pushed first, so the list
   * already holds where the reader is now and that entry can be marked 当前.
   */
  private async loadHistory(): Promise<void> {
    const book = this.book;
    if (!book || typeof this.options.api.progressHistory !== 'function') return;
    this.patch({ historyState: 'loading' });
    try {
      await this.flushProgress().catch(() => undefined);
      if (typeof this.options.sync.flush === 'function') await this.options.sync.flush();
      const history = await this.options.api.progressHistory(book.id);
      if (this.disposed || this.book !== book) return;
      this.patch({ historyState: 'ready', history, historyCurrent: this.view?.position()?.locator ?? '' });
    } catch (error) {
      if (this.disposed || this.book !== book) return;
      if (error instanceof ApiError && error.isAuthFailure) {
        this.options.onSignedOut();
        return;
      }
      this.patch({ historyState: error instanceof ApiError && error.isConnectivity ? 'offline' : 'error' });
    }
  }

  /**
   * Goes to the place the book was opened for. It runs after the saved position is
   * restored, so a place that can no longer be found leaves the reader where they
   * were, with the reason, rather than on the first page.
   */
  private async openRequested(at: string, token: number): Promise<void> {
    if (!at || token !== this.loadingToken || !this.view) return;
    // A page of a PDF: where the reader was when switching between pages and text.
    if (at.startsWith('pdf-page:')) {
      const ref = await this.pdfPageRef(Number(at.slice('pdf-page:'.length))).catch(() => null);
      if (ref && token === this.loadingToken) await this.goToChapterRef(ref);
      return;
    }
    try {
      await this.navigateTool(decodeAnchor(at) ?? at);
      this.flashStatus(t('reader.screen.jumpedToNote'), 1800);
    } catch (error) {
      if (token !== this.loadingToken) return;
      this.flashStatus(error instanceof Error ? formatApiError(error) : t('reader.screen.noteNotFound'), 4000);
    }
  }

  /**
   * Switches how this PDF is read — its pages (`pdfjs`) or its text as chapters
   * (`enhanced`) — for this reader and this book, and re-opens it on the same page.
   */
  private async switchPdfMode(mode: 'pdfjs' | 'enhanced'): Promise<void> {
    const book = this.book;
    if (!book || book.format !== 'pdf' || this.chrome.pdfMode === mode || this.chrome.pdfModeBusy) return;
    const page = this.currentPdfPage() ?? 1;
    this.patch({ pdfModeBusy: true });
    try {
      await this.options.api.setViewMode(book.id, mode);
    } catch (error) {
      this.patch({ pdfModeBusy: false });
      if (error instanceof ApiError && error.isAuthFailure) this.options.onSignedOut();
      else this.flashStatus(error instanceof Error ? formatApiError(error) : t('reader.screen.modeSwitchFailed'), 4000);
      return;
    }
    await this.flushProgress().catch(() => undefined);
    this.patch({ pdfModeBusy: false, settingsOpen: false });
    const opening = this.open(book, `pdf-page:${page}`);
    // The first time a PDF is read as text the server has to read all of it.
    if (mode === 'enhanced') this.setStatus('loading', t('reader.screen.pdfPreparing'));
    await opening;
    if (this.book === book && this.chrome.statusState !== 'error')
      this.flashStatus(
        mode === 'enhanced'
          ? contentNotice(this.manifest?.content) || t('reader.screen.pdfEnhanced')
          : t('reader.screen.pdfPages'),
        3000,
      );
  }

  /** The PDF page the reader is on: the section itself as pages, estimated within a chapter as text. */
  private currentPdfPage(): number | null {
    const position = this.view?.position();
    if (!position) return null;
    const page = pdfPageOf(position.sectionId);
    if (page !== null) return page;
    const items = this.content?.items ?? [];
    const index = items.findIndex((item) => item.href === position.sectionId);
    const start = items[index]?.page;
    if (start === undefined) return null;
    const next = items[index + 1]?.page ?? start;
    return start + Math.floor(Math.max(0, Math.min(1, position.within)) * Math.max(0, next - start));
  }

  /** Where a PDF page is in the current reading: its section as pages, or the chapter it falls in as text. */
  private async pdfPageRef(page: number): Promise<string | null> {
    if (!Number.isInteger(page) || page < 1) return null;
    if (this.doc?.pdf) return pdfSectionId(Math.min(page, this.doc.sections.length));
    const content = this.content,
      book = this.book;
    if (!content || !book) return null;
    let best: { href: string; page: number } | null = null;
    for (let group = 0; group < Math.max(1, content.groups.length); group += 1) {
      const window = group === (content.group ?? 0) ? content : await this.readWindow(book.id, group);
      for (const item of window.items) {
        if (item.page === undefined) continue;
        if (item.page > page) return best ? `${best.href}#pdf-page-${page}` : null;
        best = { href: item.href, page: item.page };
      }
    }
    return best ? `${best.href}#pdf-page-${page}` : null;
  }

  /** Goes back to a place from 阅读记录; that place then becomes the saved position. */
  private async restoreHistory(locator: string): Promise<void> {
    this.patch({ bookInfoOpen: false });
    try {
      await this.navigateTool(locator);
      this.onPosition(this.view?.position() ?? null);
      await this.flushProgress();
      this.flashStatus(t('reader.screen.historyRestored'), 1800);
    } catch (error) {
      this.setStatus('error', error instanceof Error ? formatApiError(error) : t('reader.screen.historyFailed'));
    }
  }

  /** Bookmarks at this exact reading position — the same test 阅读工具 uses for 已加书签. */
  private bookmarksHere(locator: string | undefined): Note[] {
    if (!this.book || !locator) return [];
    return this.options.offline
      .notesFor(this.book.id)
      .filter((note) => note.type === 'bookmark' && note.locator === locator);
  }

  /**
   * One press from the top bar, where it used to take four (toolbar → 工具 → 笔记 →
   * 加书签), and the same button shows whether this page already has one.
   */
  private async toggleBookmark(): Promise<void> {
    const book = this.book,
      locator = this.view?.position()?.locator;
    if (!book || !locator) return;
    const here = this.bookmarksHere(locator);
    if (here.length) {
      for (const note of here) await this.options.offline.deleteNote(note.id);
      this.flashStatus(t('reader.screen.bookmarkRemoved'), 1800);
    } else {
      await this.options.offline.upsertNotes([
        {
          id: newId(),
          bookId: book.id,
          type: 'bookmark',
          locator,
          text: book.title,
          comment: '',
          color: '',
          chapterTitle: this.view?.position()?.chapterTitle ?? '',
          updatedAt: Date.now(),
        },
      ]);
      this.flashStatus(t('reader.screen.bookmarkAdded'), 1800);
    }
    this.options.sync.schedule();
    this.patch({ bookmarked: !here.length });
  }

  private onPosition(position: Position | null): void {
    if (!position || !this.book) return;
    this.readingTime.activity();
    this.paintNotes();

    const title = position.chapterTitle;
    const sectionId = position.sectionId;
    const chapterMoved = sectionId !== this.chrome.currentSectionId;
    if (chapterMoved) void this.refreshGlossary();
    this.patch({
      bookmarked: this.bookmarksHere(position.locator).length > 0,
      progress: position.percentage,
      pageInChapter: position.pageInChapter,
      chapterPages: position.chapterPages,
      chapterIndex: position.chapterPosition + 1,
      chapterStart: position.chapterStart + 1,
      chapterEnd: position.chapterEnd + 1,
      // Only overwrite the label when the position carries one: a chapter with no
      // title would otherwise blank the footer on every position update.
      ...(title ? { chapterLabel: title } : {}),
      ...(chapterMoved ? { currentSectionId: sectionId } : {}),
    });

    this.pendingPosition = position;
    this.recordSpeechAnchor();

    // Debounced, and *only* the write: a scroll produces a position per frame, and
    // each one would otherwise be a write to IndexedDB plus a network round trip.
    // 1.5s of stillness is the point at which the reader has decided where they are.
    if (this.progressTimer) clearTimeout(this.progressTimer);
    this.progressTimer = setTimeout(() => {
      void this.flushProgress().catch(() => undefined);
    }, 1500);
  }

  /**
   * Persists the pending position locally, then asks sync to catch up.
   *
   * The two halves are separated on purpose, and the separation is the fix for
   * "sync 调用太过频繁": `syncNow()` used to be called unconditionally, once per
   * flush, so a reader flipping through a book produced a POST *and* a GET every
   * 1.5 seconds for as long as they kept reading — even though the only thing that
   * had changed was one row, and even while a previous round trip was still in
   * flight. `SyncEngine.syncNow` folds concurrent calls together, but a *sequence*
   * of them one per flush is not concurrency, and that is what this was.
   *
   * `SyncEngine.schedule()` debounces the push across flushes and guarantees a
   * trailing one, so the last page turn of a session still reaches the server.
   */
  /** Awaited by the shell before background sync; also retains failed writes for retry. */
  async flushProgress(): Promise<void> {
    if (this.progressTimer) clearTimeout(this.progressTimer);
    this.progressTimer = null;
    const position = this.pendingPosition;
    const book = this.book;
    if (!position || !book) return this.progressWrite;
    this.pendingPosition = null;
    const now = Date.now();
    this.progressWrite = this.options.offline
      .setProgress({
        bookId: book.id,
        locator: position.locator,
        percentage: position.percentage,
        chapterTitle: position.chapterTitle,
        device: this.options.platform.deviceLabel,
        updatedAt: now,
      })
      .then(() => this.options.sync.schedule())
      .catch((error: unknown) => {
        if (this.book === book && !this.pendingPosition) this.pendingPosition = position;
        this.setStatus('error', t('reader.screen.progressSaveFailed'));
        throw error;
      });
    return this.progressWrite;
  }

  // ---- chrome ----

  private setChromeVisible(visible: boolean): void {
    if (!visible) this.closeAlternatives();
    this.chromeVisible = visible;
    this.element.dataset['chrome'] = visible ? 'visible' : 'hidden';
    this.patch({
      chromeVisible: visible,
      // Hiding the chrome closes the panels: a panel floating over a hidden
      // header is a panel the reader cannot dismiss.
      ...(visible ? {} : { tocOpen: false, settingsOpen: false }),
    });
  }

  private toggleToc(): void {
    this.closeAlternatives();
    const open = !this.chrome.tocOpen;
    this.patch({ tocOpen: open, settingsOpen: false });
  }

  private toggleSettings(tab: 'appearance' | 'behavior' | 'speech' = 'behavior'): void {
    this.closeAlternatives();
    const open = !this.chrome.settingsOpen || this.chrome.settingsTab !== tab;
    this.patch({ settingsOpen: open, settingsTab: tab, tocOpen: false });
    if (!open) return;
    // Re-read the voice list on every open: a Bluetooth headset paired while the
    // book was open adds a voice, and Chrome only reports it asynchronously.
    this.refreshVoices();
    // Administrators can change HTTP speech without restarting this reader.
    void this.probeHttpTts();
  }

  private refreshVoices(): void {
    const voices = this.tts?.snapshot.voices ?? [];
    this.voices = voices.map((voice) => ({ id: voice.id, name: voice.name, lang: voice.lang, default: voice.default }));
    this.patch({});
  }

  /**
   * Probes the server for an HTTP voice engine, once per screen.
   *
   * Not awaited by the settings panel: a probe against a NAS on a slow link must
   * not delay the panel opening. The reply rebuilds the engine row when it
   * arrives, which is why `ttsEngine` defaults to `auto` — the reader never has
   * to wait for the answer to start listening.
   */
  private async probeHttpTts(): Promise<void> {
    try {
      const capabilities = await this.options.api.ttsCapabilities();
      this.httpTtsAvailable = capabilities?.http === true;
      this.httpTtsTimeoutMs = (capabilities?.timeoutMs ?? 20000) + 5000;
    } catch {
      this.httpTtsAvailable = false;
    }
    // Re-rendered either way: the answer decides whether the engine picker
    // appears at all, and a panel built before the probe would be missing the row
    // that the reader is looking for. (The old code rebuilt only the speech group
    // by hand to avoid losing the panel's scroll position — a diff does that for
    // free, and the reader's scroll position survives because nothing is
    // replaced.)
    this.patch({});
  }

  /**
   * The contents panel.
   *
   * Fetched from `/toc` rather than read off the manifest, because the manifest
   * is windowed and a table of contents assembled from one window lists exactly
   * that window — a 1200-chapter book showed "第 1 章 – 第 40 章". The server
   * keeps the two apart on purpose (see docs/api.md); this is the client half of
   * that arrangement.
   *
   * A book whose TOC cannot be fetched falls back to the window's own labels,
   * which is worse but not useless, and never leaves the panel empty when the
   * book does have chapters.
   */
  private async renderToc(): Promise<void> {
    const book = this.book;
    if (!book) return;
    if (!this.content && this.doc) {
      this.patch({
        toc: this.doc.toc.map((entry) => ({
          ...entry,
          spine: this.doc!.sections.findIndex((section) => section.id === entry.id.split('#')[0]),
        })),
      });
      return;
    }
    // Fetched once per book. The panel is opened and closed constantly and the
    // TOC cannot change under a reader, so refetching it is a request per tap on
    // the ☰ button — which, on a NAS over a tunnel, is a visible pause before the
    // panel appears.
    if (this.chrome.toc.length > 0) return;

    let entries: ChromeTocEntry[] = [];
    if (book.format === 'chapters' && this.content) {
      entries = tocOf(this.content.items);
      this.patch({ toc: entries });
      return;
    }
    try {
      const toc = await this.options.api.toc(book.id);
      entries = toc.map((entry) => ({
        id: entry.href,
        label: entry.title,
        depth: entry.level,
        ...(entry.spine !== undefined ? { spine: entry.spine } : {}),
      }));
    } catch {
      entries = this.view?.chapterLabels() ?? [];
    }
    if (entries.length === 0) entries = this.view?.chapterLabels() ?? [];
    this.patch({ toc: entries });
  }

  /**
   * Marks the contents entry the reader is in, and points the window's own
   * labels at their whole-book position.
   *
   * The TOC and the loaded window carry different identifiers — one is the
   * server's chapter reference, the other the window's — so "which entry is
   * current" cannot be answered by comparing them, and `chapterLabels()` (built
   * from the window) has no `spine` at all. Both are resolved here, against the
   * loaded window, once per chapter change rather than once per entry in a
   * 1200-row list.
   */
  private syncTocPosition(): void {
    const view = this.view;
    const doc = this.doc;
    if (!view || !doc) return;
    const local = view.currentSectionIndex();
    const spine = view.windowIndexOfRef(view.sectionIdAt(local) ?? '') ?? local;
    const item = this.content?.items[local];
    // A window the client built itself (no manifest `content`) has no items to
    // read a reference off, and the section id is then the reference.
    const currentRef = item?.href ?? doc.sections[local]?.id ?? '';

    const toc = this.chrome.toc.map((entry) =>
      entry.spine === undefined && entry.id === currentRef ? { ...entry, spine } : entry,
    );
    if (toc.some((entry, index) => entry.spine !== this.chrome.toc[index]?.spine)) {
      this.patch({ toc });
      return;
    }
    if (currentRef !== this.chrome.currentSectionId) this.patch({ currentSectionId: currentRef });
  }

  /**
   * Jump to a contents entry, loading the window that holds it when necessary.
   *
   * A chapter inside the loaded window is a local index change; one outside it
   * means fetching that window first. Without the second half, tapping chapter
   * 900 of a 1200-chapter book does nothing at all, which is how a windowed
   * reader turns from fast into broken.
   *
   * Three things here were wrong and are the reason the 目录 felt dead:
   *
   *  - `openLocator` was awaited *after* being called for its boolean, so every
   *    tap rendered the chapter twice. On a large chapter that is two full
   *    document injections per tap, and the second one lands after the panel has
   *    closed, so the reader sees a flash and no movement.
   *  - The window fallback asked the *view* to swap windows through a method the
   *    document never had (see `adoptWindow`), so a jump outside the window was a
   *    silent no-op. It now goes through `view.loadWindow`, which owns the swap
   *    and the landing together.
   *  - The old code needed the TOC's `spine`, and a TOC entry without one (a
   *    comic whose chapter is a page, a format that only has items) returned
   *    without a word. It is derived from the loaded window's own `seq` instead.
   */
  private async goToChapterRef(ref: string): Promise<void> {
    const fragment = ref.includes('#') ? ref.slice(ref.indexOf('#') + 1) : '';
    const sectionRef = this.localSectionId(ref.split('#')[0]!);
    const view = this.view;
    if (!view || this.navigating || this.chrome.refreshing || this.chrome.switching) return;
    const book = this.book;
    if (!book) return;

    const local = view.indexOfSection(sectionRef);

    // The overwhelmingly common case: the chapter is one the window already
    // holds. No network, no window, no second render.
    if (local >= 0) {
      try {
        await view.open(local, 0);
        if (fragment) view.revealFragment(fragment);
        this.patch({ tocOpen: false });
      } catch (error) {
        this.handleLoadError(error);
      }
      return;
    }
    if (!this.content) return;

    this.navigating = true;
    this.patch({ navigating: true });
    this.setStatus('loading', t('reader.screen.jumping'));
    try {
      const spine = view.windowIndexOfRef(sectionRef) ?? this.tocSpineFor(ref);
      if (spine === null) {
        // A chapter the server's windowing cannot address at all — an image
        // whose reference names a page rather than a position. Saying so is the
        // whole fix: the old code was silent here, and silence is what a reader
        // reports as "点击章节没有反应".
        this.flashStatus(t('reader.screen.chapterUnreachable'), 2600);
        return;
      }
      const group = windowIndexOf(this.content ?? this.windowShape(), spine);
      const content = await this.readWindow(book.id, group);
      const landed = await view.loadWindow(content, spine);
      if (!landed) this.flashStatus(t('reader.screen.chapterUnreachable'), 2600);
      else {
        if (fragment) view.revealFragment(fragment);
        this.patch({ tocOpen: false });
        this.hideStatus();
      }
    } catch {
      this.flashStatus(t('reader.screen.jumpFailed'), 2600);
      this.setStatus('error', t('reader.screen.jumpFailed'));
    } finally {
      this.navigating = false;
      this.patch({ navigating: false });
    }
  }

  /**
   * A minimal group list, for a book whose manifest carried no windowed content.
   *
   * Only reached by the fallback path of a server old enough to answer a manifest
   * without `content`; the client then reads the file whole and never jumps
   * between windows, so this exists to keep the arithmetic total rather than to
   * be used. Sizing it from the loaded document is what makes the arithmetic
   * right in the one case it can be reached: sections are chapters there.
   */
  private windowShape(): BookContent {
    const count = this.doc?.sections.length ?? 0;
    return {
      kind: 'reflowable',
      total: count,
      groups: count > 0 ? [{ id: 'chapters', seq: 0, title: t('reader.screen.chapters'), count, offset: 0 }] : [],
      items: [],
    };
  }

  /** Whole-book index of a contents entry, from the fetched table of contents. */
  private tocSpineFor(ref: string): number | null {
    // A link into a chapter may name a place the contents never listed; the chapter
    // itself is still the one the contents know.
    const chapter = ref.split('#')[0];
    const entry =
      this.chrome.toc.find((candidate) => candidate.id === ref) ??
      this.chrome.toc.find((candidate) => candidate.id.split('#')[0] === chapter);
    return entry?.spine ?? null;
  }

  /**
   * Jumps to a page in the current chapter, from the footer's scrubber.
   *
   * The slider is `input[type=range]`, which fires on every pixel of a drag, so
   * this is deliberately the *cheap* path: `seekPageInChapter` moves the reader
   * inside the chapter already open, and the view's own position reporting feeds
   * the numbers back through the same `onPosition` every other movement uses.
   * There is no separate "scrubbing" state to get out of sync with — the reader
   * drags, the page follows, and letting go leaves them where they let go.
   *
   * A page, not a whole-book fraction: the readout beside the thumb and the
   * positions the page turns land on are both pages *of this chapter*, and only a
   * slider in the same unit stays in agreement with them. Reaching this control
   * also no longer crosses a chapter boundary — a drag cannot silently navigate —
   * because a slider whose thumb sits at 3% while the reader watches the book
   * jump from chapter 40 to chapter 400 is a slider that answers a question
   * nobody asked.
   *
   * Position writes are untouched on purpose: `onPosition` already debounces the
   * network write by 1.5s, so a drag does not produce a request per frame.
   */
  private async scrubToPage(page: number): Promise<void> {
    if (this.chrome.refreshing) return;
    const view = this.view;
    if (!view) return;
    await view.seekPageInChapter(page - 1);
    // The drag can end between two scroll events, and a book with no reported
    // position after the seek would leave the bar showing the pre-drag value.
    this.pendingPosition = view.position();
    this.onPosition(view.position());
  }

  /**
   * Steps one chapter at a time, the way the footer's ‹ / › buttons do.
   *
   * A chapter, not a page: the two controls answer different questions ("next
   * screen" is the tap zone and the swipe, "next chapter" is this), and the one
   * this exists for is the one a reader wants at the end of a chapter — the
   * point where a page turn lands them on the next chapter's first page anyway,
   * but only after a variable number of taps.
   */
  private async goToChapter(delta: 1 | -1): Promise<void> {
    const view = this.view;
    if (!view || this.navigating || this.chrome.refreshing || this.chrome.switching) return;
    // The *whole-book* position, not the window-local index: `sectionCount` is
    // the loaded window's length (forty chapters, or one comic volume), so a
    // reader at the last chapter of a window would be told "已经是最后一章" while
    // eighty chapters remained. The window's length is a transport detail and
    // has no business deciding where the book ends.
    //
    // A chapter is the run of files the contents count as one (#750): stepping is
    // from the run's ends, so 下一章 from its first file is the next contents entry,
    // not the picture page that continues this chapter.
    const range = view.chapterRange();
    const target = delta > 0 ? range.end + 1 : range.start - 1;
    if (target < 0) {
      this.flashStatus(t('reader.screen.firstChapter'), 1800);
      return;
    }
    if (this.chapterCount > 0 && target >= this.chapterCount) {
      this.flashStatus(t('reader.screen.lastChapter'), 1800);
      return;
    }
    if (delta > 0) {
      // The file after a chapter's last starts the next one, in this window or —
      // windows end between chapters — at the start of the next.
      await this.goToSection(target);
      return;
    }
    // Back: `target` is the *last* file of the previous chapter, which has to be
    // walked back to its first. Inside the window that is arithmetic; outside it,
    // the previous window is loaded first, and it holds the whole chapter.
    const local = target - view.windowOffset;
    if (local >= 0 && local < view.sectionCount) {
      await this.goToSection(view.chapterRange(local).start);
      return;
    }
    await this.goToSection(target);
    const start = this.view?.chapterRange().start;
    if (start !== undefined && start !== this.view?.currentChapterPosition) await this.goToSection(start);
  }

  /**
   * How many chapters the book has, from the manifest's own total.
   *
   * Not `view.sectionCount`: that is the window. A manifest with no `total` (an
   * old server) reports the window's length, which makes the › button stop at the
   * window's end rather than at the book's — the old behaviour, and the honest one
   * when the client genuinely does not know.
   */
  private get chapterCount(): number {
    return this.content
      ? (this.manifest?.content?.total ?? this.manifest?.total ?? this.doc?.sections.length ?? 0)
      : (this.doc?.sections.length ?? 0);
  }

  /**
   * Opens a section by whole-book position, fetching its window when it is not
   * the one loaded.
   *
   * The position is resolved through the *window's own* `seq`, never through the
   * client's idea of the window size: a comic windows by volume, and forty is a
   * chapter count, not a volume.
   */
  private async goToSection(spine: number): Promise<void> {
    const view = this.view;
    const book = this.book;
    if (!view || !book) return;
    // The local index of a whole-book position, when the loaded window holds it.
    // Resolved by arithmetic against the window's offset rather than by looking a
    // reference up: a section id is the server's, and a whole-book position is
    // not one — the two meet only through the window's own offset.
    const local = spine - view.windowOffset;
    if (local >= 0 && local < view.sectionCount) {
      try {
        await view.open(local, 0);
      } catch (error) {
        this.handleLoadError(error);
      }
      return;
    }
    this.navigating = true;
    this.patch({ navigating: true });
    this.setStatus('loading', t('reader.screen.switchingChapter'));
    try {
      const content = await this.readWindow(book.id, windowIndexOf(this.content ?? this.windowShape(), spine));
      const landed = await view.loadWindow(content, spine);
      if (landed) {
        // The loaded window is a new set of sections; the *shape* does not change
        // (the server's group list is complete in every response), but its own
        // group marker does, and a later jump computes its target from it.
        this.content = content;
        this.hideStatus();
      } else {
        this.flashStatus(t('reader.screen.chapterUnreachable'), 2600);
      }
    } catch {
      this.flashStatus(t('reader.screen.chapterSwitchFailed'), 2600);
    } finally {
      this.navigating = false;
      this.patch({ navigating: false });
    }
  }

  private async updateSetting(patch: Partial<AppSettings>): Promise<void> {
    this.options.onSettingsChange(patch);
    Object.assign(this.settings, patch);
    if (patch.bilingualCss !== undefined) this.view?.setBilingualCss(patch.bilingualCss);
    if ('paper' in patch || 'paperFollowsDark' in patch) this.applyReadingTheme();
    // Reading information changes only the chrome, never the book's pagination.
    if (
      Object.keys(patch).some((key) => key !== 'bilingualCss' && !READOUT_FIELDS.some((field) => field.key === key))
    ) {
      this.view?.applySettings(this.viewSettings());
    }
    this.patch({});
    // Fixed-layout fit and direction changes are structural, so the current page
    // has to be re-rendered rather than merely re-styled.
    if (this.doc?.layout === 'fixed' && !this.doc.pdf && ('fit' in patch || 'comicDirection' in patch)) {
      const index = this.view?.currentSectionIndex() ?? 0;
      await this.view?.open(index, 0);
    }
  }

  private supportsBilingual(book: Book): boolean {
    return ['txt', 'epub', 'chapters'].includes(book.format);
  }

  private setBilingual(patch: Partial<BilingualPreferences>): void {
    if (!this.book) return;
    this.bilingualPreferences = { ...this.bilingualPreferences, ...patch };
    void this.options.platform.kv
      .set(this.bilingualScope + encodeURIComponent(this.book.id), JSON.stringify(this.bilingualPreferences))
      .catch(() => undefined);
    this.patch({ bilingualPreferences: this.bilingualPreferences });
    this.view?.showTranslations([]);
    void this.translateChapter();
  }

  private async translateChapter(): Promise<void> {
    this.bilingualRun?.abort();
    this.bilingualRun = null;
    const { book, view } = this;
    const { enabled, target, polish } = this.bilingualPreferences;
    if (
      !book ||
      !view ||
      !this.supportsBilingual(book) ||
      this.doc?.layout !== 'reflowable' ||
      !this.chrome.bilingualAvailable ||
      !enabled
    ) {
      if (this.chrome.bilingualStatus !== 'idle') this.patch({ bilingualStatus: 'idle' });
      return;
    }
    const batches = translationBatches(view.elementHost.flow);
    if (!batches.length) {
      this.patch({ bilingualStatus: 'empty' });
      return;
    }
    const run = new AbortController();
    this.bilingualRun = run;
    this.patch({ bilingualStatus: 'loading' });
    let fragments: string[] = [];
    const joiner = /^(zh|ja)/.test(target) ? '' : ' ';
    try {
      for (const batch of batches) {
        const { translations } = await this.options.api.aiBilingual(
          book.id,
          { target, polish, paragraphs: batch.map((part) => part.text) },
          { signal: run.signal },
        );
        if (run.signal.aborted) return;
        if (
          !Array.isArray(translations) ||
          translations.length !== batch.length ||
          translations.some((text) => typeof text !== 'string' || !text.trim())
        )
          throw new Error('Invalid translation response');
        const entries: Array<[HTMLElement, string]> = [];
        for (const [index, part] of batch.entries()) {
          fragments.push(translations[index]!);
          if (part.last) {
            entries.push([part.block, fragments.join(joiner)]);
            fragments = [];
          }
        }
        view.showTranslations(entries, target);
      }
      this.patch({ bilingualStatus: 'idle' });
    } catch {
      if (!run.signal.aborted) this.patch({ bilingualStatus: 'error' });
    } finally {
      if (this.bilingualRun === run) this.bilingualRun = null;
    }
  }

  // ---- read aloud ----

  /**
   * Starts reading from the sentence the reader is looking at.
   *
   * The view answers that question by measuring: a selected sentence wins, then
   * the first sentence at the leading edge of the reading area. Measuring rather
   * than scaling the position fraction is what makes this work in paged mode,
   * where the leading edge is a column boundary and a fraction of the chapter
   * would land a paragraph away from what the reader is looking at.
   */
  private async speakFromReaderPosition(): Promise<void> {
    const view = this.view;
    if (!view) return;
    const engine = this.ensureTts();
    if (!engine) {
      this.flashStatus(t('reader.speech.noEngine'), 2600);
      return;
    }
    this.patch({ tts: { ...this.chrome.tts, active: true } });
    this.spokenSectionIndex = view.currentSectionIndex();
    this.spokenContinuation = null;
    const chunks = this.rememberSpeechChunks(view);
    if (chunks.length === 0) {
      // A fixed-layout page has no text; say so instead of showing an empty bar.
      this.flashStatus(t('reader.speech.pageEmpty'), 2400);
      this.patch({ tts: { ...this.chrome.tts, active: false } });
      return;
    }
    // A live selection wins: the reader who selected a paragraph and pressed play
    // has said exactly which paragraph they mean. Otherwise the sentence at the
    // leading edge is re-measured, because the reader may have scrolled or turned
    // a page since the anchor was recorded.
    const anchor = view.speechAnchorFromSelection() ?? view.speechAnchor() ?? this.pendingSpeechAnchor;
    const start = anchor
      ? chunks.findIndex((c) => c === anchor || (c.node === anchor.node && c.start === anchor.start))
      : -1;
    // Stop first when already active (playing or paused) so `play(start)` never
    // falls into the paused-resume branch and ignores the new page anchor.
    if (engine.active) engine.stop();
    await engine.play(start >= 0 ? start : 0);
  }

  /**
   * The engine that will speak, built on first use.
   *
   * `auto` resolves against what this host actually has, in the order
   * `speechAvailability` documents: the native engine (an Android shell), then
   * the WebView's own synthesizer, then HTTP. A pinned choice is honoured when it
   * exists and falls back silently when it does not — a reader who chose "HTTP
   * 朗读" on a server that has since lost its `TTS_URL` should still be able to
   * listen rather than be told their preference is invalid.
   */
  private ensureTts(): SpeechEngine | null {
    if (this.tts) return this.tts;
    const availability = this.speechAvailability();
    const requested = this.settings.ttsEngine;
    const kind: Exclude<SpeechEngineKind, 'auto'> | null =
      requested === 'auto' ? availability.preferred : availability[requested] ? requested : availability.preferred;
    if (!kind) return null;

    const engine = createSpeechEngine({
      httpTimeoutMs: () => this.httpTtsTimeoutMs,
      kind,
      baseUrl: this.options.api.baseUrl,
      accessToken: () => this.options.api.currentSession()?.accessToken ?? null,
      resourceToken: () => this.options.api.currentSession()?.resourceToken ?? null,
      prepareRequest: () => this.prepareSpeechRequest(),
      nativeBridge: this.options.speechBridge ?? null,
      onError: (message) => this.flashStatus(message, 3200),
    });
    if (!engine) return null;

    engine.loadQueue = (from) => this.loadSpeechQueue(from);
    engine.onChunk = (chunk) => {
      this.view?.highlightSpokenChunk(chunk);
      this.speechCursor = chunk;
    };
    // The HTTP adapter holds the queue the engine is speaking from, so it can map
    // an engine index back to the sentence the reader can see — the two differ
    // when a long sentence had to be split. Only the screen layer knows the list,
    // which is why it is handed over rather than duplicated.
    if (engine.kind === 'http' && 'chunkSource' in engine) {
      (engine as { chunkSource: () => SpokenChunk[] }).chunkSource = () => this.lastSpeechQueue;
    }
    engine.onState = (snapshot) => this.renderSpeechState(snapshot);
    engine.setRate(this.settings.ttsRate);
    engine.setPitch(this.settings.ttsPitch);
    engine.setVolume(this.settings.ttsVolume);
    engine.setVoice(this.settings.ttsVoice);
    this.tts = engine;
    return engine;
  }

  /** The sentence last handed to the engine, so `previous` can step back from it. */
  private speechCursor: SpokenChunk | null = null;

  /** What this host can speak with. */
  private speechAvailability(): ReturnType<typeof speechAvailability> {
    return speechAvailability({
      systemSupported: TtsEngine.isSupported(),
      nativeBridge: this.options.speechBridge ?? null,
      httpConfigured: this.httpTtsAvailable,
    });
  }

  /**
   * Supplies the engine with the next batch of sentences.
   *
   * When the queue runs out mid-chapter the engine keeps calling until it gets an
   * empty list, which is what makes "continue into the next chapter" work without
   * the engine knowing anything about chapters.
   */
  private async loadSpeechQueue(from: number): Promise<{ chunks: SpokenChunk[]; startIndex: number }> {
    const view = this.view;
    if (!view) return { chunks: [], startIndex: 0 };
    if (this.tts?.kind === 'http') return this.loadHttpSpeechQueue(view, from);
    let chunks = this.rememberSpeechChunks(view);
    if (from < chunks.length && view.currentSectionIndex() === this.spokenSectionIndex) {
      return { chunks, startIndex: from };
    }
    // The queue is exhausted: look for the next chapter, but only when the reader
    // asked for it. Stopping at a chapter end is a legitimate preference — it is
    // how an audiobook's "one chapter per session" works.
    if (!this.settings.ttsAutoAdvance) return { chunks, startIndex: from };
    const next = view.currentSectionIndex() + 1;
    if (next >= view.sectionCount) return { chunks: [], startIndex: 0 };
    await view.open(next, 0);
    this.spokenSectionIndex = next;
    chunks = this.rememberSpeechChunks(view);
    return { chunks, startIndex: 0 };
  }

  private async loadHttpSpeechQueue(view: ReaderView, startIndex: number) {
    const engine = this.tts;
    const request = ++this.speechQueueRequest;
    let index = view.currentSectionIndex();
    const isCurrent = () =>
      this.speechQueueRequest === request &&
      this.view === view &&
      this.tts === engine &&
      view.currentSectionIndex() === index;
    let chunks = this.lastSpeechQueue;
    const continuation = this.spokenContinuation;
    this.spokenContinuation = null;
    while (startIndex >= chunks.length) {
      if (!this.settings.ttsAutoAdvance || ++index >= view.sectionCount) return { chunks: [], startIndex: 0 };
      this.spokenSectionIndex = index;
      await view.open(index, 0);
      if (!isCurrent()) return { chunks: [], startIndex: 0 };
      chunks = this.rememberSpeechChunks(view);
      if (!chunks.length) return { chunks, startIndex: 0 };
      // The continuation was spoken while the previous section was still visible.
      if (continuation?.view === view && continuation.index === index && chunks[0]?.text === continuation.text) {
        chunks = chunks.slice(1);
      }
      startIndex = 0;
    }

    const last = chunks.at(-1)!;
    if (this.settings.ttsAutoAdvance && !endsSpokenSentence(last.text)) {
      const next = await view.speechContinuation(index).catch(() => null);
      if (!isCurrent()) return { chunks: [], startIndex: 0 };
      if (next && this.settings.ttsAutoAdvance) {
        const separator =
          next.separator ??
          (/[\p{Script=Latin}\d]$/u.test(last.text) && /^[\p{Script=Latin}\d]/u.test(next.text) ? ' ' : '');
        const text = last.text + separator + next.text;
        if (text.length <= HTTP_SPEECH_CHUNK_LIMIT) {
          chunks = [...chunks.slice(0, -1), { ...last, text }];
          this.spokenContinuation = { view, index: index + 1, text: next.text };
        }
      }
    }
    this.lastSpeechQueue = chunks;
    return { chunks, startIndex };
  }

  /**
   * Caches the chapter's sentence list and trims it for the engine in use.
   *
   * The trim is what makes the HTTP engine work at all: the server refuses an
   * utterance over 800 characters, and a TXT chapter with no punctuation in it
   * produces exactly one of those. Splitting a long sentence into ≤700-character
   * pieces *for the engine only* keeps the highlight anchored to the original
   * chunk, because `speechQueue` still holds the untrimmed list and the index
   * arithmetic is done against that.
   */
  private rememberSpeechChunks(view: ReaderView): SpokenChunk[] {
    const chunks = view.speechChunks as SpokenChunk[];
    this.lastSpeechQueue = chunks;
    if (this.tts?.kind !== 'http') return chunks;
    const max = HTTP_SPEECH_CHUNK_LIMIT;
    const trimmed: SpokenChunk[] = [];
    for (const chunk of chunks) {
      if (chunk.text.length <= max) {
        trimmed.push(chunk);
        continue;
      }
      for (let offset = 0; offset < chunk.text.length; offset += max) {
        trimmed.push({ ...chunk, text: chunk.text.slice(offset, offset + max), start: chunk.start + offset });
      }
    }
    this.lastSpeechQueue = trimmed;
    return trimmed;
  }

  private toggleSpeech(): void {
    const engine = this.ensureTts();
    if (!engine) {
      this.flashStatus(t('reader.speech.noEngine'), 2600);
      return;
    }
    if (engine.active) {
      if (this.chrome.tts.state === 'playing') engine.pause();
      else engine.resume();
      return;
    }
    void this.speakFromReaderPosition();
  }

  private stopSpeech(): void {
    this.speechQueueRequest++;
    this.spokenContinuation = null;
    this.tts?.stop();
    this.patch({ tts: { ...this.chrome.tts, active: false, state: 'idle' } });
    this.view?.clearSpeechHighlight();
  }

  /**
   * The index of the sentence being spoken, on the *untrimmed* queue.
   *
   * The engine may be speaking a fragment of a long sentence (see
   * `rememberSpeechChunks`), and the reader's idea of "the current sentence" is
   * the whole one. Mapping back through the original chunk is what makes the
   * progress bar's denominator match the highlight.
   */
  private speechQueueIndex(): number {
    const chunk = this.speechCursor;
    if (!chunk) return -1;
    // Searched on the engine's fragment list, because that is the list the index
    // refers to; the fragment for a split sentence carries the original sentence's
    // `start`, so identity comparison against the engine's own list is exact.
    return this.lastSpeechQueue.indexOf(chunk);
  }

  private onSpeechScrub(index: number): void {
    const engine = this.tts;
    if (!engine) return;
    const total = engine.snapshot.total;
    // The engine's queue is the one being spoken, so the jump is by its index;
    // the two only differ when a sentence had to be split for the HTTP engine.
    // Scrubbing to the very end means "stop", not "play the last sentence".
    if (total === 0 || index >= total) {
      this.stopSpeech();
      return;
    }
    void engine.jump(index);
  }

  private renderSpeechState(snapshot: TtsSnapshot): void {
    this.voices = snapshot.voices.map((voice) => ({
      id: voice.id,
      name: voice.name,
      lang: voice.lang,
      default: voice.default,
    }));
    if (snapshot.state === 'unsupported') {
      this.setStatus('error', snapshot.error || t('reader.tts.unsupported'));
      this.patch({ tts: { ...this.chrome.tts, active: false, state: snapshot.state } });
      return;
    }
    // The bar follows the *engine*, not the chrome: a reader listening while
    // walking wants the controls reachable without the header covering the text.
    const active = snapshot.state === 'playing' || snapshot.state === 'paused';
    // Listening to the book is reading it, screen on or off (时长统计).
    this.readingTime.setSpeaking(snapshot.state === 'playing');
    // The scrub range is expressed in *sentences*, not in engine fragments, so a
    // chapter with a 2000-character paragraph still shows one tick for it.
    const sentenceIndex = this.speechQueueIndex();
    this.patch({
      tts: {
        active,
        state: snapshot.state,
        label: snapshot.chunk || (snapshot.error ? snapshot.error : t('reader.speech.preparing')),
        chip: snapshot.total > 0 ? `${snapshot.index + 1}/${snapshot.total}` : t('reader.speech.fromStart'),
        index: snapshot.index,
        total: snapshot.total,
        sentenceIndex,
        sentenceTotal: this.lastSpeechQueue.length || snapshot.total,
      },
    });
    if (snapshot.error) this.flashStatus(snapshot.error, 3200);
  }

  private updateSpeechSetting(patch: Partial<AppSettings>): void {
    Object.assign(this.settings, patch);
    this.options.onSettingsChange(patch);
    this.patch({});
    const engine = this.tts;
    if (!engine) return;
    if (patch.ttsRate !== undefined) engine.setRate(patch.ttsRate);
    if (patch.ttsPitch !== undefined) engine.setPitch(patch.ttsPitch);
    if (patch.ttsVolume !== undefined) engine.setVolume(patch.ttsVolume);
    if (patch.ttsVoice !== undefined) engine.setVoice(patch.ttsVoice);
  }

  /**
   * Switches engines, discarding whatever the old one was saying.
   *
   * Stopping first is not optional: an `Audio` element and `speechSynthesis` will
   * both happily keep talking, and two engines reading the same chapter in
   * different voices is the kind of bug that is reported as "朗读疯了".
   */
  private switchSpeechEngine(kind: AppSettings['ttsEngine']): void {
    this.tts?.dispose();
    this.tts = null;
    this.view?.clearSpeechHighlight();
    void this.updateSpeechSetting({ ttsEngine: kind });
    this.patch({ tts: { ...this.chrome.tts, active: false, state: 'idle' } });
  }

  /**
   * Remembers which sentence the reader was looking at.
   *
   * Used by "read from here". It is recorded on every position change rather than
   * computed when playback starts, because at that moment the reader has already
   * dismissed the chrome and a measurement taken then would have to guess.
   */
  private recordSpeechAnchor(): void {
    const view = this.view;
    if (!view) return;
    // The engine owns the cursor once it is running; re-anchoring then would make
    // "read from here" jump to wherever the reader last scrolled.
    if (this.tts?.active) return;
    this.pendingSpeechAnchor = view.speechAnchor();
  }

  // ---- status ----

  private bindSyncStatus(): void {
    const update = (): void => {
      const status = this.options.sync.status();
      if (status.state === 'idle') this.paintNotes();
      if (status.state === 'syncing') {
        this.setStatus('syncing', t('reader.screen.syncing'));
      } else if (status.state === 'offline') {
        this.setStatus('offline', status.pending ? t('reader.screen.offlinePending') : t('reader.screen.offlineLocal'));
      } else if (status.state === 'error') {
        this.setStatus('error', status.message || t('reader.screen.syncFailed'));
      } else if (status.state === 'signed-out') {
        this.options.onSignedOut();
      } else if (this.chrome.statusState !== 'loading') {
        this.hideStatus();
      }
    };
    this.listeners.push(this.options.sync.onStatus(update));
    update();
  }

  /** Global feedback; Notyf owns expiration independently of the reading tree. */
  private flashStatus(text: string, after = 1600): void {
    this.setStatus('idle', text, after);
  }

  private setStatus(state: string, text: string, duration = 6000): void {
    if (this.disposed) return;
    this.chrome.statusState = state;
    this.chrome.statusText = text;
    notify(
      text,
      { kind: state === 'loading' || state === 'syncing' ? 'loading' : state === 'error' ? 'error' : 'info', duration },
      this.noticeId,
    );
  }

  /**
   * Clears the status line.
   *
   * No guard on `loading`, and the absence is the fix. The old version refused to
   * clear while the state was `loading` — meaning to protect a "正在载入…" line from
   * an unrelated event — and the effect was a line that could *never* be dismissed:
   * every path that would have cleared it was itself the thing the guard rejected,
   * so opening a book left "正在载入…" floating over the text for the rest of the
   * session. A guard that disables the only way out is not a guard.
   *
   * The protection it was reaching for is real, and it belongs at the *call sites*:
   * a finished load clears its own loading line (see `open`), and a later message
   * simply replaces it. `setStatus` and `flashStatus` both overwrite unconditionally,
   * which is the behaviour a status line wants.
   */
  private hideStatus(): void {
    this.chrome.statusState = 'idle';
    this.chrome.statusText = '';
    dismissNotice(this.noticeId);
  }

  private handleLoadError(err: unknown): void {
    if (err instanceof ApiError && err.isAuthFailure) {
      this.options.onSignedOut();
      return;
    }
    this.setStatus(err instanceof ApiError && err.isConnectivity ? 'offline' : 'error', this.loadErrorText(err));
  }

  /** What a failed open says, in the current interface language. */
  private loadErrorText(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.isConnectivity)
        return this.book?.format === 'chapters'
          ? t('reader.screen.chapterNotCached')
          : t('reader.screen.bookNotDownloaded');
      return formatApiError(err);
    }
    // A failure the client worded itself (a broken EPUB, an unsupported file) is worded again now.
    if (err instanceof LocalizedError) return err.localized();
    return err instanceof Error ? err.message : t('reader.open.failed');
  }

  /**
   * The chrome text that was put into state as words rather than derived on render,
   * re-read for a language switch: the idle read-aloud chip, the failure page, and
   * the labels the client generated for a book parsed here (TXT parts, PDF and
   * comic pages), which are getters on the parsed book. The stage and the book's
   * shadow tree are not touched.
   */
  private localizedChrome(): Partial<ChromeState> {
    const patch: Partial<ChromeState> = {};
    const tts = this.chrome.tts;
    if (tts.total === 0) patch.tts = { ...tts, chip: t('reader.speech.fromStart') };
    if (this.chrome.openFailure && this.openError !== undefined)
      patch.openFailure = this.loadErrorText(this.openError) || t('reader.open.failed');
    const doc = this.doc;
    if (doc && !this.content) {
      const labels = new Map(doc.toc.map((entry) => [entry.id, entry.label]));
      patch.toc = this.chrome.toc.map((entry) => {
        const label = labels.get(entry.id);
        return label === undefined ? entry : { ...entry, label };
      });
      const current = doc.sections.find((section) => section.id === this.chrome.currentSectionId);
      if (current?.label) patch.chapterLabel = current.label;
    }
    return patch;
  }

  // ---- chrome state plumbing ----

  /**
   * Publishes one change to the chrome.
   *
   * The settings rows are folded in on every patch rather than being kept in
   * `chrome` by hand: the panel is a projection of `this.settings` (plus what the
   * host can do and what the open book is), and computing it here is what stops a
   * row from showing a value the reader has already changed.
   */
  private patch(patch: Partial<ChromeState>): void {
    this.chrome = {
      ...this.chrome,
      ...patch,
      bilingualCss: this.settings.bilingualCss,
      sourceName: this.content?.sourceName ?? '',
      chapterUrl:
        this.content?.items.find((item) => item.href === (patch.currentSectionId ?? this.chrome.currentSectionId))
          ?.sourceUrl ?? '',
      ...settingsView(this.settings, {
        layout: this.doc?.layout ?? 'reflowable',
        format: this.doc?.format ?? '',
        // The view already answered this question for the stylesheet; asking it the
        // same way here is what keeps the panel's rows and the page's typography
        // from disagreeing about what kind of book is open.
        plainText: this.view?.isPlainText() ?? this.doc?.format === 'txt',
        availability: this.speechAvailability(),
        engine: this.effectiveEngineKind(),
        voices: this.voices,
      }),
    };
    this.renderChrome();
  }

  /** Which engine will actually speak, for the panel's conditional rows. */
  private effectiveEngineKind(): Exclude<SpeechEngineKind, 'auto'> | null {
    if (this.tts) return this.tts.kind;
    const availability = this.speechAvailability();
    const requested = this.settings.ttsEngine;
    if (requested !== 'auto' && availability[requested]) return requested;
    return availability.preferred;
  }
}

export type { SyncStatus };

/** A blank settings projection, so the initial chrome state is well-formed. */
function emptyChromeSettings(): Partial<ChromeState> {
  return settingsView(DEFAULT_APP_SETTINGS, {
    layout: 'reflowable',
    format: '',
    availability: { system: false, native: false, http: false, preferred: null },
    engine: null,
    voices: [],
  });
}

/**
 * The settings, projected into what the panel draws.
 *
 * A projection rather than the raw object because the panel's rows are not the
 * settings: a row exists only when it can do something (pitch has no meaning for
 * synthesised audio; a voice list is empty for HTTP until the server answers),
 * and the fit/direction rows only apply to a fixed-layout book. Deciding that
 * here means the panel is a pure function of its props, and the "filter the rows
 * after the fact" pass the old code needed is gone.
 */
function settingsView(
  settings: AppSettings,
  context: {
    layout: AppSettings['mode'] extends never ? never : string;
    format: string;
    /** True when the chapter on screen is the reader's plain-text rendition. */
    plainText?: boolean;
    availability: ReturnType<typeof speechAvailability>;
    engine: Exclude<SpeechEngineKind, 'auto'> | null;
    voices: Array<{ id: string; name: string; lang: string; default: boolean }>;
  },
): Partial<ChromeState> {
  const fixedLayout = context.layout === 'fixed';
  // Plain text, as *either* a declaration or an observation.
  //
  // `format: 'txt'` is the declarative answer and the common one. The observation is
  // for a server that windows a TXT as `reflowable`: the chapter it sends is still
  // the reader's own plain-text markup with a `txt-body` wrapper, and every one of
  // the 正文 rows applies to it exactly as it would to a book that announced itself.
  // Keying the rows on the declaration alone meant the reader could see unstyled
  // paragraphs and no way to adjust them.
  const isTxt = context.format === 'txt' || context.plainText === true;
  const activeEngine = context.engine ?? context.availability.preferred;
  return {
    mode: settings.mode,
    readoutTopLeft: settings.readoutTopLeft,
    readoutTopRight: settings.readoutTopRight,
    readoutBottomLeft: settings.readoutBottomLeft,
    readoutBottomRight: settings.readoutBottomRight,
    fontScale: settings.fontScale,
    lineHeight: settings.lineHeight,
    theme: settings.theme,
    fit: settings.fit,
    fontFamily: settings.fontFamily,
    pageMargin: settings.pageMargin,
    textAlign: settings.textAlign,
    brightness: settings.brightness,
    pageAnimation: settings.pageAnimation,
    focusMode: settings.focus,
    tapZone: settings.tapZone,
    tapZones: settings.tapZones,
    txtEncoding: settings.txtEncoding,
    txtIndent: settings.txtIndent,
    txtParagraphGap: settings.txtParagraphGap,
    comicDirection: settings.comicDirection,
    paper: settings.paper,
    paperFollowsDark: settings.paperFollowsDark,
    ttsRate: settings.ttsRate,
    ttsPitch: settings.ttsPitch,
    ttsVolume: settings.ttsVolume,
    ttsVoice: settings.ttsVoice,
    ttsAutoAdvance: settings.ttsAutoAdvance,
    ttsEngine: settings.ttsEngine,
    showFitRow: fixedLayout,
    showDirectionRow: fixedLayout,
    showEncodingRow: isTxt,
    showTxtRows: isTxt,
    engineOptions: enginePickerOptions(context.availability),
    showEngineRow:
      [context.availability.system, context.availability.native, context.availability.http].filter(Boolean).length > 1,
    showPitchRow: activeEngine !== 'http',
    showVoiceRow: activeEngine !== 'http',
    speechUnavailable: !context.availability.preferred,
    voices: [
      { value: '', label: t('reader.speech.voiceSystem') },
      ...context.voices.map((voice) => ({
        value: voice.id,
        label: voice.default
          ? t('reader.speech.voiceDefault', { name: voice.name, lang: voice.lang })
          : `${voice.name} · ${voice.lang}`,
      })),
    ],
  };
}

/**
 * Server notices this client words itself (docs/i18n.md §3.2). The server keeps
 * sending its Chinese `notice` for older clients; `noticeCode` is the stable part.
 */
const NOTICE_KEYS = {
  PDF_SCANNED_FALLBACK: 'reader.notice.PDF_SCANNED_FALLBACK',
} as const satisfies Record<string, MessageKey>;

/**
 * What to tell the reader about how the book is shown (e.g. a scanned PDF opened as
 * pages), in the interface language when the server sent a known `noticeCode`, and
 * the server's own `notice` otherwise (an older server, or a code this build does
 * not know yet). Empty when there is nothing to say.
 */
export function contentNotice(content: (BookContent & { noticeCode?: string }) | null | undefined): string {
  if (!content) return '';
  const code = content.noticeCode;
  if (code && Object.hasOwn(NOTICE_KEYS, code)) return t(NOTICE_KEYS[code as keyof typeof NOTICE_KEYS]);
  return content.notice ?? '';
}

function enginePickerOptions(
  availability: ReturnType<typeof speechAvailability>,
): Array<{ value: string; label: string }> {
  const options: Array<{ value: string; label: string }> = [{ value: 'auto', label: t('reader.speech.engineAuto') }];
  if (availability.native) options.push({ value: 'native', label: SPEECH_ENGINE_LABELS.native });
  if (availability.system) options.push({ value: 'system', label: SPEECH_ENGINE_LABELS.system });
  if (availability.http) options.push({ value: 'http', label: SPEECH_ENGINE_LABELS.http });
  return options;
}

function addDebouncedListener(target: EventTarget, event: string, handler: () => void, wait: number): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const wrapped = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(handler, wait);
  };
  target.addEventListener(event, wrapped, { passive: true });
  return () => {
    if (timer) clearTimeout(timer);
    target.removeEventListener(event, wrapped);
  };
}

/**
 * Scroll mode: pulling on past the end of a chapter opens the next one (#702).
 *
 * Taps and keys already cross chapters (`ReaderView.next` falls through to the next
 * section), but a reader scrolling by hand reached the last line and stopped there,
 * with no way on except finding the toolbar's 下一章. A pull that *starts* at the end
 * and keeps going is the request for more; one that merely arrives at the end is not,
 * which is why the edge is read when the gesture begins. The top edge works the same
 * way backwards.
 *
 * Touch events rather than pointer events: the browser cancels a pointer as soon as it
 * starts scrolling natively, but keeps delivering touch events. The wheel is summed over
 * a short window so one flick of a trackpad is one chapter, and a cooldown keeps the
 * momentum that follows from turning a second one.
 */
function bindChapterPull(
  host: HTMLElement,
  active: () => boolean,
  turn: (direction: 'next' | 'previous') => void,
): () => void {
  const PULL = 72,
    WHEEL = 240,
    COOLDOWN = 900;
  const atEnd = () => host.scrollTop + host.clientHeight >= host.scrollHeight - 2;
  const atStart = () => host.scrollTop <= 2;
  let edge: 'end' | 'start' | null = null,
    startY = 0,
    wheel = 0,
    wheelAt = 0,
    quietUntil = 0;
  const fire = (direction: 'next' | 'previous') => {
    quietUntil = performance.now() + COOLDOWN;
    wheel = 0;
    turn(direction);
  };
  const onTouchStart = (event: TouchEvent) => {
    edge = !active() || event.touches.length !== 1 ? null : atEnd() ? 'end' : atStart() ? 'start' : null;
    startY = event.touches[0]?.clientY ?? 0;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const from = edge;
    edge = null;
    if (!from || performance.now() < quietUntil || hasTextSelection(host)) return;
    const dy = (event.changedTouches[0]?.clientY ?? startY) - startY;
    if (from === 'end' && dy < -PULL && atEnd()) fire('next');
    else if (from === 'start' && dy > PULL && atStart()) fire('previous');
  };
  const onWheel = (event: WheelEvent) => {
    if (!active() || event.ctrlKey || performance.now() < quietUntil) return;
    const down = event.deltaY > 0;
    if (!(down ? atEnd() : event.deltaY < 0 && atStart())) {
      wheel = 0;
      return;
    }
    const now = performance.now();
    if (now - wheelAt > 600 || Math.sign(wheel) !== Math.sign(event.deltaY)) wheel = 0;
    wheelAt = now;
    wheel += event.deltaY;
    if (Math.abs(wheel) >= WHEEL) fire(down ? 'next' : 'previous');
  };
  host.addEventListener('touchstart', onTouchStart, { passive: true });
  host.addEventListener('touchend', onTouchEnd, { passive: true });
  host.addEventListener('wheel', onWheel, { passive: true });
  return () => {
    host.removeEventListener('touchstart', onTouchStart);
    host.removeEventListener('touchend', onTouchEnd);
    host.removeEventListener('wheel', onWheel);
  };
}

/**
 * Hardware page-turn keys.
 *
 * The Android shell synthesises `ArrowRight`/`ArrowLeft` from the volume rocker
 * (see `android/contract.md` §4), which is how a phone in a pocket becomes a
 * page-turner. The same handler therefore serves a Bluetooth remote and a
 * desktop keyboard, with no per-host branching.
 */
function bindKeys(target: HTMLElement, handler: (key: string, shift: boolean) => boolean): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    // On the document, not the reader element: nothing in the reader holds focus
    // when a book opens, so a listener on the element heard no key until the reader
    // happened to click a toolbar button first.
    if (!target.isConnected || event.defaultPrevented) return;
    const element = event.target as HTMLElement | null;
    const tag = element?.tagName ?? '';
    // A typing surface owns the keys: the settings panel has range inputs, and
    // space on a focused control must not also turn the page.
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element?.isContentEditable) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Space and Enter on a focused button press that button; they are not the page's.
    if ((event.key === ' ' || event.key === 'Enter') && element?.closest('button, [role=button], a')) return;
    // A sheet that is open owns the keyboard: the arrow keys are how a range
    // input is adjusted, and the settings panel is a column of range inputs.
    if (document.querySelector('dialog[open], [role=dialog], [role=alertdialog]')) return;
    if (event.key === ' ' || event.key === 'PageDown' || event.key === 'PageUp') event.preventDefault();
    // True when the key was taken and the browser's own answer (scrolling) must not also happen.
    if (handler(event.key, event.shiftKey)) event.preventDefault();
  };
  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}

/**
 * Copies bytes into a fresh ArrayBuffer.
 *
 * `Blob` will not take a `Uint8Array` view over a larger buffer, and a fetch
 * response's bytes are exactly that — passing the view directly would store the
 * whole response behind a section-sized slice.
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/**
 * True when the reader has selected text inside the reading surface.
 *
 * Two selections have to be consulted, not one. The book's markup lives in a shadow
 * root, and a selection made inside it is reported by the *shadow root's* own
 * `getSelection` — `document.getSelection()` returns a selection whose nodes are
 * relative to the shadow tree's host, so `root.contains(anchor)` is false for a
 * sentence the reader has visibly highlighted, and the gesture layer then treats the
 * release of a long-press selection as a page turn. That is precisely how a reader
 * loses a selection they just made, on the way to copying it.
 */
function hasTextSelection(root: HTMLElement): boolean {
  if (selectionInside(root, window.getSelection())) return true;
  for (const host of root.querySelectorAll('*')) {
    const shadow = (host as HTMLElement & { shadowRoot?: ShadowRoot | null }).shadowRoot;
    if (!shadow) continue;
    // `ShadowRoot.getSelection` exists in Chromium and WebKit, which is what the H5
    // build and the Android WebView both are; the structural check keeps this
    // honest on a host that lacks it rather than crashing the gesture layer.
    const getSelection = (shadow as ShadowRoot & { getSelection?: () => Selection | null }).getSelection;
    if (typeof getSelection === 'function' && selectionInside(root, getSelection.call(shadow))) return true;
  }
  return false;
}

/** Whether a selection's node lives under `root`, or under a shadow root it owns. */
function selectionInside(root: HTMLElement, selection: Selection | null | undefined): boolean {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const anchor = selection.anchorNode;
  if (!anchor) return false;
  if (root.contains(anchor)) return true;
  // A node inside a shadow root is not `contains`-reachable from the light DOM, so
  // the tree is walked the other way: up from the node to whichever root it belongs
  // to, then out to the host, until the reading surface is reached.
  let node: Node | null = anchor;
  while (node) {
    const parent: Node | null = node.parentNode;
    if (!parent) {
      const host = (node as ShadowRoot).host as HTMLElement | undefined;
      if (!host) return false;
      if (host === root || root.contains(host)) return true;
      node = host;
      continue;
    }
    if (parent === root) return true;
    node = parent;
  }
  return false;
}

export type { Note };
