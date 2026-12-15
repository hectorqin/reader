import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { MediaPageFrame } from '../../media/components/MediaPageFrame.tsx';
import { Button, IconButton, Segmented } from '../../../ui/toolkit.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { Select } from '../../../ui/select.tsx';
import { Pager } from '../../../ui/pager.tsx';
import { ConfirmSheet, Sheet } from '../../../ui/sheet.tsx';
import { notify } from '../../../ui/notifications.ts';
import type { BookReview, LibraryNote, NotesExport, NotesFilter, NotesTag } from '../../../api/client.ts';
import type { NoteType } from '../../../api/types.ts';
import { formatApiError, formatDate, t, useI18n } from '../../../shared/i18n/index.ts';
import '../styles/notes.css';

type TypeChoice = 'all' | NoteType;
const TYPE_VALUES: TypeChoice[] = ['all', 'highlight', 'note', 'bookmark'];
const typeLabel = (value: TypeChoice) => t(`notes.type.${value}`);
/** A note's day, numeric in the interface language (2026/12/15, 12/15/2026). */
const day = (at: number) => formatDate(at, { year: 'numeric', month: 'numeric', day: 'numeric' });

/**
 * 读书笔记: every highlight, annotation and bookmark of this account, across books
 * (docs/notes-library.zh-CN.md).
 *
 * The words searched for, the type, the book and the page all live in the URL, so
 * coming back from a book returns to the same view. The server filters and pages;
 * this screen never holds more than the page it shows. A note's words are not
 * written here — they come from the text, in the reader. What this screen does is
 * organise: tag a note, or delete it. With one book picked, it also holds that
 * book's 书评, which is not a note and is saved online.
 */
