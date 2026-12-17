import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Detail, Edition, MediaApi } from '../api/media-api.ts';
import { mediaActionError } from './action-error.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

export function EditionOrder({
  api,
  edition,
  onUpdated,
}: {
  api: MediaApi;
  edition: Edition;
  onUpdated: (detail: Detail) => void;
}) {
  const { t } = useI18n();
  const [parts, setParts] = useState(edition.parts),
    [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<{ cause: unknown } | null>(null);
  const [reset, setReset] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  const changed = parts.some((part, index) => part.id !== edition.parts[index]?.id);
  const pages = Math.max(1, Math.ceil(parts.length / 50));
  function move(index: number, offset: number) {
    const next = parts.slice(),
      target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setParts(next);
    setPage(Math.floor(target / 50));
  }
  async function save() {
    const signal = abort.current?.signal;
    if (busy || !signal || signal.aborted || !edition.revision) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.request<Detail>(
        `editions/${encodeURIComponent(edition.id)}/order`,
        'PUT',
        { expectedRevision: edition.revision, partIds: reset ? null : parts.map((part) => part.id) },
        signal,
      );
      if (!signal.aborted) onUpdated(result);
    } catch (reason) {
      if (!signal.aborted) setError({ cause: reason });
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  const errorText = error ? mediaActionError(error.cause, t('mediaAdmin.order.failed')) : '';
  return (
    <section aria-label={t('mediaAdmin.order.label')} className="media-edition-order">
      <p>{t('mediaAdmin.order.intro')}</p>
      <label>
        <input
          type="checkbox"
          checked={reset}
          disabled={busy}
          onChange={(event) => setReset(event.currentTarget.checked)}
        />
        {t('mediaAdmin.order.reset')}
      </label>
      {!reset &&
        parts.slice(page * 50, (page + 1) * 50).map((part, offset) => {
          const index = page * 50 + offset;
          return (
            <div className="media-row" key={part.id}>
              <span>
                {index + 1}. {part.title}
              </span>
              <div className="media-order-actions">
                <button
                  aria-label={t('mediaAdmin.order.moveUpItem', { title: part.title })}
                  title={t('mediaAdmin.order.moveUp')}
                  disabled={busy || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <Icon name="arrow-up" size={16} />
                </button>
                <button
                  aria-label={t('mediaAdmin.order.moveDownItem', { title: part.title })}
                  title={t('mediaAdmin.order.moveDown')}
                  disabled={busy || index === parts.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <Icon name="arrow-down" size={16} />
                </button>
              </div>
            </div>
          );
        })}
      {!reset && pages > 1 && (
        <nav className="media-toolbar" aria-label={t('mediaAdmin.order.pages')}>
          <button disabled={busy || page === 0} onClick={() => setPage(page - 1)}>
            {t('mediaAdmin.order.previous')}
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button disabled={busy || page + 1 >= pages} onClick={() => setPage(page + 1)}>
            {t('mediaAdmin.order.next')}
          </button>
        </nav>
      )}
      <button
        disabled={busy || !edition.revision || parts.length > 10000 || (!changed && !reset)}
        onClick={() => void save()}
      >
        {t('mediaAdmin.order.save')}
      </button>
      {parts.length > 10000 && <p>{t('mediaAdmin.order.tooMany')}</p>}
      {errorText && (
        <p className="media-error" role="alert">
          {errorText}
        </p>
      )}
    </section>
  );
}
