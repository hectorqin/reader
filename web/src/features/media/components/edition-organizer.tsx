import { MediaSelect } from './select.tsx';
import { mediaActionError } from './action-error.ts';
import { useEffect, useRef, useState } from 'react';
import type { Detail, Edition, MediaApi } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

export function EditionOrganizer({
  api,
  item,
  edition,
  onUpdated,
}: {
  api: MediaApi;
  item: Detail;
  edition: Edition;
  onUpdated: (detail: Detail) => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'split' | 'merge'>('split'),
    [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]),
    [targetId, setTargetId] = useState('');
  const [preview, setPreview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<{ cause: unknown } | null>(null);
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  const assets = [...new Set(edition.parts.map((part) => part.assetId))].map((id) => ({
    id,
    parts: edition.parts.filter((part) => part.assetId === id),
  }));
  const filtered = assets.filter((asset) =>
    asset.parts.some((part) => part.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 50)),
    current = Math.min(page, pages - 1);
  const target = item.editions.find((entry) => entry.id === targetId),
    others = item.editions.filter((entry) => entry.id !== edition.id);
  const valid =
    !!edition.revision &&
    (mode === 'split'
      ? !!name.trim() && selected.length > 0 && selected.length < assets.length && selected.length <= 2000
      : !!target?.revision);
  async function save() {
    const signal = abort.current?.signal;
    if (!valid || busy || !preview || !signal || signal.aborted) return;
    setBusy(true);
    setError(null);
    try {
      const body =
        mode === 'split'
          ? { expectedRevision: edition.revision, assetIds: selected, label: name.trim() }
          : { expectedRevision: edition.revision, targetEditionId: target!.id, targetRevision: target!.revision };
      const result = await api.request<Detail>(
        `editions/${encodeURIComponent(edition.id)}/${mode}`,
        'POST',
        body,
        signal,
      );
      if (!signal.aborted) {
        setPreview(false);
        setSelected([]);
        setTargetId('');
        onUpdated(result);
      }
    } catch (reason) {
      if (!signal.aborted) setError({ cause: reason });
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const errorText = error ? mediaActionError(error.cause, t('mediaAdmin.organize.failed')) : '';
  return (
    <section aria-label={t('mediaAdmin.edition.organize')} className="media-edition-organizer">
      <p>{t('mediaAdmin.organize.intro')}</p>
      <label>
        {t('mediaAdmin.organize.mode')}
        <MediaSelect
          aria-label={t('mediaAdmin.organize.mode')}
          value={mode}
          disabled={busy || preview}
          onChange={(event) => {
            setMode(event.currentTarget.value as 'split' | 'merge');
            setError(null);
          }}
        >
          <option value="split">{t('mediaAdmin.organize.split')}</option>
          <option value="merge">{t('mediaAdmin.organize.merge')}</option>
        </MediaSelect>
      </label>
      {!preview && mode === 'split' && (
        <>
          <label>
            {t('mediaAdmin.organize.newName')}
            <input
              value={name}
              maxLength={200}
              disabled={busy}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </label>
          <p>{t('mediaAdmin.organize.selected', { selected: selected.length, count: assets.length })}</p>
          {assets.length > 10 && (
            <label>
              {t('mediaAdmin.organize.findFile')}
              <input
                value={query}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  setPage(0);
                }}
              />
            </label>
          )}
          {filtered.slice(current * 50, (current + 1) * 50).map((asset) => (
            <label key={asset.id} className="media-row">
              <input
                type="checkbox"
                checked={selected.includes(asset.id)}
                onChange={(event) =>
                  setSelected(
                    event.currentTarget.checked ? [...selected, asset.id] : selected.filter((id) => id !== asset.id),
                  )
                }
              />
              <span>
                {asset.parts[0]?.title}
                <small>
                  {t('mediaAdmin.organize.fileMeta', {
                    parts: t('mediaAdmin.edition.parts', { count: asset.parts.length }),
                    status: asset.parts.every((part) => part.available)
                      ? t('mediaAdmin.resource.available')
                      : t('mediaAdmin.edition.missing'),
                  })}
                  {asset.parts.length > 1
                    ? t('mediaAdmin.organize.through', { title: asset.parts[asset.parts.length - 1]?.title ?? '' })
                    : ''}
                </small>
              </span>
            </label>
          ))}
          {pages > 1 && (
            <nav className="media-toolbar" aria-label={t('mediaAdmin.organize.pages')}>
              <button disabled={current === 0} onClick={() => setPage(current - 1)}>
                {t('mediaAdmin.order.previous')}
              </button>
              <span>
                {current + 1} / {pages}
              </span>
              <button disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>
                {t('mediaAdmin.order.next')}
              </button>
            </nav>
          )}
        </>
      )}
      {!preview && mode === 'merge' && (
        <>
          <label>
            {t('mediaAdmin.organize.target')}
            <MediaSelect
              aria-label={t('mediaAdmin.organize.target')}
              value={targetId}
              onChange={(event) => setTargetId(event.currentTarget.value)}
            >
              <option key="empty" value="">
                {t('mediaAdmin.organize.chooseVersion')}
              </option>
              {others.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {t('mediaAdmin.organize.versionOption', {
                    label: entry.label,
                    parts: t('mediaAdmin.edition.parts', { count: entry.parts.length }),
                  })}
                </option>
              ))}
            </MediaSelect>
          </label>
          {!others.length && <p>{t('mediaAdmin.organize.noOthers')}</p>}
          <p>{t('mediaAdmin.organize.mergeNote')}</p>
        </>
      )}
      {!preview && (
        <button disabled={!valid || busy} onClick={() => setPreview(true)}>
          {t('mediaAdmin.organize.preview')}
        </button>
      )}
      {preview && (
        <section aria-label={t('mediaAdmin.organize.confirmLabel')}>
          <h3>
            {mode === 'split'
              ? t('mediaAdmin.organize.splitTitle', { source: edition.label, name: name.trim() })
              : t('mediaAdmin.organize.mergeTitle', { source: edition.label, target: String(target?.label) })}
          </h3>
          <p>
            {mode === 'split'
              ? t('mediaAdmin.organize.splitBody', {
                  files: t('mediaAdmin.fileCount', { count: selected.length }),
                  parts: t('mediaAdmin.edition.parts', {
                    count: edition.parts.filter((part) => selected.includes(part.assetId)).length,
                  }),
                  count: assets.length - selected.length,
                })
              : t('mediaAdmin.organize.mergeBody', { count: edition.parts.length + (target?.parts.length || 0) })}
          </p>
          <button disabled={busy || !valid} onClick={() => void save()}>
            {t('mediaAdmin.organize.confirm')}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setPreview(false);
              setError(null);
            }}
          >
            {t('mediaAdmin.organize.back')}
          </button>
        </section>
      )}
      {errorText && (
        <p className="media-error" role="alert">
          {errorText}
        </p>
      )}
    </section>
  );
}
