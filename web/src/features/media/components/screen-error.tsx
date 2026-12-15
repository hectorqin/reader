import { ApiError } from '../../../api/errors.ts';
import { Icon } from '../../../ui/icon.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';

export function MediaScreenError({
  error,
  message,
  busy,
  onRetry,
  onBack,
  fullPage = false,
  retryLabel,
  backLabel,
}: {
  error: unknown;
  message: string;
  busy: boolean;
  onRetry: () => void;
  onBack?: (() => void) | undefined;
  fullPage?: boolean;
  retryLabel?: string;
  backLabel?: string;
}) {
  const { t } = useI18n();
  const effectiveRetryLabel = retryLabel ?? t('common.action.retry');
  const effectiveBackLabel = backLabel ?? t('media.back.channel');
  let title = '',
    hint = '';
  if (error instanceof ApiError) {
    if (error.code === 'MEDIA_STARTING') {
      title = t('media.screenError.startingTitle');
      hint = t('media.screenError.startingHint');
    } else if (error.code === 'MEDIA_UNAVAILABLE') {
      title = t('media.screenError.unavailableTitle');
      hint = t('media.screenError.unavailableHint');
    } else if (error.kind === 'offline') {
      title = t('media.screenError.offlineTitle');
      hint = t('media.screenError.offlineHint');
    } else if (error.kind === 'forbidden' && error.code === 'ADMIN_REQUIRED') {
      title = t('media.screenError.adminTitle');
      hint = t('media.screenError.adminHint');
    } else if (error.kind === 'forbidden' && !error.isAuthFailure) {
      title = t('media.screenError.forbiddenTitle');
      hint = t('media.screenError.forbiddenHint');
    } else if (error.kind === 'not_found') {
      title = t('media.screenError.notFoundTitle');
      hint = t('media.screenError.notFoundHint');
    }
  }
  const glyph =
    error instanceof ApiError && error.kind === 'offline'
      ? 'offline'
      : error instanceof ApiError && error.kind === 'not_found'
        ? 'folder-missing'
        : error instanceof ApiError && error.kind === 'forbidden' && !error.isAuthFailure
          ? 'lock'
          : 'warning';
  const detail =
    error instanceof ApiError && error.kind === 'offline'
      ? t('media.screenError.offlineDetail')
      : error instanceof ApiError && error.code === 'ADMIN_REQUIRED'
        ? t('media.screenError.adminDetail')
        : message;
  if (fullPage) {
    const forbidden =
      error instanceof ApiError &&
      error.kind === 'forbidden' &&
      !error.isAuthFailure &&
      error.code !== 'ADMIN_REQUIRED';
    const unavailable = error instanceof ApiError && (error.kind === 'offline' || error.code === 'MEDIA_UNAVAILABLE');
    return (
      <section className="media-error media-screen-error is-page" role="alert">
        <span className="media-state-icon">
          <Icon name={forbidden ? 'lock' : 'warning'} size={32} />
        </span>
        <strong>
          {forbidden
            ? t('media.screenError.fullForbiddenTitle')
            : unavailable
              ? t('media.screenError.fullUnavailableTitle')
              : title || t('media.screenError.readFailedTitle')}
        </strong>
        <p>
          {forbidden
            ? t('media.screenError.fullForbiddenBody')
            : unavailable
              ? t('media.screenError.fullUnavailableBody')
              : hint || detail}
        </p>
        <div className="media-screen-error-actions">
          {forbidden && onBack ? (
            <button type="button" className="media-primary" onClick={onBack}>
              {effectiveBackLabel}
            </button>
          ) : (
            <button type="button" className="media-primary" disabled={busy} onClick={onRetry}>
              {unavailable ? t('media.screenError.reconnect') : effectiveRetryLabel}
            </button>
          )}
        </div>
      </section>
    );
  }
  return (
    <div className={'media-error media-screen-error' + (fullPage ? ' is-page' : '')} role="alert">
      {fullPage && <Icon name={glyph} size={32} />}
      {(title || fullPage) && <strong>{title || t('media.screenError.readFailedTitle')}</strong>}
      <p>{detail}</p>
      {hint && <p>{hint}</p>}
      <div className="media-screen-error-actions">
        <button type="button" className={fullPage ? 'media-primary' : undefined} disabled={busy} onClick={onRetry}>
          {effectiveRetryLabel}
        </button>
        {onBack && (
          <button type="button" onClick={onBack}>
            {effectiveBackLabel}
          </button>
        )}
      </div>
    </div>
  );
}
