import { Select } from './select.tsx';
import type { CSSProperties } from 'react';
import {
  paperIds,
  readerPapers,
  themes,
  type AppThemeId,
  type ModePreference,
  type ReaderPaper,
  type ReaderSurface,
  type ResolvedTheme,
  type ThemeMode,
  type ThemePreference,
} from '../shared/theme/theme.ts';
import type { ChapterQuality } from '../api/sources.ts';
import { Sheet } from './sheet.tsx';
import type { SourcePage } from '../api/sources.ts';
import { CatalogFeedback } from './catalog-feedback.tsx';
import { FloatingNotice } from './floating-notice.tsx';
import { BILINGUAL_CSS_LIMIT, BILINGUAL_LANGUAGES, type BilingualPreferences } from './bilingual.ts';
/**
 * The reader's chrome: everything around the page.
 *
 * Split out from the screen on purpose, and along the line that matters: the
 * *stage* below is imperative DOM work the paginator measures, and this is state
 * and events. All of it is a function of `ChromeState` — the topbar, the footer's
 * progress, the contents list, the settings panel with its format-dependent rows,
 * and the read-aloud bar.
 *
 * That last one is the clearest win of the rework. It used to be a group of nodes
 * the screen mutated in place from `renderSpeechState`, plus a "rebuild only the
 * speech rows" dance so that the engine picker could appear when the server's
 * capability probe answered without throwing away the reader's scroll position in
 * the panel. Here the probe simply changes the state, the diff redraws the rows,
 * and the scroll position is untouched because nothing above them is replaced.
 */

import type { AppSettings } from '../store/settings.ts';
import { DEFAULT_APP_SETTINGS, READOUT_FIELDS, READOUT_OPTIONS, type ReadoutMode } from '../store/settings.ts';
import { formatDate } from '../lib/format.ts';
import { ReaderIndicators } from './reader-indicators.tsx';
import type { SpeechEngineKind } from '../render/speech.ts';
import { Fragment, type ReactNode, type JSX, useId, useState } from 'react';
import { Button, IconButton, SectionTitle, SwitchRow } from './toolkit.tsx';
import { Icon, type IconName } from './icon.tsx';
import { ActionMenu } from './action-menu.tsx';
import { t, useI18n, type MessageKey } from '../shared/i18n/index.ts';
import {
  TAP_ACTIONS,
  isLastMenuCell,
  normalizeTapZones,
  tapActionLabel,
  tapZonePreset,
  type TapZoneGrid,
} from './tap-zones.ts';

/**
 * A table-of-contents row.
 *
 * `spine` is the whole-book position, and its absence is meaningful: the server
 * omits it for formats whose navigation is not a linear chapter list. A row
 * without one cannot be jumped to across windows, so the panel marks it instead
 * of offering a tap that would do nothing.
 */
export interface ChromeTocEntry {
  id: string;
  label: string;
  depth: number;
  spine?: number;
  /** The volume heading this entry sits under; drawn once, above the first entry that has it. */
  volume?: string;
  /** A short line under the label, such as when the chapter was updated. */
  note?: string;
}

export interface SpeechBarState {
  active: boolean;
  state: string;
  label: string;
  chip: string;
  index: number;
  total: number;
  /** Index on the reader's sentence list, which the scrub range is in. */
  sentenceIndex: number;
  sentenceTotal: number;
}

export interface ChromeState {
  readoutTopLeft?: ReadoutMode;
  readoutTopRight?: ReadoutMode;
  readoutBottomLeft?: ReadoutMode;
  readoutBottomRight?: ReadoutMode;
  title: string;
  author: string;
  chromeVisible: boolean;
  statusText: string;
  statusState: string;
  /** Whether the server offers AI 章节总结; unknown (undefined) draws no button. */
  aiSummaryAvailable?: boolean;
  /** Whether the server offers 防剧透 AI 伴读 (前情提要 + 人物关系图谱). */
  aiCompanionAvailable?: boolean;
  bilingualAvailable?: boolean;
  bilingualOpen?: boolean;
  bilingualPreferences?: BilingualPreferences | null;
  bilingualCss?: string;
  bilingualStatus?: 'idle' | 'loading' | 'error' | 'empty';
  /** 阅读记录 in 书籍信息: where this account has been in the book, newest first. */
  historyState?: 'loading' | 'ready' | 'offline' | 'error';
  history?: Array<{ locator: string; percentage: number; chapterTitle: string; device: string; updatedAt: number }>;
  /** The locator on screen when the history was read, so that entry is marked 当前. */
  historyCurrent?: string;
  /** Whether the page on screen carries a bookmark; drives the top bar's 书签 toggle. */
  bookmarked?: boolean;
  /** Set when the book itself could not be opened: the stage is empty, so say why and offer a way on. */
  openFailure?: string;
  /** 0..1. */
  progress: number;
  chapterLabel: string;
  tocOpen: boolean;
  settingsOpen: boolean;
  settingsTab?: 'appearance' | 'behavior' | 'speech';
  toc: ChromeTocEntry[];
  currentSectionId: string;
  /** 1-based position of the current page inside its chapter, and the count. */
  pageInChapter: number;
  chapterPages: number;
  /** Which whole-book chapter is open, 1-based, and how many there are. */
  chapterIndex: number;
  chapterCount: number;
  /**
   * The first and last file of the chapter on screen, 1-based like `chapterIndex`,
   * when the chapter spans several files (#750). The chapter buttons are bounded by
   * these: 下一章 is unavailable only when the *chapter's* last file ends the book.
   */
  chapterStart?: number;
  chapterEnd?: number;
  /** True while a window is being fetched, so the chapter buttons can say so. */
  navigating: boolean;
  canRefresh?: boolean;
  canSwitch?: boolean;
  switching?: boolean;
  alternatives?: SourcePage | null;
  alternativesSearching?: boolean;
  bookInfoOpen?: boolean;
  description?: string;
  sourceName?: string;
  chapterUrl?: string;
  aiSummary?: string;
  aiSummaryBusy?: boolean;
  refreshingChapter?: boolean;
  alternativeChapters?: Array<{ id: string; title: string }> | undefined;
  alternativeChapter?: string;
  alternativeQuality?: ChapterQuality | null;
  alternativeChecks?: Record<string, { quality?: ChapterQuality; error?: string; chapter: string }>;
  alternativeQualityBusy?: boolean;
  alternativeQualityError?: string;
  alternativeLatest?: string;
  alternativeTitle?: string;
  refreshing?: boolean;
  tts: SpeechBarState;
  layout: string;
  format: string;

  // ---- the settings projection (see `settingsView` on the screen) ----
  mode: AppSettings['mode'];
  fontScale: number;
  lineHeight: string;
  theme: AppSettings['theme'];
  fit: AppSettings['fit'];
  fontFamily: string;
  pageMargin: number;
  textAlign: AppSettings['textAlign'];
  brightness: number;
  pageAnimation: AppSettings['pageAnimation'];
  /** 专注模式; optional so an older state shape still renders. */
  focusMode?: boolean;
  tapZone: AppSettings['tapZone'];
  /** 点击区域, the 3×3 grid; optional so an older state shape still renders. */
  tapZones?: TapZoneGrid;
  txtEncoding: string;
  txtIndent: number;
  txtParagraphGap: number;
  comicDirection: AppSettings['comicDirection'];
  paper: ReaderPaper;
  paperFollowsDark: boolean;
  ttsRate: number;
  ttsPitch: number;
  ttsVolume: number;
  ttsVoice: string;
  ttsAutoAdvance: boolean;
  ttsEngine: AppSettings['ttsEngine'];
  showFitRow: boolean;
  showDirectionRow: boolean;
  /** How a PDF is read (its pages, or its text as chapters); `none` for every other book. */
  pdfMode: 'none' | 'pdfjs' | 'enhanced';
  /** True while a switch is being saved, so a second tap cannot race it. */
  pdfModeBusy: boolean;
  showEncodingRow: boolean;
  /** Plain-text typography rows; see the `正文` section in the panel. */
  showTxtRows: boolean;
  showEngineRow: boolean;
  showPitchRow: boolean;
  showVoiceRow: boolean;
  speechUnavailable: boolean;
  engineOptions: Array<{ value: string; label: string }>;
  voices: Array<{ value: string; label: string }>;
}

