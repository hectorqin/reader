import { ApiError } from '../../../api/errors.ts';
import { t } from '../../../shared/i18n/index.ts';

export function mediaActionError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.kind === 'offline') return t('media.action.offline');
    if (error.code === 'ADMIN_REQUIRED') return t('media.action.adminRequired');
  }
  return error instanceof Error ? error.message : fallback;
}
