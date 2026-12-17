import { Icon } from '../../../ui/icon.tsx';
import { useState } from 'react';
import { useI18n } from '../../../shared/i18n/index.ts';

export interface SavedQueueEntry {
  id: string;
  itemId: string;
  title: string;
  partTitle: string;
  editionLabel?: string;
  start: number;
  end: number | null;
  available: number;
}
const duration = (entry: SavedQueueEntry) => {
  if (entry.end === null || entry.end < entry.start) return '';
  const seconds = Math.floor(entry.end - entry.start);
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
export function SavedQueue({
  entries,
  busy,
  onPlay,
  onDetail,
  onMove,
  onRemove,
  onClear,
}: {
  entries: SavedQueueEntry[];
  busy: boolean;
  onPlay: (index: number) => void;
  onDetail: (id: string) => void;
  onMove: (index: number, direction: 'up' | 'down') => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false),
    [searching, setSearching] = useState(false),
    [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const filtered = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) =>
      [entry.title, entry.partTitle, entry.editionLabel]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    );
  const last = Math.max(0, Math.ceil(filtered.length / 50) - 1),
    current = Math.min(page, last),
    rows = filtered.slice(current * 50, current * 50 + 50);
  return (
    <section className="media-saved-queue" aria-label={t('media.savedQueue.label')}>
      <div className="media-saved-queue-toolbar">
        <span>{t('media.savedQueue.count', { count: entries.length })}</span>
        <div>
          <button
            className="media-icon-button"
            aria-label={t('media.savedQueue.search')}
            aria-pressed={searching}
            title={t('media.savedQueue.search')}
            onClick={() => {
              setSearching(!searching);
              setQuery('');
              setPage(0);
            }}
          >
            <Icon name="search" size={18} />
          </button>
          <button
            className="media-icon-button"
            aria-label={editing ? t('media.savedQueue.doneEditingAria') : t('media.queue.edit')}
            title={editing ? t('media.queue.doneEditing') : t('media.queue.edit')}
            aria-pressed={editing}
            onClick={() => setEditing(!editing)}
          >
            {editing ? <Icon name="check" size={18} /> : <Icon name="ordered-list" size={18} />}
          </button>
          <button
            className="media-icon-button"
            aria-label={t('media.savedQueue.clearChannel')}
            title={t('media.savedQueue.clearChannel')}
            disabled={busy}
            onClick={onClear}
          >
            <Icon name="trash" size={18} />
          </button>
        </div>
      </div>
      {searching && (
        <input
          className="media-saved-queue-search"
          type="search"
          aria-label={t('media.savedQueue.searchInput')}
          placeholder={t('media.savedQueue.searchPlaceholder')}
          value={query}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            setPage(0);
          }}
        />
      )}
      <p className="media-saved-queue-note">{t('media.savedQueue.note')}</p>
      <ol className={'media-saved-queue-list' + (editing ? ' is-editing' : '')}>
        {rows.map(({ entry, index }) => (
          <li className="media-saved-queue-row" key={entry.id}>
            <span className="media-saved-queue-number" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
            <button
              className="media-saved-queue-title"
              aria-label={t('media.playTitle', { title: entry.title })}
              title={entry.title}
              disabled={busy || !entry.available}
              onClick={() => onPlay(index)}
            >
              <strong>{entry.title}</strong>
              <small>
                {[
                  entry.partTitle !== entry.title ? entry.partTitle : '',
                  entry.editionLabel,
                  !entry.available ? t('media.history.unavailable') : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || t('media.savedQueue.localResource')}
              </small>
            </button>
            {!editing && <span className="media-saved-queue-duration">{duration(entry)}</span>}
            {editing ? (
              <span className="media-queue-actions">
                {(['up', 'down'] as const).map((direction) => (
                  <button
                    key={direction}
                    aria-label={t(direction === 'up' ? 'media.queue.moveUpItem' : 'media.queue.moveDownItem', {
                      title: entry.title,
                    })}
                    title={t(direction === 'up' ? 'media.queue.moveUp' : 'media.queue.moveDown')}
                    disabled={busy || (direction === 'up' ? index === 0 : index === entries.length - 1)}
                    onClick={() => onMove(index, direction)}
                  >
                    {direction === 'up' ? <Icon name="arrow-up" size={16} /> : <Icon name="arrow-down" size={16} />}
                  </button>
                ))}
                <button
                  aria-label={t('media.queue.removeItem', { title: entry.title })}
                  title={t('media.queue.remove')}
                  disabled={busy}
                  onClick={() => onRemove(entry.id)}
                >
                  <Icon name="close" size={16} />
                </button>
              </span>
            ) : (
              <button
                className="media-saved-queue-detail"
                aria-label={t('media.viewDetails', { title: entry.title })}
                title={t('media.detail.title.default')}
                onClick={() => onDetail(entry.itemId)}
              >
                <Icon name="more" size={18} />
              </button>
            )}
          </li>
        ))}
      </ol>
      {!rows.length && (
        <div className="media-personal-empty">
          <Icon name="playlist" size={32} />
          <p>{t('media.savedQueue.noMatch')}</p>
          <button
            onClick={() => {
              setQuery('');
              setPage(0);
            }}
          >
            {t('media.savedQueue.clearSearch')}
          </button>
        </div>
      )}
      {last > 0 && (
        <nav className="media-toolbar" aria-label={t('media.savedQueue.pages')}>
          <button disabled={current === 0} onClick={() => setPage(current - 1)}>
            {t('media.page.previous')}
          </button>
          <span>
            {current + 1} / {last + 1}
          </span>
          <button disabled={current === last} onClick={() => setPage(current + 1)}>
            {t('media.page.next')}
          </button>
        </nav>
      )}
    </section>
  );
}
