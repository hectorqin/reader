import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Item } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** The detail API supplies all children; bound DOM size without changing their order. */
export function MediaChildList({
  items,
  label,
  renderItems,
}: {
  items: Item[];
  label: 'albums' | 'items';
  renderItems: (items: Item[]) => ReactNode;
}) {
  const { t } = useI18n();
  const noun = t(`media.child.${label}`);
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0);
  const filtered = items.filter((item) => item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const lastPage = Math.max(0, Math.ceil(filtered.length / 60) - 1),
    current = Math.min(page, lastPage);
  return (
    <section aria-label={t('media.child.list', { label: noun })}>
      {items.length > 10 && (
        <div className="media-chapter-filter">
          <label>
            {t('media.child.find', { label: noun })}
            <input
              type="search"
              value={query}
              onInput={(event) => {
                setQuery(event.currentTarget.value);
                setPage(0);
              }}
            />
          </label>
          <span>{t('common.itemCount', { count: filtered.length })}</span>
        </div>
      )}
      {filtered.length ? (
        renderItems(filtered.slice(current * 60, (current + 1) * 60))
      ) : (
        <p className="media-empty">{t('media.child.noMatch', { label: noun })}</p>
      )}
      {lastPage > 0 && (
        <nav className="media-toolbar" aria-label={t('media.child.pages', { label: noun })}>
          <button disabled={current === 0} onClick={() => setPage(current - 1)}>
            {t('media.page.previous')}
          </button>
          <span>
            {current + 1} / {lastPage + 1}
          </span>
          <button disabled={current === lastPage} onClick={() => setPage(current + 1)}>
            {t('media.page.next')}
          </button>
        </nav>
      )}
    </section>
  );
}