export interface ChromeHandlers {
  onTools?(): void;
  onBack(): void;
  onRetryOpen?(): void;
  /** Goes back to a place from 阅读记录. */
  onRestoreHistory?(locator: string): void;
  onRetryHistory?(): void;
  /** Adds a bookmark at the page on screen, or removes the one there. */
  onToggleBookmark?(): void;
  toggleToc(): void;
  toggleSettings(tab?: 'appearance' | 'behavior' | 'speech'): void;
  onSetting(patch: Partial<AppSettings>): void;
  /** Reads this PDF as its pages or as text; the book re-opens on the same page. */
  onPdfMode?(mode: 'pdfjs' | 'enhanced'): void;
  onSpeechSetting(patch: Partial<AppSettings>): void;
  onVoice(value: string): void;
  onSpeakFromHere(): void;
  onSwitchEngine(kind: AppSettings['ttsEngine']): void;
  onTocEntry(ref: string): void;
  onChapter(delta: 1 | -1): void;
  onBookInfo?(): void;
  onAiSummary?(): void;
  onAiCompanion?(): void;
  onBilingual?(): void;
  onBilingualSetting?(patch: Partial<BilingualPreferences>): void;
  onBilingualRetry?(): void;
  onRefresh?(): void;
  onRefreshChapter?(): void;
  onAlternatives?(cursor?: string): void;
  onAlternative?(ref: string, title: string): void;
  onAlternativeChapter?(id: string): void;
  onSwitchSource?(): void;
  onCheckAlternative?(): void;
  onCancelSwitch?(): void;
  onCancelAlternative?(): void;
  /**
   * Jump to a page *inside the current chapter*, from the footer scrubber.
   *
   * A page number rather than a fraction, because a page is what the reader is
   * choosing: the readout beside the thumb says "第 3/9 页", and a slider that
   * moved by whole-book fraction would land them somewhere the readout never
   * names.
   */
  onScrubPage(page: number): void;
  /** Jumps to a whole-book chapter, 1-based; a comic's page slider. */
  onScrubChapter?(chapter: number): void;
  onTurnPage(direction: 'next' | 'previous'): void;
  /**
   * The stored theme preference, what the app wears, and what the book wears (the
   * app's theme, or the reading-only 黑白灰 in the app's light/dark mode).
   */
  theme(): ReaderThemeState;
  onTheme(patch: Partial<ThemePreference>): void;
  onSpeechToggle(): void;
  onSpeechPrevious(): void;
  onSpeechNext(): void;
  onSpeechScrub(index: number): void;
  onStopSpeech(): void;
}

export interface ReaderChromeProps {
  state: ChromeState;
  /**
   * The reading surface.
   *
   * Passed as children rather than created here: it is owned by the screen and
   * by the `ReaderView` that measures it, and a container the tree re-created
   * would take the reader's scroll position and the shadow root with it.
   */
  stage: HTMLElement;
  handlers: ChromeHandlers;
  tools?: ReactNode;
}

