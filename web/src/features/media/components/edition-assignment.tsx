import { useEffect, useRef, useState } from 'react';
import type { Detail, Edition, Item, MediaApi } from '../api/media-api.ts';
import { MediaLoading } from './loading.tsx';
import { mediaActionError } from './action-error.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** Administrator-only correction of a whole edition; chapter IDs stay stable. */
export function EditionAssignment({
  api,
  item,
  edition,
  onAssigned,
}: {
  api: MediaApi;
  item: Detail;
  edition: Edition;
  onAssigned: (target: Detail) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState(''),
    [offset, setOffset] = useState(0),
    [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<Item[]>([]),
    [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [error, setError] = useState<{
      cause: unknown;
      fallback: 'mediaAdmin.assign.readFailed' | 'mediaAdmin.assign.failed' | 'mediaAdmin.assign.createFailed';
    } | null>(null);
  const [target, setTarget] = useState<Detail | null>(null),
    [parent, setParent] = useState('');
  const [newTitle, setNewTitle] = useState(''),
    [createPreview, setCreatePreview] = useState(false);
  const [readFailure, setReadFailure] = useState(false),
    [retryTarget, setRetryTarget] = useState('');
  const lifetime = useRef<AbortController | null>(null),
    generation = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    ++generation.current;
    setLoading(true);
    setError(null);
    setReadFailure(false);
    setRetryTarget('');
    setTarget(null);
    setItems([]);
    setParent('');
    void api
      .items(item.libraryId, item.kind, search, offset, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result.items.filter((candidate) => candidate.id !== item.id));
        setTotal(result.total);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setError({ cause: reason, fallback: 'mediaAdmin.assign.readFailed' });
          setReadFailure(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, item.id, item.libraryId, item.kind, search, offset, attempt]);
  async function choose(id: string) {
    const signal = lifetime.current?.signal,
      request = ++generation.current;
    if (!signal || signal.aborted) return;
    setTarget(null);
    setCreatePreview(false);
    setParent('');
    setError(null);
    setReadFailure(false);
    setRetryTarget(id);
    setLoading(true);
    try {
      const detail = await api.detail(id, signal);
      const parentDetail = detail.parentId ? await api.detail(detail.parentId, signal) : null;
      if (!signal.aborted && request === generation.current) {
        setTarget(detail);
        setParent(parentDetail?.title || '');
      }
    } catch (reason) {
      if (!signal.aborted && request === generation.current) {
        setError({ cause: reason, fallback: 'mediaAdmin.assign.readFailed' });
        setReadFailure(true);
      }
    } finally {
      if (!signal.aborted && request === generation.current) setLoading(false);
    }
  }
  async function assign() {
    const signal = lifetime.current?.signal;
    if (!target || saving || !signal || signal.aborted) return;
    setSaving(true);
    setError(null);
    setReadFailure(false);
    try {
      const updated = await api.request<Detail>(
        `editions/${encodeURIComponent(edition.id)}/item`,
        'PUT',
        { targetItemId: target.id, expectedItemId: item.id },
        signal,
      );
      if (!signal.aborted) onAssigned(updated);
    } catch (reason) {
      if (!signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.assign.failed' });
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  async function create() {
    const signal = lifetime.current?.signal;
    if (saving || !createPreview || !newTitle.trim() || !signal || signal.aborted) return;
    setSaving(true);
    setError(null);
    setReadFailure(false);
    try {
      const updated = await api.request<Detail>(
        `editions/${encodeURIComponent(edition.id)}/new-item`,
        'POST',
        { title: newTitle.trim(), expectedItemId: item.id },
        signal,
      );
      if (!signal.aborted) onAssigned(updated);
    } catch (reason) {
      if (!signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.assign.createFailed' });
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  const errorText = error ? mediaActionError(error.cause, t(error.fallback)) : '';
  return (
    <section aria-label={t('mediaAdmin.assign.label')} className="media-edition media-edition-assignment">
      <h3>{t('mediaAdmin.assign.heading', { edition: edition.label })}</h3>
      <p>{t('mediaAdmin.assign.intro', { count: edition.parts.length })}</p>
      <details>
        <summary>{t('mediaAdmin.assign.createSummary')}</summary>
        <p>{t('mediaAdmin.assign.createIntro')}</p>
        <label>
          {t('mediaAdmin.assign.newTitle')}
          <input
            value={newTitle}
            maxLength={200}
            disabled={saving}
            onInput={(event) => {
              setNewTitle(event.currentTarget.value);
              setCreatePreview(false);
            }}
          />
        </label>
        <button
          disabled={saving || !newTitle.trim()}
          onClick={() => {
            setCreatePreview(true);
            setTarget(null);
          }}
        >
          {t('mediaAdmin.assign.preview')}
        </button>
        {createPreview && (
          <section aria-label={t('mediaAdmin.assign.confirmCreateLabel')}>
            <h4>
              {item.title} → {newTitle.trim()}
            </h4>
            <p>{t('mediaAdmin.assign.createBody', { edition: edition.label, count: edition.parts.length })}</p>
            <button disabled={saving} onClick={() => void create()}>
              {t('mediaAdmin.assign.confirmCreate')}
            </button>
            <button disabled={saving} onClick={() => setCreatePreview(false)}>
              {t('mediaAdmin.assign.cancelCreate')}
            </button>
          </section>
        )}
      </details>
      <form
        className="media-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
          setSearch(query.trim());
          setAttempt((value) => value + 1);
        }}
      >
        <label>
          {t('mediaAdmin.assign.find')}
          <input
            value={query}
            disabled={saving}
            maxLength={200}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <button disabled={saving}>{t('mediaAdmin.assign.search')}</button>
      </form>
      {loading && <MediaLoading label={t('mediaAdmin.assign.loading')} layout="tracks" count={3} />}
      {errorText && (
        <div className="media-error" role="alert">
          <p>{errorText}</p>
          {readFailure && (
            <button
              disabled={loading || saving}
              onClick={() => {
                if (retryTarget) void choose(retryTarget);
                else setAttempt((value) => value + 1);
              }}
            >
              {t('mediaAdmin.assign.retry')}
            </button>
          )}
        </div>
      )}
      {!loading && !error && !items.length && <p>{t('mediaAdmin.assign.empty')}</p>}
      {items.map((candidate) => (
        <div key={candidate.id} className="media-row">
          <span>
            {candidate.title}
            <small>{String(candidate.overrides.year ?? candidate.metadata.year ?? '')}</small>
          </span>
          <button disabled={saving || loading} onClick={() => void choose(candidate.id)}>
            {t('mediaAdmin.assign.choose')}
          </button>
        </div>
      ))}
      {total > 60 && (
        <nav className="media-toolbar" aria-label={t('mediaAdmin.assign.pages')}>
          <button disabled={saving || loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 60))}>
            {t('mediaAdmin.order.previous')}
          </button>
          <span>
            {Math.floor(offset / 60) + 1} / {Math.ceil(total / 60)}
          </span>
          <button disabled={saving || loading || offset + 60 >= total} onClick={() => setOffset(offset + 60)}>
            {t('mediaAdmin.order.next')}
          </button>
        </nav>
      )}
      {target && (
        <section aria-label={t('mediaAdmin.assign.confirmLabel')}>
          <h4>
            {item.title} → {target.title}
          </h4>
          {parent && <p>{t('mediaAdmin.assign.parent', { parent })}</p>}
          <p>
            {t('mediaAdmin.assign.targetVersions', {
              versions:
                target.editions.map((entry) => entry.label).join(t('mediaAdmin.listSeparator')) || t('mediaAdmin.none'),
            })}
          </p>
          {target.editions.map((entry) => (
            <p key={entry.id}>
              {t('mediaAdmin.assign.versionParts', {
                label: entry.label,
                parts:
                  entry.parts
                    .slice(0, 3)
                    .map((part) => part.title)
                    .join(t('mediaAdmin.listSeparator')) + (entry.parts.length > 3 ? '…' : ''),
              })}
            </p>
          ))}
          <button disabled={saving || loading} onClick={() => void assign()}>
            {t('mediaAdmin.assign.confirm')}
          </button>
          <button disabled={saving} onClick={() => setTarget(null)}>
            {t('mediaAdmin.assign.cancel')}
          </button>
        </section>
      )}
    </section>
  );
}
