import { t, type MessageKey } from '../../../shared/i18n/index.ts';

const errors = {
  'probe-upgrade-failed': 'mediaAdmin.scanFeedback.probeUpgradeFailed',
  'directory-unavailable': 'mediaAdmin.scanFeedback.directoryUnavailable',
  'openlist-auth-failed': 'mediaAdmin.scanFeedback.openlistAuthFailed',
  'openlist-unavailable': 'mediaAdmin.scanFeedback.openlistUnavailable',
  'scan-failed': 'mediaAdmin.scanFeedback.scanFailed',
  'server-restarted': 'mediaAdmin.scanFeedback.serverRestarted',
  cancelled: 'mediaAdmin.scanFeedback.cancelled',
} as const satisfies Record<string, MessageKey>;
/** What to tell an admin about a failed scan, in the current interface language. */
export const scanFeedback = (code: string | null) =>
  !code
    ? ''
    : Object.hasOwn(errors, code)
      ? t(errors[code as keyof typeof errors])
      : t('mediaAdmin.scanFeedback.unknown');