export function NotesPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const [params, setParams] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const type = (TYPE_VALUES.includes(params.get('type') as TypeChoice) ? params.get('type') : 'all') as TypeChoice;
  const book = params.get('book') ?? '';
  const tag = params.get('tag') ?? '';
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const set = (patch: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace });
  };
  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q]);

  const kind: NoteType | '' = type === 'all' ? '' : type;
  const filter: NotesFilter = { q, type: kind, bookId: book, tag };
  const list = useQuery({
    queryKey: ['notes', 'library', filter, page],
    queryFn: ({ signal }) => runtime.api.notesLibrary({ ...filter, page }, { signal }),
  });
  const books = useQuery({
    queryKey: ['notes', 'books', q, kind, tag],
    queryFn: ({ signal }) => runtime.api.notesLibraryBooks({ q, type: kind, tag }, { signal }),
  });
  const tags = useQuery({
    queryKey: ['notes', 'tags'],
    queryFn: ({ signal }) => runtime.api.notesLibraryTags({ signal }),
  });
  const review = useQuery({
    queryKey: ['notes', 'review', book],
    queryFn: ({ signal }) => runtime.api.bookReview(book, { signal }),
    enabled: !!book,
  });
  const [writing, setWriting] = useState(false);
  const total = list.data?.total ?? 0;
  const pages = list.data ? Math.max(1, Math.ceil(total / list.data.pageSize)) : 1;
  // Only the response knows how many pages there are: a page past the end is clamped
  // after it, and the address is rewritten so Back does not return to the empty page.
  useEffect(() => {
    if (list.data && page > pages) set({ page: pages > 1 ? String(pages) : '' }, true);
  }, [list.data, page, pages]);

  const [removing, setRemoving] = useState<LibraryNote | null>(null);
  const [tagging, setTagging] = useState<LibraryNote | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const filtered = !!(q || kind || book || tag);

  async function remove(note: LibraryNote) {
    setBusy(true);
    try {
      // The reader's own path: the offline queue, then the server. Report what the server says afterwards.
      await runtime.offline.deleteNote(note.id);
      await runtime.sync.flush();
      const [fresh] = await Promise.all([list.refetch(), books.refetch()]);
      if (fresh.error) notify(t('notes.removed.offline'), { kind: 'error' });
      else if (fresh.data?.items.some((item) => item.id === note.id))
        notify(t('notes.removed.pending'), { kind: 'error' });
      else notify(t('notes.removed'));
    } catch (error) {
      notify(error instanceof Error ? formatApiError(error) : t('notes.remove.failed'), { kind: 'error' });
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  async function saveTags(note: LibraryNote, next: string[]) {
    setBusy(true);
    try {
      // The same path as any note edit: the offline queue, then the server, then what the server says.
      const { bookTitle: _title, bookAuthor: _author, ...record } = note;
      await runtime.offline.upsertNotes([{ ...record, tags: next, updatedAt: Date.now() }]);
      await runtime.sync.flush();
      const [fresh] = await Promise.all([list.refetch(), tags.refetch(), books.refetch()]);
      const saved = fresh.data?.items.find((item) => item.id === note.id);
      if (fresh.error || (saved && saved.tags.join('\n') !== next.join('\n')))
        notify(t('notes.tags.pending'), { kind: 'error' });
      else notify(t('notes.tags.saved'));
      setTagging(null);
    } catch (error) {
      notify(error instanceof Error ? formatApiError(error) : t('notes.tags.saveFailed'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function saveReview(body: string) {
    setBusy(true);
    try {
      await runtime.api.saveBookReview(book, body);
      // Re-read, then report: the card shows what the server now holds.
      await Promise.all([review.refetch(), books.refetch()]);
      notify(body.trim() ? t('notes.review.saved') : t('notes.review.deleted'));
      setWriting(false);
    } catch (error) {
      notify(error instanceof Error ? formatApiError(error) : t('notes.review.saveFailed'), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    set({ q: input.trim(), page: '' });
  };
  const returnTo = `/me/notes${params.size ? `?${params.toString()}` : ''}`;

  return (
    <MediaPageFrame
      className="media-secondary-page notes-page"
      title={t('notes.pageTitle')}
      backTo="/me"
      backLabel={t('settings.backToMe')}
      actions={
        <Button
          className="notes-export-button"
          disabled={!total && !books.data?.some((item) => item.reviewed)}
          onClick={() => setExporting(true)}
        >
          <Icon name="download" size={16} />
          {t('notes.export')}
        </Button>
      }
    >
      <div className="notes-controls">
        <form className="notes-search" role="search" onSubmit={submit}>
          <input
            type="search"
            aria-label={t('notes.search.label')}
            placeholder={t('notes.search.placeholder')}
            maxLength={200}
            value={input}
            onInput={(event) => setInput(event.currentTarget.value)}
          />
          {q && <IconButton icon="close" label={t('notes.search.clear')} onClick={() => set({ q: '', page: '' })} />}
        </form>
        <div className="notes-filters">
          <Segmented
            label={t('notes.filter.type')}
            options={TYPE_VALUES.map((value) => ({ value, label: typeLabel(value) }))}
            value={type}
            onChange={(value) => set({ type: value === 'all' ? '' : value, page: '' })}
          />
          <Select
            aria-label={t('notes.filter.book')}
            value={book}
            onChange={(event) => set({ book: event.currentTarget.value, page: '' })}
          >
            <option value="">{t('notes.filter.allBooks')}</option>
            {/* A book picked earlier stays choosable when the other filters no longer match it. */}
            {book && books.data && !books.data.some((item) => item.bookId === book) && (
              <option value={book}>{t('notes.filter.currentBook')}</option>
            )}
            {(books.data ?? []).map((item) => (
              <option key={item.bookId} value={item.bookId}>
                {t('notes.filter.bookOption', {
                  title: item.title,
                  detail: [
                    item.count ? t('notes.filter.noteCount', { count: item.count }) : '',
                    item.reviewed ? t('notes.review.title') : '',
                  ]
                    .filter(Boolean)
                    .join(' · '),
                })}
              </option>
            ))}
          </Select>
          {(tag || !!tags.data?.length) && (
            <Select
              aria-label={t('notes.filter.tag')}
              value={tag}
              onChange={(event) => set({ tag: event.currentTarget.value, page: '' })}
            >
              <option value="">{t('notes.filter.allTags')}</option>
              {tag && tags.data && !tags.data.some((item) => item.tag === tag) && <option value={tag}>{tag}</option>}
              {(tags.data ?? []).map((item) => (
                <option key={item.tag} value={item.tag}>
                  {t('notes.filter.tagOption', { tag: item.tag, count: item.count })}
                </option>
              ))}
            </Select>
          )}
        </div>
      </div>

      {book && (
        <ReviewCard
          review={review.data}
          pending={review.isPending}
          failed={!!review.error}
          busy={busy}
          onRetry={() => void review.refetch()}
          onEdit={() => setWriting(true)}
        />
      )}

      {list.error ? (
        <p className="notes-state" role="alert">
          {t('notes.loadFailed')}
          <button type="button" className="button" onClick={() => void list.refetch()}>
            {t('common.action.retry')}
          </button>
        </p>
      ) : list.isPending ? (
        <p className="notes-state" role="status">
          {t('notes.loading')}
        </p>
      ) : total === 0 ? (
        <div className="notes-state" role="status">
          <strong>{filtered ? t('notes.empty.filtered') : t('notes.empty.none')}</strong>
          <p>{filtered ? t('notes.empty.filteredHint') : t('notes.empty.hint')}</p>
          {filtered && (
            <button type="button" className="button" onClick={() => setParams(new URLSearchParams())}>
              {t('notes.clearFilters')}
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="notes-count" aria-live="polite">
            {t('notes.total', { count: total })}
          </p>
          <ol className="notes-list">
            {list.data.items.map((note) => (
              <li
                key={note.id}
                className="notes-item"
                data-type={note.type}
                style={note.color ? ({ '--note-color': note.color } as CSSProperties) : undefined}
              >
                <div className="notes-body">
                  <Link
                    className="notes-open"
                    to={`/book/${encodeURIComponent(note.bookId)}`}
                    state={{ openAt: note.locator, returnTo }}
                  >
                    <span className="notes-kind">
                      {note.type === 'bookmark' ? (
                        <Icon name="bookmark" size={14} />
                      ) : (
                        <i className="notes-swatch" aria-hidden="true" />
                      )}
                      {t(`notes.kind.${note.type}`)}
                    </span>
                    {/* A bookmark's text is only its book's title, which the line below already says. */}
                    {note.type !== 'bookmark' && note.text && <span className="notes-quote">{note.text}</span>}
                    {note.comment && <span className="notes-comment">{note.comment}</span>}
                    <span className="notes-meta">
                      {[note.bookTitle, note.chapterTitle, note.bookAuthor, day(note.updatedAt)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </Link>
                  {note.tags.length > 0 && (
                    <ul className="notes-tags" aria-label={t('notes.tags.title')}>
                      {note.tags.map((item) => (
                        <li key={item}>
                          <button
                            type="button"
                            className="notes-tag"
                            aria-pressed={item === tag}
                            aria-label={t('notes.tags.only', { tag: item })}
                            onClick={() => set({ tag: item === tag ? '' : item, page: '' })}
                          >
                            #{item}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="notes-actions">
                  <IconButton
                    icon="tag"
                    label={t(`notes.editTags.${note.type}`)}
                    disabled={busy}
                    onClick={() => setTagging(note)}
                  />
                  <IconButton
                    icon="trash"
                    label={t(`notes.remove.${note.type}`)}
                    disabled={busy}
                    onClick={() => setRemoving(note)}
                  />
                </div>
              </li>
            ))}
          </ol>
          {pages > 1 && (
            <Pager
              className="shelf-pager"
              page={Math.min(page, pages)}
              pageCount={pages}
              busy={list.isFetching}
              onGo={(next) => set({ page: next > 1 ? String(next) : '' })}
            />
          )}
        </>
      )}

      {removing && (
        <ConfirmSheet
          danger
          busy={busy}
          title={t(`notes.removeTitle.${removing.type}`)}
          confirmText={t('notes.remove.confirm')}
          text={
            removing.text ? t('notes.remove.text', { text: excerpt(removing.text) }) : t('notes.remove.bookmarkText')
          }
          onCancel={() => setRemoving(null)}
          onConfirm={() => void remove(removing)}
        />
      )}
      {writing && (
        <ReviewSheet
          initial={review.data?.body ?? ''}
          busy={busy}
          onClose={() => setWriting(false)}
          onSave={(body) => void saveReview(body)}
        />
      )}
      {tagging && (
        <TagSheet
          note={tagging}
          known={tags.data ?? []}
          busy={busy}
          onClose={() => setTagging(null)}
          onSave={(next) => void saveTags(tagging, next)}
        />
      )}
      {exporting && (
        <ExportSheet filter={filter} filtered={filtered} total={total} onClose={() => setExporting(false)} />
      )}
    </MediaPageFrame>
  );
}

/**
 * Export follows the filter on screen. The document arrives as text: a browser saves
 * it as a file, and the Android shell — whose WebView has no downloads — copies it.
 */
function ExportSheet({
  filter,
  filtered,
  total,
  onClose,
}: {
  filter: NotesFilter;
  filtered: boolean;
  total: number;
  onClose(): void;
}) {
  const { t } = useI18n();
  const runtime = useRuntime();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const canSave = typeof window.ReaderAndroid === 'undefined';
  async function run(format: 'markdown' | 'json', deliver: (doc: NotesExport) => Promise<string> | string) {
    setBusy(true);
    setMessage('');
    try {
      const doc = await runtime.api.notesExport(filter, format, -new Date().getTimezoneOffset());
      setMessage(doc.count || doc.reviews ? await deliver(doc) : t('notes.export.nothing'));
    } catch (error) {
      setMessage(error instanceof Error ? formatApiError(error) : t('notes.export.failed'));
    } finally {
      setBusy(false);
    }
  }
  const save = (doc: NotesExport) => {
    saveText(doc);
    return t('notes.export.saved', { amount: amount(doc), filename: doc.filename });
  };
  const copy = async (doc: NotesExport) => {
    if (typeof navigator.clipboard?.writeText !== 'function') throw new Error(t('notes.export.noClipboard'));
    await navigator.clipboard.writeText(doc.content);
    return t('notes.export.copied', { amount: amount(doc) });
  };
  return (
    <Sheet title={t('notes.export.title')} size="compact" busy={busy} onClose={onClose}>
      <p className="notes-export-hint">
        {filtered ? t('notes.export.hintFiltered', { count: total }) : t('notes.export.hintAll', { count: total })}
      </p>
      <div className="notes-export-actions">
        {canSave && (
          <Button disabled={busy} onClick={() => void run('markdown', save)}>
            {t('notes.export.download', { format: 'Markdown' })}
          </Button>
        )}
        <Button disabled={busy} onClick={() => void run('markdown', copy)}>
          {t('notes.export.copy', { format: 'Markdown' })}
        </Button>
        {canSave ? (
          <Button disabled={busy} onClick={() => void run('json', save)}>
            {t('notes.export.download', { format: 'JSON' })}
          </Button>
        ) : (
          <Button disabled={busy} onClick={() => void run('json', copy)}>
            {t('notes.export.copy', { format: 'JSON' })}
          </Button>
        )}
      </div>
      <p className="notes-export-status" role="status">
        {busy ? t('notes.export.busy') : message}
      </p>
    </Sheet>
  );
}

function amount(doc: NotesExport): string {
  return [
    doc.count ? t('notes.export.noteCount', { count: doc.count }) : '',
    doc.reviews ? t('notes.export.reviewCount', { count: doc.reviews }) : '',
  ]
    .filter(Boolean)
    .join(t('notes.export.and'));
}

const REVIEW_MAX_LENGTH = 20000;

/** The picked book's 书评: what the reader wrote about the whole book, above its notes. */
function ReviewCard({
  review,
  pending,
  failed,
  busy,
  onRetry,
  onEdit,
}: {
  review: BookReview | null | undefined;
  pending: boolean;
  failed: boolean;
  busy: boolean;
  onRetry(): void;
  onEdit(): void;
}) {
  const { t } = useI18n();
  return (
    <section className="notes-review" aria-label={t('notes.review.title')}>
      <header>
        <h2>{t('notes.review.title')}</h2>
        {!pending && !failed && (
          <Button disabled={busy} onClick={onEdit}>
            <Icon name="edit" size={16} />
            {review ? t('notes.review.edit') : t('notes.review.write')}
          </Button>
        )}
      </header>
      {failed ? (
        <p className="notes-review-empty" role="alert">
          {t('notes.review.loadFailed')}
          <button type="button" className="button" onClick={onRetry}>
            {t('common.action.retry')}
          </button>
        </p>
      ) : pending ? (
        <p className="notes-review-empty" role="status">
          {t('notes.loading')}
        </p>
      ) : review ? (
        <>
          <p className="notes-review-body">{review.body}</p>
          <small className="notes-meta">{day(review.updatedAt)}</small>
        </>
      ) : (
        <p className="notes-review-empty">{t('notes.review.empty')}</p>
      )}
    </section>
  );
}

function ReviewSheet({
  initial,
  busy,
  onClose,
  onSave,
}: {
  initial: string;
  busy: boolean;
  onClose(): void;
  onSave(body: string): void;
}) {
  const { t } = useI18n();
  const [body, setBody] = useState(initial);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const empty = !body.trim();
  return (
    <Sheet
      title={t('notes.review.title')}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          {initial && (
            <Button className="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
              {t('notes.review.delete')}
            </Button>
          )}
          <Button
            className="primary"
            disabled={busy || (empty && !initial)}
            onClick={() => (empty ? setConfirmDelete(true) : onSave(body))}
          >
            {t('common.action.save')}
          </Button>
        </>
      }
    >
      <textarea
        className="notes-review-input"
        aria-label={t('notes.review.title')}
        maxLength={REVIEW_MAX_LENGTH}
        value={body}
        disabled={busy}
        placeholder={t('notes.review.placeholder')}
        onInput={(event) => setBody(event.currentTarget.value)}
      />
      <p className="notes-export-status">{t('notes.review.status', { length: body.length, max: REVIEW_MAX_LENGTH })}</p>
      {confirmDelete && (
        <ConfirmSheet
          danger
          busy={busy}
          title={t('notes.review.deleteTitle')}
          text={t('notes.review.deleteText')}
          confirmText={t('notes.remove.confirm')}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            onSave('');
          }}
        />
      )}
    </Sheet>
  );
}

const TAG_MAX_LENGTH = 32,
  TAGS_MAX = 10;

/** A note's tags: remove one, type new ones, or pick from the tags already in use. */
function TagSheet({
  note,
  known,
  busy,
  onClose,
  onSave,
}: {
  note: LibraryNote;
  known: NotesTag[];
  busy: boolean;
  onClose(): void;
  onSave(tags: string[]): void;
}) {
  const { t } = useI18n();
  const [tags, setTags] = useState(note.tags);
  const [input, setInput] = useState('');
  const [message, setMessage] = useState('');
  // Returns the list with the typed tags added, or null (with the reason shown) when one is not allowed.
  function added(text: string): string[] | null {
    const typed = text
      .split(/[,\uff0c\u3001\n]/)
      .map((item) => item.replace(/^#/, '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const next = [...new Set([...tags, ...typed])];
    if (typed.some((item) => item.length > TAG_MAX_LENGTH)) {
      setMessage(t('notes.tags.tooLong', { max: TAG_MAX_LENGTH }));
      return null;
    }
    if (next.length > TAGS_MAX) {
      setMessage(t('notes.tags.tooMany', { max: TAGS_MAX }));
      return null;
    }
    setMessage('');
    return next;
  }
  const add = (text: string) => {
    const next = added(text);
    if (next) {
      setTags(next);
      setInput('');
    }
  };
  // 保存 also takes what is still in the field: a typed tag is not lost for want of pressing 添加.
  const save = () => {
    const next = added(input);
    if (next) onSave(next);
  };
  const suggestions = known.filter((item) => !tags.includes(item.tag)).slice(0, 12);
  return (
    <Sheet
      title={t('notes.tags.title')}
      size="compact"
      busy={busy}
      onClose={onClose}
      subtitle={excerpt(note.type === 'bookmark' ? note.bookTitle : note.text || note.comment)}
      footer={
        <Button className="primary" disabled={busy} onClick={save}>
          {t('common.action.save')}
        </Button>
      }
    >
      {tags.length > 0 ? (
        <ul className="notes-tags notes-tags-editing" aria-label={t('notes.tags.current')}>
          {tags.map((item) => (
            <li key={item}>
              <button
                type="button"
                className="notes-tag"
                disabled={busy}
                aria-label={t('notes.tags.remove', { tag: item })}
                onClick={() => setTags(tags.filter((other) => other !== item))}
              >
                #{item}
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="notes-export-hint">{t('notes.tags.none')}</p>
      )}
      <form
        className="notes-tag-form"
        onSubmit={(event) => {
          event.preventDefault();
          add(input);
        }}
      >
        <input
          aria-label={t('notes.tags.new')}
          placeholder={t('notes.tags.placeholder')}
          maxLength={200}
          value={input}
          disabled={busy}
          onInput={(event) => setInput(event.currentTarget.value)}
        />
        <Button type="submit" disabled={busy || !input.trim()}>
          {t('notes.tags.add')}
        </Button>
      </form>
      {suggestions.length > 0 && (
        <ul className="notes-tags" aria-label={t('notes.tags.suggested')}>
          {suggestions.map((item) => (
            <li key={item.tag}>
              <button
                type="button"
                className="notes-tag"
                disabled={busy}
                aria-label={t('notes.tags.addOne', { tag: item.tag })}
                onClick={() => add(item.tag)}
              >
                #{item.tag}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="notes-export-status" role="status">
        {message}
      </p>
    </Sheet>
  );
}

function saveText(doc: NotesExport): void {
  const url = URL.createObjectURL(new Blob([doc.content], { type: `${doc.mime};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = doc.filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function excerpt(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}
