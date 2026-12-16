import { mediaActionError } from './action-error.ts';
import { useEffect, useRef, useState } from 'react';
import type { Detail, Item, MediaApi } from '../api/media-api.ts';
import { ApiError } from '../../../api/errors.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

export function MusicParentEditor({
  api,
  item,
  onUpdated,
}: {
  api: MediaApi;
  item: Detail;
  onUpdated: (item: Detail) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0);
  const [items, setItems] = useState<Item[]>([]),
    [total, setTotal] = useState(0),
    [target, setTarget] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<{
      cause: unknown;
      fallback:
        | 'mediaAdmin.parentEditor.loadFailed'
        | 'mediaAdmin.parentEditor.saveFailed'
        | 'mediaAdmin.parentEditor.refreshFailed';
    } | null>(null),
    [attempt, setAttempt] = useState(0);
  const [conflict, setConflict] = useState(false);
  const [newTitle, setNewTitle] = useState(''),
    [newPreview, setNewPreview] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const kind = item.kind === 'track' ? 'album' : 'artist';
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    setItems([]);
    setTarget(null);
    setNewPreview(false);
    void api
      .items(item.libraryId, kind, search, offset, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setItems(result.items);
          setTotal(result.total);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.parentEditor.loadFailed' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [api, item.id, item.parentId, item.libraryId, kind, open, search, offset, attempt]);
  if (!['track', 'album'].includes(item.kind)) return null;
  const save = async () => {
    if ((!target && !newPreview) || busy || conflict || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.request<Detail>(
        'items/' + item.id + '/parent',
        newPreview ? 'POST' : 'PUT',
        newPreview
          ? { title: newTitle.trim(), expectedParentId: item.parentId }
          : { targetParentId: target!.id, expectedParentId: item.parentId },
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setTarget(null);
        setNewPreview(false);
        setNewTitle('');
        setOpen(false);
        onUpdated(updated);
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError({ cause: reason, fallback: 'mediaAdmin.parentEditor.saveFailed' });
        if (reason instanceof ApiError && reason.code === 'MEDIA_PARENT_CHANGED') {
          setConflict(true);
          setTarget(null);
          setNewPreview(false);
        }
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const refresh = async () => {
    if (busy || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.detail(item.id, controller.signal);
      if (!controller.signal.aborted) {
        setTarget(null);
        setConflict(false);
        onUpdated(updated);
        setAttempt((value) => value + 1);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.parentEditor.refreshFailed' });
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const errorText = error ? mediaActionError(error.cause, t(error.fallback)) : '';
  return (
    <section className="media-parent-editor">
      <button disabled={busy} onClick={() => setOpen((value) => !value)}>
        {open ? t('mediaAdmin.parentEditor.collapse') : t(`mediaAdmin.parentEditor.toggle.${kind}`)}
      </button>
      {open && (
        <>
          <h2>{t(`mediaAdmin.parentEditor.toggle.${kind}`)}</h2>
          <p>{t('mediaAdmin.parentEditor.intro')}</p>
          <form
            className="media-search"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(query.trim());
              setOffset(0);
              setAttempt((value) => value + 1);
            }}
          >
            <input
              aria-label={t(`mediaAdmin.parentEditor.findAria.${kind}`)}
              value={query}
              maxLength={200}
              disabled={busy}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <button disabled={busy}>{t('mediaAdmin.assign.search')}</button>
          </form>
          {errorText && (
            <p className="media-error" role="alert">
              {errorText}
              {!conflict && (
                <button disabled={busy} onClick={() => setAttempt((value) => value + 1)}>
                  {t('mediaAdmin.parentEditor.retryLoad')}
                </button>
              )}
            </p>
          )}
          {conflict && (
            <p role="status">
              {t('mediaAdmin.parentEditor.conflict')}
              <button disabled={busy} onClick={() => void refresh()}>
                {t('mediaAdmin.parentEditor.refresh')}
              </button>
            </p>
          )}
          {busy && <p role="status">{t('mediaAdmin.parentEditor.working')}</p>}
          {newPreview ? (
            <div className="media-parent-preview">
              <p>
                {t(`mediaAdmin.parentEditor.createPreview.${kind}`, {
                  target: newTitle.trim(),
                  title: item.title,
                })}
              </p>
              <p>
                {kind === 'album'
                  ? t('mediaAdmin.parentEditor.createAlbumNote')
                  : t('mediaAdmin.parentEditor.createArtistNote')}
              </p>
              <button disabled={busy || conflict} onClick={() => void save()}>
                {t('mediaAdmin.parentEditor.confirmCreate')}
              </button>
              <button disabled={busy} onClick={() => setNewPreview(false)}>
                {t('mediaAdmin.assign.cancelCreate')}
              </button>
            </div>
          ) : target ? (
            <div className="media-parent-preview">
              <p>{t('mediaAdmin.parentEditor.movePreview', { title: item.title, target: target.title })}</p>
              <button disabled={busy || conflict} onClick={() => void save()}>
                {t('mediaAdmin.parentEditor.confirmMove')}
              </button>
              <button disabled={busy} onClick={() => setTarget(null)}>
                {t('mediaAdmin.parentEditor.reselect')}
              </button>
            </div>
          ) : (
            items.map((candidate) => (
              <div className="media-row" key={candidate.id}>
                <span>
                  {candidate.title}
                  <small>
                    {String(candidate.overrides.artist ?? candidate.metadata.artist ?? '')}
                    {candidate.id === item.parentId ? t('mediaAdmin.parentEditor.currentParentSuffix') : ''}
                  </small>
                </span>
                <button
                  disabled={busy || conflict || candidate.id === item.parentId}
                  onClick={() => {
                    setNewPreview(false);
                    setTarget(candidate);
                  }}
                >
                  {t('mediaAdmin.matcher.select')}
                </button>
              </div>
            ))
          )}
          {!target && !newPreview && (
            <form
              className="media-search"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy && !conflict && newTitle.trim()) {
                  setTarget(null);
                  setNewPreview(true);
                }
              }}
            >
              <input
                aria-label={t(`mediaAdmin.parentEditor.newNameAria.${kind}`)}
                value={newTitle}
                maxLength={200}
                disabled={busy || conflict}
                onInput={(event) => setNewTitle(event.currentTarget.value)}
              />
              <button disabled={busy || conflict || !newTitle.trim()}>
                {t(`mediaAdmin.parentEditor.previewNew.${kind}`)}
              </button>
            </form>
          )}
          {!newPreview && !target && !busy && !error && !items.length && (
            <p>{t(`mediaAdmin.parentEditor.empty.${kind}`)}</p>
          )}
          {total > 60 && !target && !newPreview && (
            <nav className="media-toolbar">
              <button disabled={busy || offset === 0} onClick={() => setOffset((value) => Math.max(0, value - 60))}>
                {t('mediaAdmin.order.previous')}
              </button>
              <span>
                {Math.floor(offset / 60) + 1} / {Math.ceil(total / 60)}
              </span>
              <button disabled={busy || offset + 60 >= total} onClick={() => setOffset((value) => value + 60)}>
                {t('mediaAdmin.order.next')}
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