export function ReaderChrome({ state, stage, handlers, tools }: ReaderChromeProps): JSX.Element {
  // Subscribes the whole chrome to the interface language: a switch re-renders it in place.
  const { locale } = useI18n();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  let hiddenDepth: number | null = null;
  const fixed = state.layout === 'fixed';
  const bilingual = state.bilingualAvailable && !fixed && state.bilingualPreferences;
  const totalPages = Math.max(1, state.chapterPages);
  const currentPage = Math.min(totalPages, Math.max(1, state.pageInChapter));
  const pageLabel = t('reader.chrome.pageInChapter', { page: currentPage, pages: totalPages });
  const tab = state.settingsTab ?? 'behavior';
  const theme = handlers.theme();
  const dark = theme.surface.mode === 'dark';
  const paper = state.paper ?? 'theme';
  const lightPaper = paper !== 'theme' && !readerPapers[paper].dark;
  // Day/night is about what the page looks like now, paper included.
  const toggleNight = () => {
    if (dark) {
      if (paper !== 'theme' && readerPapers[paper].dark) handlers.onSetting({ paper: 'theme' });
      if (theme.app.mode === 'dark') handlers.onTheme({ mode: 'light', theme: theme.app.theme });
    } else if (lightPaper && !(state.paperFollowsDark ?? true)) {
      handlers.onSetting({ paper: 'night' });
    } else {
      handlers.onTheme({ mode: 'dark', theme: theme.app.theme });
    }
  };
  return (
    <>
      {tools}
      <div className="topbar" hidden={!state.chromeVisible}>
        <IconButton label={t('common.action.back')} icon="arrow-left" onClick={handlers.onBack} />
        <button
          type="button"
          className="reader-heading reader-book-heading"
          aria-label={t('reader.chrome.bookInfo')}
          onClick={handlers.onBookInfo}
        >
          <strong>{state.title}</strong>
          <span>{state.chapterLabel}</span>
        </button>
        <div className="reader-top-actions">
          {state.canSwitch && (
            <IconButton
              label={t('reader.chrome.switchSource')}
              icon="sort"
              disabled={state.switching || state.refreshing || state.refreshingChapter || state.navigating}
              onClick={() => handlers.onAlternatives?.()}
            />
          )}
          {state.canRefresh && (
            <IconButton
              label={t('reader.chrome.refreshChapter')}
              icon="refresh"
              disabled={state.switching || state.refreshing || state.refreshingChapter || state.navigating}
              onClick={() => handlers.onRefreshChapter?.()}
            />
          )}
          {handlers.onToggleBookmark && (
            <IconButton
              className="reader-bookmark"
              icon="bookmark"
              label={state.bookmarked ? t('reader.chrome.removeBookmark') : t('reader.chrome.addBookmark')}
              pressed={!!state.bookmarked}
              onClick={handlers.onToggleBookmark}
            />
          )}
          {state.aiSummaryAvailable && (
            <IconButton
              label={t('reader.chrome.aiSummary')}
              icon="file-text"
              disabled={state.aiSummaryBusy || state.navigating}
              onClick={() => handlers.onAiSummary?.()}
            />
          )}
          {state.aiCompanionAvailable && (
            <IconButton
              label={t('reader.chrome.aiCompanion')}
              icon="users"
              disabled={state.navigating}
              onClick={() => handlers.onAiCompanion?.()}
            />
          )}
          {bilingual && state.currentSectionId && !state.openFailure && (
            <IconButton
              label={t('reader.bilingual.title')}
              icon="languages"
              pressed={bilingual.enabled}
              onClick={() => handlers.onBilingual?.()}
            />
          )}
        </div>
        {(state.sourceName || state.chapterUrl) && (
          <div className="reader-source-info">
            <span>{state.sourceName || t('reader.chrome.currentSource')}</span>
            {state.chapterUrl && (
              <a href={state.chapterUrl} target="_blank" rel="noopener noreferrer" title={state.chapterUrl}>
                {state.chapterUrl}
              </a>
            )}
          </div>
        )}
      </div>
      {state.bookInfoOpen && (
        <Sheet title={t('reader.chrome.bookInfo')} onClose={() => handlers.onBookInfo?.()}>
          <article className="book-detail">
            <h3>{state.title}</h3>
            <p className="book-detail-author">{state.author || t('reader.chrome.unknownAuthor')}</p>
            <dl>
              <dt>{t('reader.chrome.source')}</dt>
              <dd>
                {state.sourceName ||
                  (state.canRefresh ? t('reader.chrome.remoteSource') : t('reader.chrome.localBook'))}
              </dd>
              <dt>{t('reader.chrome.currentChapter')}</dt>
              <dd>{state.chapterLabel || t('reader.chrome.noInfo')}</dd>
            </dl>
            <h4>{t('reader.chrome.description')}</h4>
            <p className={`book-detail-description${state.description ? '' : ' book-detail-empty'}`}>
              {state.description || t('reader.chrome.noDescription')}
            </p>
            <ReadingHistory state={state} handlers={handlers} />
          </article>
        </Sheet>
      )}
      <FloatingNotice message={state.aiSummaryBusy ? t('reader.chrome.aiSummaryBusy') : ''} busy />
      {state.aiSummary && (
        <Sheet title={t('reader.chrome.aiSummaryTitle')} onClose={() => handlers.onAiSummary?.()}>
          <article className="book-detail">
            <p className="book-detail-description">{state.aiSummary}</p>
          </article>
        </Sheet>
      )}
      {bilingual && state.bilingualOpen && (
        <Sheet title={t('reader.bilingual.title')} onClose={() => handlers.onBilingual?.()}>
          <SwitchRow
            label={t('reader.bilingual.enable')}
            hint={t('reader.bilingual.hint')}
            checked={bilingual.enabled}
            onChange={(enabled) => handlers.onBilingualSetting?.({ enabled })}
          />
          <SelectRow
            label={t('reader.bilingual.target')}
            value={bilingual.target}
            options={BILINGUAL_LANGUAGES.map((value) => ({
              value,
              label: new Intl.DisplayNames(locale, { type: 'language' }).of(value) ?? value,
            }))}
            onChange={(target) => {
              const selected = BILINGUAL_LANGUAGES.find((language) => language === target);
              if (selected) handlers.onBilingualSetting?.({ target: selected });
            }}
          />
          <SwitchRow
            label={t('reader.bilingual.polish')}
            hint={t('reader.bilingual.polishHint')}
            checked={bilingual.polish}
            onChange={(polish) => handlers.onBilingualSetting?.({ polish })}
          />
          <BilingualCssEditor
            saved={state.bilingualCss ?? ''}
            onSave={(bilingualCss) => handlers.onSetting({ bilingualCss })}
          />
          {state.bilingualStatus === 'loading' && <p role="status">{t('reader.bilingual.loading')}</p>}
          {state.bilingualStatus === 'empty' && <p role="status">{t('reader.bilingual.empty')}</p>}
          {state.bilingualStatus === 'error' && (
            <div role="alert">
              <p>{t('reader.bilingual.failed')}</p>
              <Button onClick={handlers.onBilingualRetry}>{t('common.action.retry')}</Button>
            </div>
          )}
        </Sheet>
      )}
      <FloatingNotice
        message={
          bilingual && state.bilingualStatus === 'error' && !state.bilingualOpen ? t('reader.bilingual.failed') : ''
        }
        error
        duration={4500}
      />
      <StageHost stage={stage} />
      {state.openFailure && (
        <div className="page-state reader-open-failure" role="alert">
          <h2>{t('reader.open.failed')}</h2>
          <p>{state.openFailure}</p>
          <div className="empty-actions">
            {handlers.onRetryOpen && (
              <Button className="primary" onClick={handlers.onRetryOpen}>
                {t('common.action.retry')}
              </Button>
            )}
            <Button onClick={handlers.onBack}>{t('common.action.back')}</Button>
          </div>
        </div>
      )}
      <ReaderIndicators state={state} />
      <div className="reader-rail" role="toolbar" aria-label={t('reader.chrome.quickActions')}>
        {/* Day/night picks the mode explicitly (leaving 跟随系统), keeping the theme on screen. */}
        <RailButton
          icon={dark ? 'sun' : 'moon'}
          label={dark ? t('reader.chrome.day') : t('reader.chrome.night')}
          onClick={toggleNight}
        />
      </div>
      <div className="footer" hidden={!state.chromeVisible}>
        <div className="progress-row">
          <button
            type="button"
            className="nav-chapter"
            disabled={state.navigating || (state.chapterStart ?? state.chapterIndex) <= 1}
            onClick={() => handlers.onChapter(-1)}
          >
            {fixed ? t('reader.tap.previous') : t('reader.tap.previousChapter')}
          </button>
          {fixed && totalPages <= 1 && handlers.onScrubChapter ? (
            <PageScrubber
              key={state.chapterIndex}
              page={state.chapterIndex}
              count={state.chapterCount}
              disabled={state.navigating}
              onCommit={handlers.onScrubChapter}
            />
          ) : (
            <div className="reader-scrub">
              <input
                className="progress-scrubber"
                type="range"
                min={1}
                max={totalPages}
                step={1}
                value={currentPage}
                aria-label={t('reader.chrome.pageSlider')}
                aria-valuetext={pageLabel}
                disabled={totalPages <= 1 || state.navigating}
                onInput={(event) => handlers.onScrubPage(Number((event.currentTarget as HTMLInputElement).value))}
              />
              <span className="progress-page">{pageLabel}</span>
            </div>
          )}
          <button
            type="button"
            className="nav-chapter"
            disabled={state.navigating || (state.chapterEnd ?? state.chapterIndex) >= state.chapterCount}
            onClick={() => handlers.onChapter(1)}
          >
            {fixed ? t('reader.tap.next') : t('reader.tap.nextChapter')}
          </button>
        </div>
        <div className="reader-actions">
          {handlers.onTools && <TopButton icon="search" label={t('reader.chrome.tools')} onClick={handlers.onTools} />}
          <TopButton icon="menu" label={t('reader.chrome.toc')} onClick={handlers.toggleToc} />
          {/* 朗读 keeps going with its panel closed (ui.md §3.11), so the button says it is on. */}
          <TopButton
            icon="read-aloud"
            label={state.tts.active ? t('reader.chrome.speaking') : t('reader.chrome.speech')}
            pressed={state.tts.active}
            onClick={() => handlers.toggleSettings('speech')}
          />
          <TopButton
            icon="text-size"
            label={t('reader.chrome.appearance')}
            onClick={() => handlers.toggleSettings('appearance')}
          />
          <TopButton
            icon="settings"
            label={t('reader.chrome.settings')}
            onClick={() => handlers.toggleSettings('behavior')}
          />
        </div>
      </div>
      {state.tocOpen ? (
        <Sheet
          title={t('reader.chrome.toc')}
          subtitle={t('reader.chrome.chapterCount', { count: state.toc.length })}
          onClose={handlers.toggleToc}
          actions={
            state.canRefresh ? (
              <IconButton
                icon="refresh"
                label={t('reader.chrome.refreshToc')}
                disabled={state.refreshing || state.refreshingChapter || state.navigating}
                onClick={() => handlers.onRefresh?.()}
              />
            ) : null
          }
        >
          {state.toc.length === 0 ? (
            <div className="empty-state">{t('reader.chrome.noToc')}</div>
          ) : (
            <ul className="toc-list" ref={revealCurrentChapter}>
              {state.toc.map((entry, index) => {
                // A entry the loaded window cannot reach is *marked*, not hidden and
                // not silently inert. It is a real chapter of the book, so removing
                // it would make the list disagree with the chapter count in the
                // header; and leaving it looking tappable is how the panel accepts a
                // tap and does nothing, which reads as a broken panel.
                if (hiddenDepth !== null && entry.depth > hiddenDepth) return null;
                hiddenDepth = null;
                const hasChildren = (state.toc[index + 1]?.depth ?? -1) > entry.depth;
                if (hasChildren && collapsed.has(entry.id)) hiddenDepth = entry.depth;
                const reachable = entry.spine !== undefined && entry.spine >= 0;
                const heading = entry.volume && entry.volume !== state.toc[index - 1]?.volume ? entry.volume : '';
                return (
                  <Fragment key={entry.id + index}>
                    {heading && (
                      <li className="toc-volume" role="presentation">
                        {heading}
                      </li>
                    )}
                    <li data-section={entry.id}>
                      {hasChildren && (
                        <button
                          className="toc-collapse"
                          aria-label={t(collapsed.has(entry.id) ? 'reader.chrome.expand' : 'reader.chrome.collapse', {
                            label: entry.label,
                          })}
                          aria-expanded={!collapsed.has(entry.id)}
                          onClick={() => {
                            const next = new Set(collapsed);
                            if (next.has(entry.id)) next.delete(entry.id);
                            else next.add(entry.id);
                            setCollapsed(next);
                          }}
                        >
                          <Icon name={collapsed.has(entry.id) ? 'chevron-right' : 'chevron-down'} size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-current={entry.id.split('#')[0] === state.currentSectionId}
                        data-unreachable={reachable ? undefined : 'true'}
                        disabled={!reachable}
                        title={reachable ? undefined : t('reader.chrome.unreachable')}
                        style={entry.depth > 0 ? { paddingInlineStart: `${0.6 + entry.depth * 0.9}rem` } : undefined}
                        onClick={() => handlers.onTocEntry(entry.id)}
                      >
                        <span className="toc-index">{index + 1}</span>
                        <span className="toc-label">
                          {entry.label}
                          {entry.note && <small className="toc-note">{entry.note}</small>}
                        </span>
                      </button>
                    </li>
                  </Fragment>
                );
              })}
            </ul>
          )}
        </Sheet>
      ) : null}

      <FloatingNotice message={state.switching ? t('reader.chrome.switching') : ''} busy />
      {state.alternatives && (
        <Sheet title={t('reader.chrome.switchSource')} onClose={() => handlers.onCancelSwitch?.()}>
          <section className="source-switch" aria-label={t('reader.chrome.switchSource')}>
            <div className="source-switch-status" role="status">
              <span>
                {state.alternativesSearching
                  ? t('reader.chrome.alternativesSearching')
                  : t('reader.chrome.alternativesDone')}
              </span>
              <strong>{t('reader.chrome.alternativesCount', { count: state.alternatives.items.length })}</strong>
              {state.alternativesSearching && state.alternatives.batch && (
                <progress
                  aria-label={t('reader.chrome.alternativesProgress')}
                  max={Math.max(1, state.alternatives.batch.total)}
                  value={state.alternatives.batch.completed}
                />
              )}
            </div>
            <p className="source-switch-hint">{t('reader.chrome.alternativesHint')}</p>
            {!state.alternatives.items.length && !state.alternativesSearching && (
              <p className="catalog-empty">{t('reader.chrome.alternativesNone')}</p>
            )}
            <div className="source-switch-list">
              {state.alternatives.items.map((entry) => (
                <button
                  type="button"
                  className="source-switch-card"
                  key={entry.ref}
                  aria-label={t('reader.chrome.alternativeOpen', { name: entry.sourceName || entry.title })}
                  disabled={state.switching === true}
                  onClick={() => handlers.onAlternative?.(entry.ref, entry.title)}
                >
                  <span className="source-switch-card-heading">
                    <strong>{entry.sourceName || t('reader.chrome.unnamedSource')}</strong>
                    <Icon name="chevron-right" />
                  </span>
                  <span className="source-switch-book">
                    {entry.title}
                    <span> · {entry.authors?.join(' / ') || t('reader.chrome.unknownAuthor')}</span>
                  </span>
                  <span className="source-switch-chapter">
                    <span>{t('reader.chrome.latest')}</span>
                    {entry.latestChapter || t('reader.chrome.noChapterInfo')}
                  </span>
                  {state.alternativeChecks?.[entry.ref] && (
                    <span className="source-switch-chapter">
                      {t('reader.chrome.checked', { chapter: state.alternativeChecks[entry.ref]!.chapter })}
                      {state.alternativeChecks[entry.ref]!.quality
                        ? t('reader.chrome.checkedQuality', {
                            characters: t('reader.chrome.characters', {
                              count: state.alternativeChecks[entry.ref]!.quality!.characters,
                            }),
                            ms: state.alternativeChecks[entry.ref]!.quality!.elapsedMs,
                          })
                        : state.alternativeChecks[entry.ref]!.error}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {!!state.alternatives.errors?.length && (
              <CatalogFeedback page={state.alternatives} merged compact searching={!!state.alternativesSearching} />
            )}
            {state.alternativeChapters && (
              <Sheet
                title={t('reader.chrome.pickChapter')}
                size="compact"
                busy={!!state.switching}
                onClose={() => handlers.onCancelAlternative?.()}
              >
                <div className="alternative-preview">
                  <h4>{state.alternativeTitle}</h4>
                  <label>
                    {t('reader.chrome.chapterAfterSwitch')}
                    <Select
                      value={state.alternativeChapter ?? ''}
                      disabled={state.switching === true}
                      onChange={(event) => handlers.onAlternativeChapter?.(event.currentTarget.value)}
                    >
                      <option key="empty" value="">
                        {t('reader.chrome.chooseChapter')}
                      </option>
                      {state.alternativeChapters.map((chapter) => (
                        <option key={chapter.id} value={chapter.id}>
                          {chapter.title}
                        </option>
                      ))}
                    </Select>
                  </label>
                  {state.alternativeLatest && (
                    <p>{t('reader.chrome.latestChapter', { title: state.alternativeLatest })}</p>
                  )}
                  <Button
                    disabled={state.switching || state.alternativeQualityBusy || !state.alternativeChapter}
                    onClick={() => handlers.onCheckAlternative?.()}
                  >
                    {state.alternativeQualityBusy ? t('reader.chrome.checking') : t('reader.chrome.check')}
                  </Button>
                  {state.alternativeQuality && (
                    <div role="status" className="chapter-quality">
                      <strong>{t('reader.chrome.checkPassed')}</strong>
                      <p>
                        {t('reader.chrome.checkDetails', {
                          characters: t('reader.chrome.characters', { count: state.alternativeQuality.characters }),
                          images: t('reader.chrome.images', { count: state.alternativeQuality.images }),
                          size: (state.alternativeQuality.bytes / 1024).toFixed(1),
                          ms: state.alternativeQuality.elapsedMs,
                        })}
                      </p>
                      <p>{t('reader.chrome.checkCaveat')}</p>
                    </div>
                  )}
                  {state.alternativeQualityError && <p role="alert">{state.alternativeQualityError}</p>}
                  <Button
                    type="button"
                    disabled={state.switching || state.alternativeQualityBusy || !state.alternativeChapter}
                    onClick={() => handlers.onSwitchSource?.()}
                  >
                    {t('reader.chrome.confirmSwitch')}
                  </Button>
                </div>
              </Sheet>
            )}
          </section>
        </Sheet>
      )}

      {state.settingsOpen ? (
        <Sheet
          className={tab === 'speech' ? 'speech-sheet' : ''}
          title={
            tab === 'appearance'
              ? t('reader.chrome.appearance')
              : tab === 'speech'
                ? t('reader.chrome.speech')
                : t('reader.chrome.readingSettings')
          }
          onClose={() => handlers.toggleSettings(tab)}
        >
          {tab === 'speech' ? (
            <SpeechSettings state={state} handlers={handlers} />
          ) : (
            <SettingsBody state={state} handlers={handlers} />
          )}
        </Sheet>
      ) : null}
    </>
  );
}

function BilingualCssEditor({ saved, onSave }: { saved: string; onSave(css: string): void }): JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState(saved);
  return (
    <div className="field is-stacked">
      <label htmlFor={id}>{t('reader.bilingual.css')}</label>
      <textarea
        id={id}
        aria-describedby={`${id}-hint`}
        rows={3}
        maxLength={BILINGUAL_CSS_LIMIT}
        value={draft}
        placeholder="color: var(--reader-accent);"
        spellCheck={false}
        dir="ltr"
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
      <small id={`${id}-hint`} className="muted">
        {t('reader.bilingual.cssHint')}
      </small>
      <Button disabled={draft.trim() === saved} onClick={() => onSave(draft.trim())}>
        {t('common.action.save')}
      </Button>
    </div>
  );
}

/**
 * Puts the stage in the tree without owning it.
 *
 * `dangerouslySetInnerHTML` is the wrong tool here — it would replace the node
 * React renders rather than keep this one. A ref callback that appends the
 * element the screen kept across renders is the honest version: the tree decides
 * *where* the stage sits (between the status line and the footer, which is where
 * its stacking context comes from) and the screen owns its contents.
 */
/**
 * 阅读记录: the places this account has been in the book, on any device, newest first.
 * A jump — a mistapped 目录 entry, a stale device, a clock that ran ahead — overwrote the
 * one saved position for good; here the place before it is one press away.
 */
function ReadingHistory({ state, handlers }: { state: ChromeState; handlers: ChromeHandlers }): JSX.Element | null {
  if (!state.historyState) return null;
  return (
    <section className="reading-history" aria-label={t('reader.history.title')}>
      <h4>{t('reader.history.title')}</h4>
      {state.historyState === 'loading' && (
        <p className="muted" role="status">
          {t('reader.history.loading')}
        </p>
      )}
      {state.historyState === 'offline' && <p className="muted">{t('reader.history.offline')}</p>}
      {state.historyState === 'error' && (
        <p className="muted" role="alert">
          {t('reader.history.failed')}{' '}
          <Button onClick={() => handlers.onRetryHistory?.()}>{t('common.action.retry')}</Button>
        </p>
      )}
      {state.historyState === 'ready' &&
        (state.history?.length ? (
          <ul>
            {state.history.map((entry, index) => {
              const current = entry.locator === state.historyCurrent;
              return (
                <li key={`${entry.updatedAt}-${index}`}>
                  <button
                    type="button"
                    disabled={current}
                    aria-current={current ? 'location' : undefined}
                    onClick={() => handlers.onRestoreHistory?.(entry.locator)}
                  >
                    <strong>{entry.chapterTitle || t('reader.history.untitledChapter')}</strong>
                    <small>
                      {Math.round(Math.max(0, Math.min(1, entry.percentage)) * 100)}% ·{' '}
                      {entry.device || t('reader.history.unknownDevice')} · {formatDate(entry.updatedAt)}
                    </small>
                    {current && <span className="reading-history-current">{t('reader.history.current')}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">{t('reader.history.empty')}</p>
        ))}
    </section>
  );
}

/**
 * Opens the 目录 at the chapter being read: in a long serial the reader is in
 * chapter 800, and a list that opens at chapter 1 hides both where they are and
 * everything near it. Runs once, when the list mounts with the sheet.
 */
function revealCurrentChapter(list: HTMLUListElement | null): void {
  const current = list?.querySelector<HTMLElement>('button[aria-current=true]');
  if (!current) return;
  current.scrollIntoView?.({ block: 'center' });
  current.focus({ preventScroll: true });
}

function StageHost({ stage }: { stage: HTMLElement }): JSX.Element {
  return (
    <div
      className="stage-host"
      ref={(node) => {
        // A ref callback fires with `null` on unmount; only the mount case moves
        // the node, because moving it on unmount would take it out of the screen
        // the router is about to replace it in.
        if (node && stage.parentElement !== node) node.append(stage);
      }}
    />
  );
}

function SettingsBody({ state, handlers }: { state: ChromeState; handlers: ChromeHandlers }): JSX.Element {
  return (
    <>
      {(state.settingsTab ?? 'behavior') === 'appearance' ? (
        <>
          {/* Most-used first. Size, spacing, theme and brightness are what a reader opens
          this sheet to change, so they fill its first screen; the rows that are set once
          and left alone are folded underneath instead of pushing these below the fold. */}
          <PaperRow
            state={state}
            surface={handlers.theme().surface}
            onChange={(paper) => handlers.onSetting({ paper })}
          />
          {state.paper !== 'theme' && state.paper !== 'night' && state.paper !== undefined ? (
            <SwitchRow
              label={t('reader.settings.paperFollowsDark')}
              hint={t('reader.settings.paperFollowsDarkHint')}
              checked={state.paperFollowsDark ?? true}
              onChange={(value) => handlers.onSetting({ paperFollowsDark: value })}
            />
          ) : null}
          {state.layout !== 'fixed' ? (
            <>
              <SliderRow
                label={t('reader.settings.fontSize')}
                value={state.fontScale}
                min={0.8}
                max={2.2}
                step={0.05}
                format={(value) => `${Math.round(value * 100)}%`}
                onChange={(value) => handlers.onSetting({ fontScale: value })}
              />
              <SegmentedRow
                label={t('reader.settings.lineHeight')}
                options={LINE_HEIGHT_LADDER.map((value) => ({
                  value,
                  label: value === 'inherit' ? t('reader.settings.original') : value,
                }))}
                value={state.lineHeight}
                onChange={(value) => handlers.onSetting({ lineHeight: value })}
              />
            </>
          ) : null}
          <ReadingThemeRow
            label={t('reader.settings.theme')}
            state={handlers.theme()}
            onChange={(reading) => handlers.onTheme({ reading })}
          />
          <SegmentedRow
            label={t('reader.settings.mode')}
            options={modeOptions()}
            value={handlers.theme().preference.mode}
            onChange={(value) => {
              const mode = value as ModePreference;
              handlers.onTheme(mode === 'system' ? { mode } : { mode, theme: handlers.theme().app.theme });
            }}
          />
          <SliderRow
            label={t('reader.settings.brightness')}
            value={state.brightness}
            min={0.35}
            max={1}
            step={0.05}
            format={(value) => `${Math.round(value * 100)}%`}
            onChange={(value) => handlers.onSetting({ brightness: value })}
          />

          {/* Plain text is the one format with no typography of its own, so its indent, gap
          and encoding rows live with the other typography rows. They are absent for every
          other format, where the answer to all three is "whatever the book said". */}
          {state.layout !== 'fixed' || state.showTxtRows ? (
            <FoldSection title={t('reader.settings.moreTypography')} hint={t('reader.settings.moreTypographyHint')}>
              {state.layout !== 'fixed' ? (
                <>
                  <SliderRow
                    label={t('reader.settings.margin')}
                    value={state.pageMargin}
                    min={0}
                    max={4}
                    step={0.25}
                    format={(value) => `${value.toFixed(2)}rem`}
                    onChange={(value) => handlers.onSetting({ pageMargin: value })}
                  />
                  <SegmentedRow
                    label={t('reader.settings.align')}
                    options={[
                      { value: 'inherit', label: t('reader.settings.original') },
                      { value: 'start', label: t('reader.settings.alignStart') },
                      { value: 'justify', label: t('reader.settings.alignJustify') },
                    ]}
                    value={state.textAlign}
                    onChange={(value) => handlers.onSetting({ textAlign: value as AppSettings['textAlign'] })}
                  />
                  {/* The stacks are the ones a Chinese reading app is expected to offer: a
          system stack, two serif faces that are actually present on phones, and
          "原书" which is the default and means "do not touch the book's stack". */}
                  <SelectRow
                    label={t('reader.settings.font')}
                    options={[
                      { value: 'inherit', label: t('reader.settings.original') },
                      {
                        value: 'system-ui, -apple-system, "Noto Sans SC", sans-serif',
                        label: t('reader.settings.fontSans'),
                      },
                      {
                        value: '"Songti SC", "Noto Serif SC", "Source Han Serif SC", SimSun, serif',
                        label: t('reader.settings.fontSong'),
                      },
                      { value: '"Kaiti SC", KaiTi, "Noto Serif SC", serif', label: t('reader.settings.fontKai') },
                      {
                        value: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
                        label: t('reader.settings.fontPingFang'),
                      },
                    ]}
                    value={state.fontFamily}
                    onChange={(value) => handlers.onSetting({ fontFamily: value })}
                  />
                </>
              ) : null}
              {state.showTxtRows ? (
                <>
                  <SectionTitle>{t('reader.settings.body')}</SectionTitle>
                  <SliderRow
                    label={t('reader.settings.indent')}
                    value={state.txtIndent}
                    min={0}
                    max={4}
                    step={0.25}
                    format={(value) =>
                      value === 0 ? t('reader.settings.none') : t('reader.settings.ems', { value: value.toFixed(2) })
                    }
                    onChange={(value) => handlers.onSetting({ txtIndent: value })}
                  />
                  <SliderRow
                    label={t('reader.settings.paragraphGap')}
                    value={state.txtParagraphGap}
                    min={0}
                    max={1.5}
                    step={0.05}
                    format={(value) =>
                      value === 0 ? t('reader.settings.none') : t('reader.settings.ems', { value: value.toFixed(2) })
                    }
                    onChange={(value) => handlers.onSetting({ txtParagraphGap: value })}
                  />
                  <SelectRow
                    label={t('reader.settings.txtEncoding')}
                    options={[
                      { value: '', label: t('reader.settings.autoDetect') },
                      { value: 'utf-8', label: 'utf-8' },
                      { value: 'gb18030', label: 'gb18030' },
                      { value: 'big5', label: 'big5' },
                      { value: 'shift_jis', label: 'shift_jis' },
                      { value: 'euc-jp', label: 'euc-jp' },
                      { value: 'euc-kr', label: 'euc-kr' },
                      { value: 'utf-16le', label: 'utf-16le' },
                      { value: 'utf-16be', label: 'utf-16be' },
                    ]}
                    value={state.txtEncoding}
                    onChange={(value) => handlers.onSetting({ txtEncoding: value })}
                  />
                </>
              ) : null}
            </FoldSection>
          ) : null}
          <FoldSection title={t('reader.settings.readouts')} hint={t('reader.settings.readoutsHint')}>
            {READOUT_FIELDS.map(({ key, label }) => (
              <SelectRow
                key={key}
                label={label}
                options={READOUT_OPTIONS}
                value={state[key] ?? DEFAULT_APP_SETTINGS[key]}
                onChange={(value) => handlers.onSetting({ [key]: value as ReadoutMode })}
              />
            ))}
          </FoldSection>
        </>
      ) : (
        <>
          {state.layout !== 'fixed' ? (
            <SegmentedRow
              label={t('reader.settings.flow')}
              options={[
                { value: 'scroll', label: t('reader.settings.flowScroll') },
                { value: 'paged', label: t('reader.settings.flowPaged') },
              ]}
              value={state.mode}
              onChange={(value) => handlers.onSetting({ mode: value as AppSettings['mode'] })}
            />
          ) : null}
          {/* A segmented row like its neighbours, so the label and the control sit on the
          same two edges as every other row of this panel. */}
          {state.layout !== 'fixed' && state.mode === 'scroll' ? (
            <SegmentedRow
              label={t('reader.settings.focus')}
              options={[
                { value: 'off', label: t('reader.settings.off') },
                { value: 'on', label: t('reader.settings.on') },
              ]}
              value={state.focusMode === true ? 'on' : 'off'}
              onChange={(value) => handlers.onSetting({ focus: value === 'on' })}
            />
          ) : null}
          <SegmentedRow
            label={t('reader.settings.animation')}
            options={[
              { value: 'slide', label: t('reader.settings.animationSlide') },
              { value: 'fade', label: t('reader.settings.animationFade') },
              { value: 'none', label: t('reader.settings.none') },
            ]}
            value={state.pageAnimation}
            onChange={(value) => handlers.onSetting({ pageAnimation: value as AppSettings['pageAnimation'] })}
          />
          {/* Rows that only apply to some books. The old panel built every row and
          then hid the irrelevant ones by hand after each open; here they are
          simply not part of the tree. */}
          {state.pdfMode !== 'none' && handlers.onPdfMode ? (
            <>
              <SegmentedRow
                label={t('reader.settings.pdfMode')}
                options={[
                  { value: 'pdfjs', label: t('reader.settings.pdfPages') },
                  { value: 'enhanced', label: t('reader.settings.pdfEnhanced') },
                ]}
                value={state.pdfMode}
                disabled={state.pdfModeBusy}
                onChange={(value) => handlers.onPdfMode!(value as 'pdfjs' | 'enhanced')}
              />
              <p className="reader-setting-hint">
                {state.pdfMode === 'enhanced'
                  ? t('reader.settings.pdfEnhancedHint')
                  : t('reader.settings.pdfPagesHint')}
              </p>
            </>
          ) : null}
          {state.showFitRow ? (
            <SegmentedRow
              label={t('reader.settings.fit')}
              options={[
                { value: 'contain', label: t('reader.settings.fitContain') },
                { value: 'width', label: t('reader.settings.fitWidth') },
              ]}
              value={state.fit}
              onChange={(value) => handlers.onSetting({ fit: value as AppSettings['fit'] })}
            />
          ) : null}
          {state.showDirectionRow ? (
            <SegmentedRow
              label={t('reader.settings.direction')}
              options={[
                { value: 'ltr', label: t('reader.settings.ltr') },
                { value: 'rtl', label: t('reader.settings.rtl') },
              ]}
              value={state.comicDirection}
              onChange={(value) => handlers.onSetting({ comicDirection: value as AppSettings['comicDirection'] })}
            />
          ) : null}
          {/* Set once, then left alone: the rows a reader changes between books stay on the
          first screen, and these two open on demand (ui.md §3.10). */}
          <FoldSection
            title={t('reader.settings.tapZones')}
            hint={tapZonesAreDefault(state) ? t('reader.settings.default') : t('reader.settings.customized')}
          >
            <TapZoneEditor
              grid={normalizeTapZones(state.tapZones, state.tapZone)}
              onChange={(tapZones) => handlers.onSetting({ tapZones })}
            />
          </FoldSection>
          <FoldSection title={t('reader.settings.eink')} hint={t('reader.settings.einkHint')}>
            <Button
              onClick={() => {
                handlers.onSetting({ pageAnimation: 'none', mode: 'paged' });
                handlers.onTheme({ reading: 'gray', mode: 'light', theme: handlers.theme().app.theme });
              }}
            >
              {t('reader.settings.einkApply')}
            </Button>
            <p className="muted">{t('reader.settings.einkNote')}</p>
          </FoldSection>
        </>
      )}
    </>
  );
}

function tapZonesAreDefault(state: ChromeState): boolean {
  const standard = tapZonePreset('standard');
  return normalizeTapZones(state.tapZones, state.tapZone).every((action, index) => action === standard[index]);
}

/**
 * The read-aloud section.
 *
 * Which rows exist depends on the engine, and the dependency is stated rather
 * than hidden: pitch has no meaning for synthesised audio, a voice list is empty
 * for HTTP until the server answers, and "系统语音（原生）" does not exist in a
 * browser. A row that cannot do anything is omitted instead of shown disabled — a
 * disabled control tells the reader something is broken, and usually nothing is.
 */
function SpeechSettings({ state, handlers }: { state: ChromeState; handlers: ChromeHandlers }): JSX.Element {
  if (state.speechUnavailable) {
    return <div className="notice">{t('reader.speech.unavailable')}</div>;
  }
  const RATE_PRESETS = [0.8, 1, 1.2, 1.5, 2];
  const rates = RATE_PRESETS.includes(state.ttsRate)
    ? RATE_PRESETS
    : [...RATE_PRESETS, state.ttsRate].sort((a, b) => a - b);
  return (
    <>
      <SpeechBar state={state.tts} chapterLabel={state.chapterLabel} handlers={handlers} />
      {/* The engine picker only appears when there is a choice to make. One
          engine is not a setting. */}
      {state.showEngineRow ? (
        <SelectRow
          label={t('reader.speech.engine')}
          options={state.engineOptions}
          value={state.ttsEngine}
          onChange={(value) => handlers.onSwitchEngine(value as AppSettings['ttsEngine'])}
        />
      ) : null}
      <div className="speech-rate">
        <SegmentedRow
          label={t('reader.speech.rate')}
          options={rates.map((value) => ({
            value: String(value),
            label: `${RATE_PRESETS.includes(value) ? value.toFixed(1) : value}×`,
          }))}
          value={String(state.ttsRate)}
          onChange={(value) => handlers.onSpeechSetting({ ttsRate: Number(value) })}
        />
      </div>
      {state.showVoiceRow ? (
        <SelectRow
          label={t('reader.speech.voice')}
          options={state.voices}
          value={state.ttsVoice}
          onChange={handlers.onVoice}
        />
      ) : null}
      <SegmentedRow
        label={t('reader.speech.chapterEnd')}
        options={[
          { value: 'auto', label: t('reader.speech.continue') },
          { value: 'stop', label: t('reader.speech.stop') },
        ]}
        value={state.ttsAutoAdvance ? 'auto' : 'stop'}
        onChange={(value) => handlers.onSpeechSetting({ ttsAutoAdvance: value === 'auto' })}
      />
      <FoldSection
        title={t('reader.speech.more')}
        hint={state.showPitchRow ? t('reader.speech.moreHintPitch') : t('reader.speech.volume')}
      >
        {state.showPitchRow ? (
          <SliderRow
            label={t('reader.speech.pitch')}
            value={state.ttsPitch}
            min={0.5}
            max={2}
            step={0.1}
            format={(value) => value.toFixed(1)}
            onChange={(value) => handlers.onSpeechSetting({ ttsPitch: value })}
          />
        ) : null}
        <SliderRow
          label={t('reader.speech.volume')}
          value={state.ttsVolume}
          min={0}
          max={1}
          step={0.05}
          format={(value) => `${Math.round(value * 100)}%`}
          onChange={(value) => handlers.onSpeechSetting({ ttsVolume: value })}
        />
      </FoldSection>
    </>
  );
}

/**
 * The read-aloud bar.
 *
 * A separate strip rather than a row inside the footer, for a reason that only
 * shows up in use: the footer is toggled off with the chrome, and a reader
 * listening to a book while walking wants to keep the controls reachable without
 * the header covering the text. The bar is therefore tied to the *engine's*
 * state, not to the chrome's.
 */
function SpeechBar({
  state,
  chapterLabel,
  handlers,
}: {
  state: SpeechBarState;
  chapterLabel: string;
  handlers: ChromeHandlers;
}): JSX.Element {
  const total = Math.max(0, state.sentenceTotal || state.total);
  const max = Math.max(0, total - 1);
  const value = Math.max(0, state.sentenceIndex >= 0 ? state.sentenceIndex : state.index);
  const playing = state.state === 'playing';
  return (
    <div className="tts-bar" data-state={state.state} role="group" aria-label={t('reader.speech.controls')}>
      <div className="tts-row tts-progress">
        <div className="tts-heading">
          <span className="tts-text" title={chapterLabel || state.label}>
            {chapterLabel || state.label}
          </span>
          <span className="tts-position">
            {t('reader.speech.position', { index: total ? Math.min(value + 1, total) : 0, total })}
          </span>
        </div>
        <input
          className="tts-range"
          type="range"
          min={0}
          max={max}
          step={1}
          value={value}
          aria-label={t('reader.speech.progress')}
          disabled={!state.active || total === 0}
          onInput={(event) => handlers.onSpeechScrub(Number((event.currentTarget as HTMLInputElement).value))}
        />
      </div>
      <div className="tts-row tts-controls">
        <IconButton
          label={t('reader.speech.restart')}
          title={t('reader.speech.restart')}
          icon="refresh"
          className="tts-restart"
          disabled={!state.active}
          onClick={handlers.onSpeakFromHere}
        />
        <div className="tts-transport">
          <IconButton
            label={t('reader.speech.previous')}
            icon="step-backward"
            disabled={!state.active}
            onClick={handlers.onSpeechPrevious}
          />
          <IconButton
            label={
              !state.active
                ? t('reader.speech.startHere')
                : playing
                  ? t('reader.speech.pause')
                  : t('reader.speech.resume')
            }
            icon={playing ? 'pause' : 'play'}
            className="tts-toggle"
            onClick={state.active ? handlers.onSpeechToggle : handlers.onSpeakFromHere}
          />
          <IconButton
            label={t('reader.speech.next')}
            icon="step-forward"
            disabled={!state.active}
            onClick={handlers.onSpeechNext}
          />
        </div>
        <IconButton
          label={t('reader.speech.stop')}
          title={t('reader.speech.stop')}
          icon="stop"
          className="tts-stop"
          disabled={!state.active}
          onClick={handlers.onStopSpeech}
        />
      </div>
    </div>
  );
}

function SegmentedRow({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
}): JSX.Element {
  return (
    <div className="field">
      <label>{label}</label>
      <div className="segmented" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            aria-pressed={option.value === value}
            disabled={disabled}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface ReaderThemeState {
  preference: ThemePreference;
  app: { theme: AppThemeId; mode: ThemeMode };
  reading: ResolvedTheme;
  /** The reading theme and paper together: what the reading screen actually wears. */
  surface: ReaderSurface;
}

/**
 * The reading paper (阅读纸色), drawn in each paper's own colours: 跟随主题 is the
 * reading theme's page, then 白纸, 暖黄, 浅绿, 灰调, 夜间. A reader setting, per device.
 */
function PaperRow({
  state,
  surface,
  onChange,
}: {
  state: ChromeState;
  surface: ReaderSurface;
  onChange(paper: ReaderPaper): void;
}): JSX.Element {
  const current = state.paper ?? 'theme';
  const themed =
    themes[surface.theme][surface.paper ? (readerPapers[surface.paper].dark ? 'dark' : 'light') : surface.mode];
  const options: Array<{ value: ReaderPaper; label: string; bg: string; ink: string; line: string }> = [
    { value: 'theme', label: t('reader.settings.paperTheme'), bg: themed.bg, ink: themed.ink, line: themed.line },
    ...paperIds.map((id) => ({
      value: id,
      label: readerPapers[id].name,
      bg: readerPapers[id].bg,
      ink: readerPapers[id].ink,
      line: readerPapers[id].line,
    })),
  ];
  return (
    <div className="field is-stacked">
      <label>{t('reader.settings.paper')}</label>
      <div className="theme-swatches paper-swatches" role="group" aria-label={t('reader.settings.paper')}>
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            className="theme-swatch"
            aria-pressed={current === option.value}
            onClick={() => onChange(option.value)}
          >
            <span
              className="theme-swatch-chip"
              aria-hidden="true"
              style={{ background: option.bg, color: option.ink, '--chip-line': option.line } as CSSProperties}
            >
              Aa
            </span>
            <span className="theme-swatch-label">{option.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const modeOptions = () => [
  { value: 'system', label: t('reader.settings.modeSystem') },
  { value: 'light', label: t('reader.settings.modeLight') },
  { value: 'dark', label: t('reader.settings.modeDark') },
];

/**
 * The reading theme, drawn as swatches in each theme's own paper and ink for the
 * current light/dark mode, so the choice is seen, not decoded from a name: 跟随应用 wears the app
 * theme, 黑白灰 is the reading-only theme. The app theme itself is chosen in 外观与主题.
 */
function ReadingThemeRow({
  label,
  state,
  onChange,
}: {
  label: string;
  state: ReaderThemeState;
  onChange(reading: ThemePreference['reading']): void;
}): JSX.Element {
  const options = [
    { value: 'app' as const, label: t('reader.settings.themeApp'), id: state.app.theme },
    { value: 'gray' as const, label: themes.gray.name, id: 'gray' as const },
  ];
  return (
    <div className="field is-stacked">
      <label>{label}</label>
      <div className="theme-swatches" role="group" aria-label={label}>
        {options.map((option) => {
          const current = themes[option.id][state.reading.mode];
          return (
            <button
              type="button"
              key={option.value}
              className="theme-swatch"
              aria-pressed={state.preference.reading === option.value}
              onClick={() => onChange(option.value)}
            >
              <span
                className="theme-swatch-chip"
                aria-hidden="true"
                style={{ background: current.bg, color: current.ink, '--chip-line': current.line } as CSSProperties}
              >
                Aa
              </span>
              <span className="theme-swatch-label">{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Rows that are set once and left alone. A native <details>: keyboard and screen-reader behaviour for free. */
const TAP_CELL_NAMES = [
  'reader.tapZones.cell.topLeft',
  'reader.tapZones.cell.top',
  'reader.tapZones.cell.topRight',
  'reader.tapZones.cell.left',
  'reader.tapZones.cell.center',
  'reader.tapZones.cell.right',
  'reader.tapZones.cell.bottomLeft',
  'reader.tapZones.cell.bottom',
  'reader.tapZones.cell.bottomRight',
] as const satisfies readonly MessageKey[];

/**
 * 点击区域设置: the page as nine cells, each a menu of what a tap there does.
 *
 * Drawn as a small page rather than a list of nine selects, because the question
 * the reader is answering is spatial — "what happens when my thumb lands *there*" —
 * and a list makes them translate every row back into a position. The last 菜单
 * cell cannot be changed to anything else (the menu says why): without one the
 * bars, and this panel, could not be reached again by a tap.
 */
function TapZoneEditor({ grid, onChange }: { grid: TapZoneGrid; onChange(grid: TapZoneGrid): void }): JSX.Element {
  const set = (index: number, action: TapZoneGrid[number]) => {
    const next = [...grid];
    next[index] = action;
    onChange(next);
  };
  const mirrored = grid.map((_, index) => grid[index - (index % 3) + (2 - (index % 3))]!);
  const isDefault = grid.every((action, index) => action === tapZonePreset('standard')[index]);
  return (
    <section className="tap-zones" aria-label={t('reader.tapZones.label')}>
      <div className="tap-zones-head">
        <span className="tap-zones-title">{t('reader.tapZones.title')}</span>
        <Button className="tap-zones-action" onClick={() => onChange(mirrored)}>
          {t('reader.tapZones.mirror')}
        </Button>
        <Button className="tap-zones-action" disabled={isDefault} onClick={() => onChange(tapZonePreset('standard'))}>
          {t('reader.tapZones.reset')}
        </Button>
      </div>
      <div className="tap-zones-grid">
        {grid.map((action, index) => {
          const locked = isLastMenuCell(grid, index);
          const name = t(TAP_CELL_NAMES[index]!);
          return (
            <ActionMenu
              key={index}
              className={`tap-zone-cell is-${action}`}
              label={t('reader.tapZones.cellLabel', { cell: name, action: tapActionLabel(action) })}
              title={t('reader.tapZones.cellTitle', { cell: name })}
              icon={TAP_ACTIONS.find((item) => item.value === action)?.icon ?? 'close'}
              text={tapActionLabel(action)}
              items={TAP_ACTIONS.map((item) => ({
                label: item.label,
                checked: item.value === action,
                disabled: locked && item.value !== 'menu',
                ...(locked && item.value !== 'menu' ? { description: t('reader.tapZones.keepMenu') } : {}),
                onSelect: () => set(index, item.value),
              }))}
            />
          );
        })}
      </div>
      <p className="muted">{t('reader.tapZones.hint')}</p>
    </section>
  );
}

function FoldSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }): JSX.Element {
  return (
    <details className="panel-fold">
      <summary>
        <span className="panel-fold-title">{title}</span>
        {hint ? <span className="panel-fold-hint">{hint}</span> : null}
      </summary>
      <div className="panel-fold-body">{children}</div>
    </details>
  );
}

/** A labelled range input whose value label follows the drag. */
function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format(value: number): string;
  onChange(value: number): void;
}): JSX.Element {
  return (
    <div className="field">
      <label>
        {label} {format(value)}
      </label>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={format(value)}
        min={min}
        max={max}
        step={step}
        value={value}
        onInput={(event) => onChange(Number((event.currentTarget as HTMLInputElement).value))}
      />
    </div>
  );
}

/**
 * The slider for a comic, whose chapters are its pages (one image each): it moves
 * through the whole book, not "this chapter's pages", which for a comic is always 1.
 * The label follows the thumb; the page opens when the thumb is let go, so dragging
 * across 200 pages decodes one image instead of 200.
 */
function PageScrubber({
  page,
  count,
  disabled,
  onCommit,
}: {
  page: number;
  count: number;
  disabled: boolean;
  onCommit(page: number): void;
}): JSX.Element {
  const [draft, setDraft] = useState(page);
  const label = t('reader.chrome.pageOfBook', { page: draft, pages: count });
  const commit = () => {
    if (draft !== page) onCommit(draft);
  };
  return (
    <div className="reader-scrub">
      <input
        className="progress-scrubber"
        type="range"
        min={1}
        max={Math.max(1, count)}
        step={1}
        value={draft}
        aria-label={t('reader.chrome.pageNumber')}
        aria-valuetext={label}
        disabled={count <= 1 || disabled}
        onInput={(event) => setDraft(Number((event.currentTarget as HTMLInputElement).value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="progress-page">{label}</span>
    </div>
  );
}

/** A labelled native select, for the lists that outgrow a segmented control. */
function SelectRow({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange(value: string): void;
}): JSX.Element {
  return (
    <div className="field">
      <label>{label}</label>
      <Select
        aria-label={label}
        value={value}
        onChange={(event) => onChange((event.currentTarget as HTMLSelectElement).value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

/**
 * One control in the top bar.
 *
 * An icon **over** a name, matching the reference: the label is not a tooltip and
 * not an `aria-label` alone, it is drawn, because the icons here are not universal
 * (a "目录" list glyph and a "设置" slider glyph read as the same thing when there
 * is no word under them). Centred, equal-width, and full-height so the whole
 * column of the bar is the target rather than the glyph.
 */
function TopButton({
  icon,
  label,
  onClick,
  pressed,
}: {
  icon: IconName;
  label: string;
  onClick(): void;
  pressed?: boolean;
}): JSX.Element {
  return (
    <button type="button" className="top-button" aria-label={label} aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} />
      <span className="top-button-label">{label}</span>
    </button>
  );
}

/**
 * One control on the immersion rail.
 *
 * Round, thumb-sized, and matched to the rail's own width: the rail is a column of
 * circles because a reader aiming at a 2.75rem disc in the margin hits it, while a
 * reader aiming at a 2.75rem square in a list of five does not.
 */
function RailButton({
  icon,
  label,
  onClick,
  pressed,
}: {
  icon: IconName;
  label: string;
  onClick(): void;
  /** Set for a control whose state the icon already shows, so it reports it too. */
  pressed?: boolean;
}): JSX.Element {
  return (
    <button
      type="button"
      className="rail-button"
      aria-label={label}
      title={label}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}

const LINE_HEIGHT_LADDER = ['inherit', '1.4', '1.6', '1.8', '2.1'];

export type { SpeechEngineKind };
