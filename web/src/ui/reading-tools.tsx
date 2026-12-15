import { Select } from './select.tsx';
import { Icon } from './icon.tsx';
import type { ReadingOverrides } from './reading-overrides.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmSheet, Sheet } from './sheet.tsx';
import type { ReaderApi } from '../api/client.ts';
import type { Manifest, Note } from '../api/types.ts';
import type { OfflineStore } from '../store/offline.ts';
import type { SyncEngine } from '../core/sync.ts';
import { PublicationCache } from '../store/publications.ts';
import { OfflineDownload, downloadsByChapter, type DownloadState } from '../core/offline-download.ts';
import {
  decodeAnchor,
  encodeAnchor,
  findText,
  type ReadingMap,
  type SearchHit,
  type TextAnchor,
} from './text-anchor.ts';
import { ApiError } from '../api/errors.ts';
import { newId } from '../core/id.ts';
import { FloatingNotice } from './floating-notice.tsx';
import { formatApiError, useI18n, type MessageKey } from '../shared/i18n/index.ts';
import { LocalizedError } from '../formats/localized-error.ts';
import { TXT_HEADING_PRESETS } from '../formats/txt.ts';

export interface SearchSection {
  id: string;
  title: string;
  /** Plain text (a PDF page), or chapter text matched without its ruby annotations. */
  text: string | ReadingMap;
}
export interface ReadingToolsProps {
  api: ReaderApi;
  cache: PublicationCache;
  offline: OfflineStore;
  sync: SyncEngine;
  manifest: Manifest;
  selection: TextAnchor | null;
  /** The selected text as read, without ruby annotations; a new note stores it instead of the raw quote. */
  readingQuote?(anchor: TextAnchor): string;
  locator: string;
  returnLocator: string;
  /** The chapter on screen, recorded on a new note so 读书笔记 can say where it is from. */
  chapterTitle?: string;
  sections(signal: AbortSignal): AsyncGenerator<SearchSection>;
  navigate(target: TextAnchor | string): Promise<void>;
  overrides: ReadingOverrides;
  saveOverrides(value: ReadingOverrides): Promise<void>;
  undoOverrides(): Promise<void>;
  previewHeadings(prefix: string): Promise<string[]>;
  onNotes(): void;
  onClose(): void;
  previewSpeech(): Promise<string>;
  stopPreview(): void;
}

type SearchMode = 'server' | 'layout' | 'pdf' | 'offline';
const SEARCH_MODE_LABELS = {
  server: 'reader.tools.search.mode.server',
  layout: 'reader.tools.search.mode.layout',
  pdf: 'reader.tools.search.mode.pdf',
  offline: 'reader.tools.search.mode.offline',
} as const satisfies Record<SearchMode, MessageKey>;

