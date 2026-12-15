import type { SourcePage } from '../api/sources.ts';
import { useI18n } from '../shared/i18n/index.ts';
import { Icon } from './toolkit.tsx';

/** Provider-neutral feedback shared by search and alternative-source catalogs. */
export function CatalogFeedback({
  page,
  merged = false,
  searching = false,
  count = page.items.length,
  compact = false,
}: {
  page: SourcePage;
  merged?: boolean;
  searching?: boolean;
  count?: number;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="catalog-feedback">
      {!compact && (
        <div className="catalog-summary" role="status">
          <strong>{t(merged ? 'sources.feedback.found' : 'sources.feedback.page', { count })}</strong>
          {!!page.errors?.length && (
            <span>
              <Icon name="warning" />
              {t('sources.feedback.failedSources', { count: page.errors.length })}
            </span>
          )}
        </div>
      )}
      {page.title && !merged && <p className="catalog-context">{page.title}</p>}
      {!!page.errors?.length && (
        <details className="catalog-errors" open={!compact && !page.items.length && !searching}>
          <summary>{t('sources.feedback.details')}</summary>
          <ul>
            {page.errors.map((error, index) => (
              <li key={index}>
                <strong>{error.source}</strong>
                <p>{error.message}</p>
                <code>{error.code}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
