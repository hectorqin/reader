import { Icon } from '../../../ui/icon.tsx';
import { MediaResourceSummary } from './resource-summary.tsx';
import { mediaActionError } from './action-error.ts';
import { useState } from 'react';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import type { Detail, Edition, MediaApi, Part } from '../api/media-api.ts';
import { ResourceInfo } from './resource-info.tsx';
import { EditionAssignment } from './edition-assignment.tsx';
import { EditionOrganizer } from './edition-organizer.tsx';
import { EditionOrder } from './edition-order.tsx';
import { MissingEdition } from './missing-edition.tsx';
import { t as translate, useI18n } from '../../../shared/i18n/index.ts';

function duration(part: Part): string {
  if (part.end === null) return translate('mediaAdmin.edition.durationUnknown');
  const seconds = Math.max(0, Math.floor(part.end - part.start));
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
    : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Keep long works usable without mixing technical file information into chapter browsing. */
export interface ChapterPosition {
  query: string;
  page: number;
  searchOpen?: boolean;
}
export interface EditionDetailsProps {
  api: MediaApi;
  item?: Detail;
  edition: Edition;
  busy: boolean;
  onPlay: (parts: Part[], index: number) => void;
  onQueue: (ids: string[]) => void;
  onRename?: (label: string) => void;
  onAssigned?: (target: Detail) => void;
  onUpdated?: (detail: Detail) => void;
  onRefresh?: () => void;
  onChooseVersion?: (() => void) | undefined;
  layout?: 'inline' | 'detail' | 'chapters';
  showTools?: boolean;
  showResourceSummary?: boolean;
  compact?: boolean;
  managementOnly?: boolean;
  onShowAll?: () => void;
  currentPartId?: string;
  position?: ChapterPosition;
  onPositionChange?: (position: ChapterPosition) => void;
}
export function EditionDetails(props: EditionDetailsProps) {
  const { edition, busy, onPlay, onQueue, onRefresh, layout = 'inline', showTools = true } = props;
  const { t } = useI18n();
  const [localPosition, setPosition] = useState<ChapterPosition>({ query: '', page: 0 });
  const location = props.position ?? localPosition,
    { query, page } = location,
    preview = !!props.onShowAll;
  const changePosition = (next: ChapterPosition) => {
    setPosition(next);
    props.onPositionChange?.(next);
  };
  const playable = edition.parts.filter((part) => part.available);
  const filtered = edition.parts.filter((part) =>
    part.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 50)),
    current = Math.min(page, pages - 1);
  const previewStart = Math.max(0, edition.parts.findIndex((part) => part.id === props.currentPartId) - 1);
  const visible = preview
    ? edition.parts.slice(previewStart, previewStart + 3)
    : filtered.slice(current * 50, (current + 1) * 50);
  return (
    <section className={'media-edition' + (layout === 'detail' ? ' media-edition-detail' : '')}>
      <div className="media-edition-content">
        <div className="media-chapter-heading">
          <h2>{props.item?.kind === 'audiobook' ? t('mediaAdmin.edition.chapters') : edition.label}</h2>
          {preview && (
            <button onClick={props.onShowAll} aria-label={t('mediaAdmin.edition.allChapters')}>
              {t('mediaAdmin.edition.allChaptersCount', { count: edition.parts.length })}
            </button>
          )}
        </div>
        {!preview && (
          <div className="media-toolbar media-chapter-toolbar">
            <span>
              {t('mediaAdmin.edition.partSummary', {
                parts: t('mediaAdmin.edition.parts', { count: edition.parts.length }),
                available: t('mediaAdmin.edition.partsAvailable', { count: playable.length }),
              })}
            </span>
            <div>
              {layout === 'chapters' && edition.parts.length > 10 && (
                <button
                  className="media-chapter-icon"
                  aria-label={
                    location.searchOpen ? t('mediaAdmin.edition.collapseSearch') : t('mediaAdmin.edition.expandSearch')
                  }
                  title={t('mediaAdmin.edition.findChapter')}
                  aria-expanded={!!location.searchOpen}
                  onClick={() =>
                    changePosition(
                      location.searchOpen
                        ? { query: '', page: 0, searchOpen: false }
                        : { ...location, searchOpen: true },
                    )
                  }
                >
                  <Icon name="search" size={18} />
                </button>
              )}
              <button
                className={layout === 'chapters' ? 'media-chapter-icon' : undefined}
                aria-label={t('mediaAdmin.edition.queue')}
                title={t('mediaAdmin.edition.queueTitle')}
                disabled={busy || !playable.length}
                onClick={() => onQueue(playable.map((part) => part.id))}
              >
                {layout === 'chapters' ? <Icon name="queue-add" size={18} /> : t('mediaAdmin.edition.queue')}
              </button>
            </div>
          </div>
        )}
        {edition.parts.length > 0 && !playable.length ? (
          <MissingEdition
            label={edition.label}
            busy={busy}
            onRefresh={onRefresh}
            onChooseVersion={props.onChooseVersion}
          />
        ) : (
          playable.length < edition.parts.length && (
            <div className="media-missing-resource" role="status">
              <p>{t('mediaAdmin.edition.partsMissing', { count: edition.parts.length - playable.length })}</p>
              {onRefresh && (
                <button disabled={busy} onClick={onRefresh}>
                  {t('mediaAdmin.missing.refresh')}
                </button>
              )}
            </div>
          )
        )}
        {!preview && edition.parts.length > 10 && (layout !== 'chapters' || location.searchOpen) && (
          <div className="media-chapter-filter">
            <label>
              {t('mediaAdmin.edition.findChapter')}
              <input
                type="search"
                value={query}
                onInput={(event) => changePosition({ ...location, query: event.currentTarget.value, page: 0 })}
              />
            </label>
            <span>{t('mediaAdmin.edition.parts', { count: filtered.length })}</span>
          </div>
        )}
        {visible.map((part) => (
          <div className="media-row" key={part.id}>
            {edition.parts.length > 1 && (
              <span className="media-part-number">{String(edition.parts.indexOf(part) + 1).padStart(2, '0')}</span>
            )}
            <button
              className="media-part-copy"
              aria-label={part.available ? t('mediaAdmin.edition.play') : t('mediaAdmin.edition.missing')}
              aria-current={props.currentPartId === part.id ? 'true' : undefined}
              disabled={busy || !part.available}
              title={
                part.available
                  ? t('mediaAdmin.edition.playItem', { title: part.title })
                  : t('mediaAdmin.edition.missing')
              }
              onClick={() =>
                onPlay(
                  playable,
                  playable.findIndex((entry) => entry.id === part.id),
                )
              }
            >
              <strong>{part.title}</strong>
              {!part.available ? (
                <small>{t('mediaAdmin.edition.missing')}</small>
              ) : props.currentPartId === part.id ? (
                <small>{t('mediaAdmin.edition.nowPlaying')}</small>
              ) : (
                preview && (
                  <small>{t('mediaAdmin.edition.chapterNumber', { number: edition.parts.indexOf(part) + 1 })}</small>
                )
              )}
            </button>
            <span className="media-part-duration">{duration(part)}</span>
            {preview && (
              <ActionMenu
                className="media-icon-button"
                label={t('mediaAdmin.edition.moreActions', { title: part.title })}
                title={part.title}
                items={[
                  {
                    label: t('mediaAdmin.edition.addToQueue'),
                    disabled: busy || !part.available,
                    onSelect: () => onQueue([part.id]),
                  },
                ]}
              />
            )}
          </div>
        ))}
        {!visible.length && (
          <p>{edition.parts.length ? t('mediaAdmin.edition.noMatch') : t('mediaAdmin.edition.noChapters')}</p>
        )}
        {!preview && pages > 1 && (
          <nav className="media-toolbar" aria-label={t('mediaAdmin.edition.chapterPages')}>
            <button disabled={current === 0} onClick={() => changePosition({ ...location, page: current - 1 })}>
              {t('mediaAdmin.order.previous')}
            </button>
            <span>
              {current + 1} / {pages}
            </span>
            <button disabled={current + 1 >= pages} onClick={() => changePosition({ ...location, page: current + 1 })}>
              {t('mediaAdmin.order.next')}
            </button>
          </nav>
        )}
      </div>
      {showTools && <EditionTools {...props} />}
    </section>
  );
}