export function ReadingTools(props: ReadingToolsProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'search' | 'notes' | 'offline' | 'speech' | 'edit'>(
    props.selection ? 'notes' : 'search',
  );
  const [query, setQuery] = useState(''),
    [hits, setHits] = useState<SearchHit[]>([]);
  const [scanned, setScanned] = useState(0),
    [searching, setSearching] = useState(false);
  const [searchMode, setSearchMode] = useState<SearchMode>('server'),
    [searchTotal, setSearchTotal] = useState(0);
  const [searchFailures, setSearchFailures] = useState<Array<{ title: string; code: string }>>([]);
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [replacement, setReplacement] = useState(''),
    [prefix, setPrefix] = useState(props.overrides.headingPrefix);
  const [headingPreview, setHeadingPreview] = useState<string[] | null>(null),
    [saving, setSaving] = useState(false);
  async function edit(work: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    await action(work);
    if (alive.current) setSaving(false);
  }
  const [notes, setNotes] = useState<Note[]>(props.offline.notesFor(props.manifest.book.id));
  const [comment, setComment] = useState(''),
    [editing, setEditing] = useState<Note | null>(null);
  const [color, setColor] = useState('#ffd54f');
  const [composing, setComposing] = useState(!!props.selection);
  const [noteFilter, setNoteFilter] = useState<'all' | 'bookmark' | 'annotation'>('all');
  const [deleteId, setDeleteId] = useState('');
  const editorRef = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState(1),
    [to, setTo] = useState(downloadsByChapter(props.manifest) ? (props.manifest.content?.total ?? 1) : 1);
  const [downloadReady, setDownloadReady] = useState(false);
  const [download, setDownload] = useState<DownloadState | null>(null);
  const [usage, setUsage] = useState(0),
    [books, setBooks] = useState<Array<{ id: string; bytes: number }>>([]),
    [quota, setQuota] = useState(256);
  const [removeId, setRemoveId] = useState('');
  const [returnTo] = useState(props.returnLocator);
  const searchRun = useRef<AbortController | null>(null),
    alive = useRef(true);
  const task = useMemo(
    () =>
      new OfflineDownload(props.api, props.cache, props.manifest, (state) => {
        if (alive.current) setDownload(state);
      }),
    [],
  );
  const bookId = props.manifest.book.id;
  const rangedDownload = downloadsByChapter(props.manifest) && !props.overrides.headingPrefix;
  const visibleNotes = notes.filter(
    (note) => noteFilter === 'all' || (noteFilter === 'bookmark' ? note.type === 'bookmark' : note.type !== 'bookmark'),
  );
  const bookmarked = notes.some((note) => note.type === 'bookmark' && note.locator === props.locator);
  useEffect(() => {
    if (editing || composing) editorRef.current?.querySelector('textarea')?.focus();
  }, [editing, composing]);
  async function storage() {
    const entries = await props.cache.entries(),
      grouped = new Map<string, number>();
    for (const entry of entries) grouped.set(entry.bookId, (grouped.get(entry.bookId) ?? 0) + entry.bytes);
    if (!alive.current) return;
    setUsage(entries.reduce((sum, e) => sum + e.bytes, 0));
    setBooks([...grouped].map(([id, bytes]) => ({ id, bytes })));
    setQuota((await props.cache.quota()) / 1024 / 1024);
  }
  async function action(work: () => Promise<unknown>) {
    setMessage('');
    setMessageError(false);
    try {
      await work();
    } catch (error) {
      if (alive.current) {
        setMessageError(true);
        setMessage(error instanceof Error ? formatApiError(error) : t('reader.actionFailed'));
      }
    }
  }
  useEffect(() => {
    void action(async () => {
      await task.load();
      if (!alive.current) return;
      setDownloadReady(true);
      if (task.state.status !== 'idle') {
        setFrom(task.state.from);
        setTo(task.state.to);
      }
      await storage();
    });
    return () => {
      alive.current = false;
      searchRun.current?.abort();
      if (task.state.status === 'running') void task.pause().catch(() => undefined);
      props.stopPreview();
    };
  }, []);
  async function search() {
    searchRun.current?.abort();
    const run = (searchRun.current = new AbortController());
    setHits([]);
    setScanned(0);
    setSearching(true);
    setMessage('');
    setMessageError(false);
    setSearchFailures([]);
    setSearchTotal(0);
    setSearchMode('server');
    const found: SearchHit[] = [];
    let count = 0;
    try {
      try {
        let cursor: string | undefined;
        const failed: Array<{ title: string; code: string }> = [];
        do {
          const page = await props.api.searchBook(bookId, query.trim(), cursor, { signal: run.signal });
          run.signal.throwIfAborted();
          found.push(...page.hits.slice(0, 200 - found.length));
          failed.push(...page.failures);
          if (alive.current) {
            setHits([...found]);
            setScanned(page.scanned);
            setSearchTotal(page.total);
            setSearchFailures([...failed]);
          }
          if (page.limited || found.length >= 200) {
            setMessage(t('reader.tools.search.limited', { count: 200 }));
            break;
          }
          cursor = page.nextCursor;
        } while (cursor);
        return;
      } catch (error) {
        run.signal.throwIfAborted();
        if (
          !(error instanceof ApiError) ||
          (!error.isConnectivity && error.code !== 'SEARCH_LOCAL_LAYOUT' && error.code !== 'SEARCH_LOCAL_PDF')
        )
          throw error;
        found.length = 0;
        setHits([]);
        setSearchFailures([]);
        setSearchTotal(0);
        setSearchMode(
          error.code === 'SEARCH_LOCAL_LAYOUT' ? 'layout' : error.code === 'SEARCH_LOCAL_PDF' ? 'pdf' : 'offline',
        );
      }
      for await (const section of props.sections(run.signal)) {
        run.signal.throwIfAborted();
        found.push(...findText(section.id, section.title, section.text, query.trim(), 200 - found.length));
        if (alive.current) {
          setHits([...found]);
          setScanned(++count);
        }
        if (found.length >= 200) {
          setMessage(t('reader.tools.search.limited', { count: 200 }));
          break;
        }
      }
    } catch (error) {
      if (!run.signal.aborted && alive.current) {
        setMessageError(true);
        setMessage(error instanceof Error ? formatApiError(error) : t('reader.tools.search.failed'));
      }
    } finally {
      if (searchRun.current === run && alive.current) setSearching(false);
    }
  }
  async function saveNote(bookmark = false) {
    const selected = props.selection;
    if (!bookmark && !editing && !selected) throw new LocalizedError(() => t('reader.tools.notes.selectFirst'));
    const note: Note =
      editing && !bookmark
        ? {
            ...editing,
            type: editing.type === 'bookmark' ? 'bookmark' : comment.trim() ? 'note' : 'highlight',
            comment,
            color,
            updatedAt: Date.now(),
          }
        : {
            id: newId(),
            bookId,
            type: bookmark ? 'bookmark' : comment.trim() ? 'note' : 'highlight',
            locator: bookmark ? props.locator : encodeAnchor(selected!),
            text: bookmark ? props.manifest.book.title : (props.readingQuote?.(selected!) ?? selected!.quote),
            comment: bookmark ? '' : comment,
            color: bookmark ? '' : color,
            ...(props.chapterTitle ? { chapterTitle: props.chapterTitle } : {}),
            updatedAt: Date.now(),
          };
    await props.offline.upsertNotes([note]);
    props.sync.schedule();
    setNotes(props.offline.notesFor(bookId));
    if (!bookmark) {
      setComment('');
      setEditing(null);
      setComposing(false);
    }
    setNoteFilter(bookmark ? 'bookmark' : 'all');
    props.onNotes();
    setMessage(bookmark ? t('reader.tools.notes.bookmarked') : t('reader.tools.notes.saved'));
  }
  return (
    <Sheet title={t('reader.tools.title')} busy={saving} onClose={props.onClose}>
      <div className="reading-tools">
        <nav className="reading-tool-tabs" aria-label={t('reader.tools.tabs')}>
          {(
            [
              ['search', t('reader.tools.tab.search'), t('reader.tools.search.title')],
              ['notes', t('reader.tools.tab.notes'), t('reader.tools.tab.notes')],
              ['offline', t('reader.tools.tab.offline'), t('reader.tools.offline.title')],
              ['speech', t('reader.tools.tab.speech'), t('reader.tools.speech.title')],
              ['edit', t('reader.tools.tab.edit'), t('reader.tools.edit.title')],
            ] as const
          ).map(([id, label, accessible]) => (
            <button
              key={id}
              className="reading-tool-tab"
              type="button"
              aria-label={accessible}
              aria-pressed={tab === id}
              aria-controls="reading-tool-panel"
              onClick={() => {
                setTab(id);
                setMessage('');
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="reading-tool-panel" id="reading-tool-panel">
          <FloatingNotice message={message} error={messageError} />
          {deleteId && (
            <ConfirmSheet
              danger
              title={t('reader.tools.notes.deleteTitle')}
              text={t('reader.tools.notes.deleteText')}
              confirmText={t('reader.confirmDelete')}
              onCancel={() => setDeleteId('')}
              onConfirm={() => {
                const id = deleteId;
                setDeleteId('');
                void edit(async () => {
                  await props.offline.deleteNote(id);
                  props.sync.schedule();
                  setNotes(props.offline.notesFor(bookId));
                  props.onNotes();
                });
              }}
            />
          )}
          {removeId && (
            <ConfirmSheet
              danger
              title={t('reader.tools.offline.clear')}
              text={t('reader.tools.offline.clearText')}
              confirmText={t('reader.tools.offline.clearConfirm')}
              cancelText={t('reader.tools.offline.keep')}
              onCancel={() => setRemoveId('')}
              onConfirm={() => {
                const id = removeId;
                setRemoveId('');
                void action(async () => {
                  await props.cache.removeBook(id);
                  setDownload(null);
                  await storage();
                });
              }}
            />
          )}
          {tab === 'search' && (
            <section aria-label={t('reader.tools.search.title')}>
              <h3>{t('reader.tools.search.title')}</h3>
              <form
                className="reading-tool-search"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (query.trim()) void search();
                }}
              >
                <label>
                  {t('reader.tools.search.keyword')}
                  <input
                    placeholder={t('reader.tools.search.placeholder')}
                    value={query}
                    maxLength={200}
                    onInput={(event) => setQuery(event.currentTarget.value)}
                  />
                </label>
                <button className="button primary" disabled={searching || !query.trim()}>
                  {t('reader.tools.search.submit')}
                </button>
              </form>
              {searching && (
                <button
                  className="button"
                  onClick={() => {
                    searchRun.current?.abort();
                    setSearching(false);
                  }}
                >
                  {t('reader.tools.search.stop')}
                </button>
              )}
              <p role="status">
                {t('reader.tools.search.status', {
                  mode: t(SEARCH_MODE_LABELS[searchMode]),
                  scanned: searchTotal
                    ? t('reader.tools.search.scannedOf', { scanned, count: searchTotal })
                    : t('reader.tools.search.scanned', { count: scanned }),
                  found: t('reader.tools.search.found', { count: hits.length }),
                })}
              </p>
              {!!searchFailures.length && (
                <details className="reading-tool-advanced">
                  <summary>{t('reader.tools.search.failures', { count: searchFailures.length })}</summary>
                  <ul>
                    {searchFailures.map((failure, index) => (
                      <li key={index}>
                        {failure.title} · {failure.code}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <button
                className="button"
                disabled={!returnTo}
                onClick={() =>
                  void action(async () => {
                    await props.navigate(returnTo);
                    props.onClose();
                  })
                }
              >
                {t('reader.tools.search.back')}
              </button>
              <ol className="reading-tool-results">
                {hits.map((hit, index) => (
                  <li key={index}>
                    <button
                      className="button"
                      onClick={() =>
                        void action(async () => {
                          await props.navigate(hit.anchor);
                          props.onClose();
                        })
                      }
                    >
                      <strong>{hit.title}</strong>
                      <span>{hit.excerpt}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {tab === 'notes' && (
            <section aria-label={t('reader.tools.notes.label')}>
              <div className="reading-tool-heading">
                <h3>
                  {t('reader.tools.notes.title')} <small>{notes.length}</small>
                </h3>
                <button
                  className="button"
                  aria-label={bookmarked ? t('reader.tools.notes.bookmarked') : t('reader.tools.notes.bookmarkHere')}
                  disabled={saving || !props.locator || bookmarked}
                  onClick={() => void edit(() => saveNote(true))}
                >
                  {bookmarked ? (
                    t('reader.tools.notes.hasBookmark')
                  ) : (
                    <>
                      <Icon name="bookmark" size={16} />
                      {t('reader.tools.notes.addBookmark')}
                    </>
                  )}
                </button>
              </div>
              {(editing || composing) && (
                <div className="reading-note-editor" ref={editorRef}>
                  <h4>
                    {editing
                      ? editing.type === 'bookmark'
                        ? t('reader.tools.notes.editBookmark')
                        : t('reader.tools.notes.editNote')
                      : t('reader.tools.notes.recordSelection')}
                  </h4>
                  <blockquote>{editing?.text ?? props.selection?.quote}</blockquote>
                  <label>
                    <span>
                      {t('reader.note.annotation')} <small>{t('reader.tools.notes.optional')}</small>
                    </span>
                    <textarea
                      aria-label={t('reader.note.annotation')}
                      disabled={saving}
                      placeholder={
                        editing?.type === 'bookmark'
                          ? t('reader.tools.notes.bookmarkPlaceholder')
                          : t('reader.tools.notes.notePlaceholder')
                      }
                      value={comment}
                      maxLength={4000}
                      onInput={(event) => setComment(event.currentTarget.value)}
                    />
                  </label>
                  {editing?.type !== 'bookmark' && (
                    <div className="reading-note-colors" role="group" aria-label={t('reader.note.color')}>
                      <span>{t('reader.note.color')}</span>
                      {[
                        ['#ffd54f', t('reader.note.yellow')],
                        ['#80cbc4', t('reader.note.green')],
                        ['#ce93d8', t('reader.note.purple')],
                      ].map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          disabled={saving}
                          aria-label={label}
                          aria-pressed={color === value}
                          style={{ '--note-color': value }}
                          onClick={() => setColor(value)}
                        >
                          {color === value && <Icon name="check" size={16} />}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="reading-tool-actions">
                    <button
                      className="button"
                      disabled={saving}
                      onClick={() => {
                        setEditing(null);
                        setComposing(false);
                        setComment('');
                      }}
                    >
                      {t('reader.tools.notes.cancelEdit')}
                    </button>
                    <button className="button primary" disabled={saving} onClick={() => void edit(() => saveNote())}>
                      {editing
                        ? t('reader.tools.notes.saveChanges')
                        : comment.trim()
                          ? t('reader.note.saveAnnotation')
                          : t('reader.tools.notes.saveHighlight')}
                    </button>
                  </div>
                </div>
              )}
              {!editing && !composing && props.selection && (
                <button className="button" onClick={() => setComposing(true)}>
                  {t('reader.tools.notes.addForSelection')}
                </button>
              )}
              {!editing && !composing && (
                <>
                  <div className="reading-note-filters" role="group" aria-label={t('reader.tools.notes.filter')}>
                    {(
                      [
                        ['all', t('reader.companion.all')],
                        ['bookmark', t('reader.note.bookmark')],
                        ['annotation', t('reader.tools.notes.annotations')],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={noteFilter === value}
                        onClick={() => {
                          setNoteFilter(value);
                          setDeleteId('');
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <ul className="reading-note-list">
                    {visibleNotes.map((note) => (
                      <li key={note.id}>
                        <button
                          className="reading-note-open"
                          disabled={saving}
                          onClick={() =>
                            void action(async () => {
                              await props.navigate(decodeAnchor(note.locator) ?? note.locator);
                              props.onClose();
                            })
                          }
                        >
                          <span className="reading-note-kind">
                            {note.type === 'bookmark'
                              ? t('reader.note.bookmark')
                              : note.type === 'highlight'
                                ? t('reader.note.highlight')
                                : t('reader.note.annotation')}
                            <span>{t('reader.tools.notes.jump')}</span>
                          </span>
                          <strong>{note.text || t('reader.note.bookmark')}</strong>
                          {note.comment && <span className="reading-note-comment">{note.comment}</span>}
                        </button>
                        <div className="reading-note-actions">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setEditing(note);
                              setComment(note.comment);
                              setColor(note.color || '#ffd54f');
                            }}
                          >
                            {t('reader.tools.notes.edit')}
                          </button>
                          <button type="button" disabled={saving} onClick={() => setDeleteId(note.id)}>
                            {t('reader.tools.notes.deleteTitle')}
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {!visibleNotes.length && (
                    <div className="reading-tool-empty">
                      <strong>
                        {noteFilter === 'bookmark'
                          ? t('reader.tools.notes.emptyBookmarks')
                          : noteFilter === 'annotation'
                            ? t('reader.tools.notes.emptyAnnotations')
                            : t('reader.tools.notes.empty')}
                      </strong>
                      <p>
                        {t('reader.tools.notes.emptyHintBookmark')}
                        <br />
                        {t('reader.tools.notes.emptyHintSelect')}
                      </p>
                      {!props.selection && (
                        <button className="button" onClick={props.onClose}>
                          {t('reader.tools.notes.backToText')}
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          )}
          {tab === 'offline' && (
            <section aria-label={t('reader.tools.offline.label')}>
              <p>{t('reader.tools.offline.intro')}</p>
              {rangedDownload && (
                <div className="reading-tool-range">
                  <label>
                    {t('reader.tools.offline.from')}
                    <input
                      type="number"
                      min={1}
                      max={props.manifest.content?.total}
                      value={from}
                      onInput={(e) => setFrom(Number(e.currentTarget.value))}
                    />
                  </label>
                  <label>
                    {t('reader.tools.offline.to')}
                    <input
                      type="number"
                      min={from}
                      max={props.manifest.content?.total}
                      value={to}
                      onInput={(e) => setTo(Number(e.currentTarget.value))}
                    />
                  </label>
                </div>
              )}
              <div className="reading-tool-actions">
                {download?.status === 'running' ? (
                  <>
                    <button className="button" onClick={() => void action(() => task.pause())}>
                      {t('reader.tools.offline.pause')}
                    </button>
                    <button className="button" onClick={() => void action(() => task.pause(true))}>
                      {t('reader.tools.offline.cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    className="button primary"
                    disabled={!downloadReady}
                    onClick={() =>
                      void action(async () => {
                        await task.start(rangedDownload ? from : 1, rangedDownload ? to : 1);
                        await storage();
                      })
                    }
                  >
                    {t('reader.tools.offline.start')}
                  </button>
                )}
              </div>
              {download && (
                <p role="status">
                  {download.message} · {download.completed}/{download.total}
                </p>
              )}
              <p>{t('reader.tools.offline.usage', { size: (usage / 1024 / 1024).toFixed(1) })}</p>
              <details className="reading-tool-advanced">
                <summary>{t('reader.tools.offline.storage')}</summary>
                <div>
                  <label>
                    {t('reader.tools.offline.quota')}
                    <input
                      type="number"
                      min={1}
                      max={10240}
                      value={quota}
                      onInput={(e) => setQuota(Number(e.currentTarget.value))}
                    />
                  </label>
                  <button
                    className="button"
                    onClick={() =>
                      void action(async () => {
                        await props.cache.setQuota(quota * 1024 * 1024);
                        setMessage(t('reader.tools.offline.quotaSaved'));
                      })
                    }
                  >
                    {t('reader.tools.offline.saveQuota')}
                  </button>
                  <ul>
                    {books.map((book) => (
                      <li key={book.id}>
                        {props.offline.current.books[book.id]?.title ??
                          (book.id === bookId ? props.manifest.book.title : book.id)}{' '}
                        · {(book.bytes / 1024 / 1024).toFixed(1)} MiB{' '}
                        <button
                          className="button"
                          disabled={download?.status === 'running'}
                          onClick={() => setRemoveId(book.id)}
                        >
                          {t('reader.tools.offline.clear')}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            </section>
          )}
          {tab === 'edit' && (
            <section aria-label={t('reader.tools.edit.title')}>
              <p>{t('reader.tools.edit.intro')}</p>
              <blockquote>{props.selection?.quote ?? t('reader.tools.edit.selectFirst')}</blockquote>
              <label>
                {t('reader.tools.edit.replaceWith')}
                <textarea maxLength={4000} value={replacement} onInput={(e) => setReplacement(e.currentTarget.value)} />
              </label>
              <button
                className="button"
                disabled={saving || !props.selection || props.selection.quote.length > 4000}
                onClick={() =>
                  void edit(async () => {
                    await props.saveOverrides({
                      ...props.overrides,
                      corrections: [
                        ...props.overrides.corrections,
                        { id: newId(), anchor: props.selection!, replacement },
                      ],
                    });
                    setMessage(t('reader.tools.edit.saved'));
                  })
                }
              >
                {t('reader.tools.edit.save')}
              </button>
              <ul>
                {props.overrides.corrections.map((c) => (
                  <li key={c.id}>
                    {c.anchor.quote.slice(0, 60)} → {c.replacement.slice(0, 60) || t('reader.tools.edit.filtered')}{' '}
                    <button
                      className="button"
                      disabled={saving}
                      onClick={() =>
                        void edit(() =>
                          props.saveOverrides({
                            ...props.overrides,
                            corrections: props.overrides.corrections.filter((item) => item.id !== c.id),
                          }),
                        )
                      }
                    >
                      {t('reader.tools.edit.remove')}
                    </button>
                  </li>
                ))}
              </ul>
              <button
                className="button"
                disabled={saving || props.overrides.version === 0}
                onClick={() =>
                  void edit(async () => {
                    await props.undoOverrides();
                    setMessage(t('reader.tools.edit.undone'));
                  })
                }
              >
                {t('reader.tools.edit.undo')}
              </button>
              {props.manifest.book.format === 'txt' && (
                <>
                  <h3>{t('reader.tools.toc.title')}</h3>
                  <p>{t('reader.tools.toc.intro', { max: 80 })}</p>
                  <label>
                    {t('reader.tools.toc.presets')}
                    <Select
                      value=""
                      onChange={(e) => {
                        setPrefix(e.currentTarget.value);
                        setHeadingPreview(null);
                      }}
                    >
                      <option value="">{t('reader.settings.autoDetect')}</option>
                      <option value={TXT_HEADING_PRESETS.chinese}>{t('reader.tools.toc.presetChinese')}</option>
                      <option value={TXT_HEADING_PRESETS.english}>{t('reader.tools.toc.presetEnglish')}</option>
                      <option value={TXT_HEADING_PRESETS.bracket}>{t('reader.tools.toc.presetBracket')}</option>
                    </Select>
                  </label>
                  <label>
                    {t('reader.tools.toc.prefix')}
                    <input
                      maxLength={60}
                      value={prefix}
                      onInput={(e) => {
                        setPrefix(e.currentTarget.value);
                        setHeadingPreview(null);
                      }}
                    />
                  </label>
                  <button
                    className="button"
                    disabled={saving}
                    onClick={() => void edit(async () => setHeadingPreview(await props.previewHeadings(prefix)))}
                  >
                    {t('reader.tools.toc.preview')}
                  </button>
                  {headingPreview && (
                    <>
                      <p>{t('reader.tools.toc.previewCount', { count: headingPreview.length, shown: 100 })}</p>
                      <ol>
                        {headingPreview.slice(0, 100).map((title, i) => (
                          <li key={i}>{title}</li>
                        ))}
                      </ol>
                      <button
                        className="button"
                        disabled={saving}
                        onClick={() =>
                          void edit(async () => {
                            await props.saveOverrides({ ...props.overrides, headingPrefix: prefix });
                            setMessage(t('reader.tools.toc.saved'));
                          })
                        }
                      >
                        {t('reader.tools.toc.apply')}
                      </button>
                    </>
                  )}
                </>
              )}
            </section>
          )}
          {tab === 'speech' && (
            <section aria-label={t('reader.tools.speech.title')}>
              <p>{t('reader.tools.speech.intro')}</p>
              <button
                className="button"
                onClick={() => void action(async () => setMessage(await props.previewSpeech()))}
              >
                {t('reader.tools.speech.test')}
              </button>
              <button className="button" onClick={props.stopPreview}>
                {t('reader.tools.speech.stop')}
              </button>
              <p>{t('reader.tools.speech.hint')}</p>
            </section>
          )}
        </div>
      </div>
    </Sheet>
  );
}
