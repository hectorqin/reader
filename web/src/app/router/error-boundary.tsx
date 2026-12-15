import { isRouteErrorResponse, useRouteError, useNavigate } from 'react-router-dom';
import { Button } from '../../ui/toolkit.tsx';
import { useI18n } from '../../shared/i18n/index.ts';

/**
 * A lazily loaded screen (lazy-pages.tsx) whose chunk is gone: the server was updated
 * while this tab still ran the old client, which asks for the old chunk hashes. The
 * fix is a reload, so the screen says that instead of echoing the browser's message.
 */
const staleChunk = (error: unknown) =>
  error instanceof Error &&
  /dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(
    error.message,
  );

export function RouteErrorBoundary() {
  const error = useRouteError();
  const navigate = useNavigate();
  const { t } = useI18n();
  if (staleChunk(error))
    return (
      <div className="page-state" role="alert">
        <h2>{t('common.routeError.updatedTitle')}</h2>
        <p>{t('common.routeError.updatedBody')}</p>
        <Button className="primary" onClick={() => window.location.reload()}>
          {t('common.action.reload')}
        </Button>
      </div>
    );
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : t('common.routeError.loadFailed');
  return (
    <div className="page-state" role="alert">
      <h2>{t('common.routeError.unavailable')}</h2>
      <p>{message}</p>
      <Button className="primary" onClick={() => navigate('/')}>
        {t('common.action.backHome')}
      </Button>
    </div>
  );
}