export function EditionTools({
  api,
  item,
  edition,
  busy,
  onRename,
  onAssigned,
  onUpdated,
  showResourceSummary = false,
  compact = false,
  managementOnly = false,
}: EditionDetailsProps) {
  const { t } = useI18n();
  const [organizing, setOrganizing] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [resources, setResources] = useState(false);
  const [editing, setEditing] = useState(false),
    [name, setName] = useState(edition.label),
    [saving, setSaving] = useState(false),
    [error, setError] = useState<{ cause: unknown } | null>(null);
  async function saveName() {
    if (saving || !name.trim() || name.trim() === edition.label) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.request<{ label: string }>('editions/' + encodeURIComponent(edition.id), 'PATCH', {
        label: name.trim(),
        expectedLabel: edition.label,
      });
      onRename?.(result.label);
      setEditing(false);
    } catch (reason) {
      setError({ cause: reason });
    } finally {
      setSaving(false);
    }
  }
  const errorText = error ? mediaActionError(error.cause, t('mediaAdmin.edition.renameFailed')) : '';
  return (
    <aside className="media-edition-tools">
      {!managementOnly && (
        <>
          <h2>{t('mediaAdmin.resource.title')}</h2>
          <p className="media-resource-summary">
            {t('mediaAdmin.edition.files', {
              count: new Set(edition.parts.map((part) => part.assetId)).size,
              label: edition.label,
            })}
          </p>
          {showResourceSummary && edition.parts[0] && (
            <MediaResourceSummary api={api} assetId={edition.parts[0].assetId} />
          )}
        </>
      )}{' '}
      {!compact && (onUpdated || onAssigned || onRename) && (
        <details className="media-edition-admin" open={managementOnly || undefined}>
          <summary>{managementOnly ? edition.label : t('mediaAdmin.resource.manageVersions')}</summary>
          {onUpdated && (
            <details onToggle={(event) => setOrdering(event.currentTarget.open)}>
              <summary>{t('mediaAdmin.edition.reorder')}</summary>
              {ordering && <EditionOrder key={edition.revision} api={api} edition={edition} onUpdated={onUpdated} />}
            </details>
          )}
          {onUpdated && item && (
            <details onToggle={(event) => setOrganizing(event.currentTarget.open)}>
              <summary>{t('mediaAdmin.edition.organize')}</summary>
              {organizing && (
                <EditionOrganizer
                  key={edition.revision}
                  api={api}
                  item={item}
                  edition={edition}
                  onUpdated={onUpdated}
                />
              )}
            </details>
          )}
          {onAssigned && item && (
            <details onToggle={(event) => setAssigning(event.currentTarget.open)}>
              <summary>{t('mediaAdmin.assign.label')}</summary>
              {assigning && (
                <EditionAssignment key={item.id} api={api} item={item} edition={edition} onAssigned={onAssigned} />
              )}
            </details>
          )}
          {onRename &&
            (editing ? (
              <form
                className="media-toolbar"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveName();
                }}
              >
                <label>
                  {t('mediaAdmin.edition.name')}
                  <input
                    value={name}
                    maxLength={200}
                    disabled={saving}
                    onInput={(event) => setName(event.currentTarget.value)}
                  />
                </label>
                <button disabled={saving || busy || !name.trim() || name.trim() === edition.label}>
                  {t('mediaAdmin.edition.saveName')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setEditing(false);
                    setError(null);
                  }}
                >
                  {t('common.action.cancel')}
                </button>
                {errorText && (
                  <p className="media-error" role="alert">
                    {errorText}
                  </p>
                )}
              </form>
            ) : (
              <button
                disabled={busy}
                onClick={() => {
                  setName(edition.label);
                  setError(null);
                  setEditing(true);
                }}
              >
                {t('mediaAdmin.edition.rename')}
              </button>
            ))}
        </details>
      )}
      {!compact && !managementOnly && (
        <details className="media-edition-resources" onToggle={(event) => setResources(event.currentTarget.open)}>
          <summary>{t('mediaAdmin.edition.techInfo')}</summary>
          {resources &&
            [...new Set(edition.parts.map((part) => part.assetId))].map((assetId) => (
              <ResourceInfo
                key={assetId}
                api={api}
                assetId={assetId}
                title={edition.parts.find((part) => part.assetId === assetId)?.title || ''}
              />
            ))}
        </details>
      )}
    </aside>
  );
}
