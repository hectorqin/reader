import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Callout, Icon } from '../../../ui/toolkit.tsx';
import type { ReactNode } from 'react';
import { useMediaChannel } from '../hooks/use-media-channel.ts';
import { ChannelSegments, swipeCatalogTarget } from './channel-navigation.tsx';
import { useSwipeTabs } from '../../../shared/ui/use-swipe-tabs.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { ApiError, describeError } from '../../../api/errors.ts';
import { MediaScreenError } from './screen-error.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';
import { LocalizedError } from '../../../formats/localized-error.ts';

/** `emptyChannel`: the channel has no library, so a swipe moves by channel (see swipeCatalogTarget). */
export function MediaPageFrame({
  title,
  subtitle,
  children,
  actions,
  className,
  backTo,
  backLabel,
  hideHeader = false,
  emptyChannel = false,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  backTo?: string;
  backLabel?: string;
  hideHeader?: boolean;
  emptyChannel?: boolean;
}) {
  const { t } = useI18n();
  const channel = useMediaChannel();
  const location = useLocation();
  const stateReturn =
    typeof location.state?.returnTo === 'string' && location.state.returnTo.startsWith('/media/')
      ? location.state.returnTo
      : undefined;
  const target = backTo ?? stateReturn ?? `/media/${channel}`;
  const label = backLabel ?? (stateReturn ? t('media.back.previous') : t('media.back.channel'));
  const rootClassName = ['media-screen', 'media-page', className].filter(Boolean).join(' ');
  const catalog = className?.split(/\s+/).includes('media-catalog-page') ?? false;
  const navigate = useNavigate();
  // On a phone the catalog tabs are also a swipe apart (see swipeCatalogTarget).
  const swipe = useSwipeTabs<HTMLDivElement>(
    catalog
      ? (direction) => {
          const target = swipeCatalogTarget(
            location.pathname,
            location.search,
            direction,
            emptyChannel ? 'channel' : 'category',
          );
          if (target) navigate(target);
          return target !== null;
        }
      : null,
  );
  return (
    <div ref={swipe} className={rootClassName}>
      {!hideHeader && (
        <header className="media-heading">
          {catalog ? (
            <>
              {/* The visible title is the segmented switch; the page still needs its one h1. */}
              <h1 className="media-visually-hidden">{title}</h1>
              <span className="media-mobile-title">
                <ChannelSegments current={channel} />
              </span>
            </>
          ) : (
            <div className="media-page-heading">
              <Link className="media-back-button" to={target} aria-label={label} title={label}>
                <Icon name="chevron-left" />
              </Link>
              <h1>{title}</h1>
              {subtitle && <span className="media-heading-context">{subtitle}</span>}
            </div>
          )}
          <div
            id={className?.split(/\s+/).includes('media-secondary-page') ? 'media-heading-actions-host' : undefined}
            className="media-heading-actions"
          >
            {actions}
          </div>
        </header>
      )}
      {children}
    </div>
  );
}
export function QueryFeedback({
  pending,
  error,
  retry,
}: {
  pending?: boolean;
  error?: Error | null;
  retry?: () => void;
}) {
  const { t } = useI18n();
  if (pending) return <FloatingNotice message={t('common.state.loadingPage')} busy />;
  // Media-service states (starting, unavailable, offline, no permission) get MediaScreenError's words, not the raw error code.
  if (error)
    return error instanceof ApiError ? (
      <MediaScreenError error={error} message={error.message} busy={false} onRetry={retry ?? (() => undefined)} />
    ) : (
      <Callout
        tone="error"
        title={t('media.loadFailed')}
        {...(retry ? { action: { label: t('common.action.retry'), onClick: retry } } : {})}
      >
        {error instanceof LocalizedError ? error.localized() : describeError(error)}
      </Callout>
    );
  return null;
}
