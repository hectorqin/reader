import { ApiError } from '../../api/errors.ts';
import type { MessageKey } from './types.ts';
import { t } from './translate.ts';

/**
 * Server error codes (`{ error: { code, message } }`, server/src/lib/errors.ts) with
 * wording of their own. The server's `message` is for logs and old clients; the
 * reader sees the localized text, and the message only for a code not listed here.
 */
export const ERROR_MESSAGE_KEYS = {
  BAD_REQUEST: 'error.code.BAD_REQUEST',
  BAD_PAYLOAD: 'error.code.BAD_PAYLOAD',
  UNAUTHORIZED: 'error.code.UNAUTHORIZED',
  FORBIDDEN: 'error.code.FORBIDDEN',
  NOT_FOUND: 'error.code.NOT_FOUND',
  CONFLICT: 'error.code.CONFLICT',
  RATE_LIMITED: 'error.code.RATE_LIMITED',
  AUTH_RATE_LIMITED: 'error.code.AUTH_RATE_LIMITED',
  BAD_CREDENTIALS: 'error.code.BAD_CREDENTIALS',
  TOKEN_INVALID: 'error.code.TOKEN_INVALID',
  NO_TOKEN: 'error.code.NO_TOKEN',
  REFRESH_INVALID: 'error.code.REFRESH_INVALID',
  ACCOUNT_DISABLED: 'error.code.ACCOUNT_DISABLED',
  ADMIN_REQUIRED: 'error.code.ADMIN_REQUIRED',
  SELF_LOCKOUT: 'error.code.SELF_LOCKOUT',
  USERNAME_TAKEN: 'error.code.USERNAME_TAKEN',
  PASSWORD_TOO_SHORT: 'error.code.PASSWORD_TOO_SHORT',
  REGISTRATION_DISABLED: 'error.code.REGISTRATION_DISABLED',
  INVITE_REQUIRED: 'error.code.INVITE_REQUIRED',
  INVALID_INVITE: 'error.code.INVALID_INVITE',
  PATH_TRAVERSAL: 'error.code.PATH_TRAVERSAL',
  READ_ONLY_MOUNT: 'error.code.READ_ONLY_MOUNT',
  PATH_NOT_FOUND: 'error.code.PATH_NOT_FOUND',
  DIR_NOT_FOUND: 'error.code.DIR_NOT_FOUND',
  DIR_UNREADABLE: 'error.code.DIR_UNREADABLE',
  NOT_A_DIRECTORY: 'error.code.NOT_A_DIRECTORY',
  DESTINATION_EXISTS: 'error.code.DESTINATION_EXISTS',
  BAD_NAME: 'error.code.BAD_NAME',
  NAME_REQUIRED: 'error.code.NAME_REQUIRED',
  NO_PATHS: 'error.code.NO_PATHS',
  NO_FILES: 'error.code.NO_FILES',
  NOT_MULTIPART: 'error.code.NOT_MULTIPART',
  UNSUPPORTED_FORMAT: 'error.code.UNSUPPORTED_FORMAT',
  FILE_MISSING: 'error.code.FILE_MISSING',
  BOOK_NOT_FOUND: 'error.code.BOOK_NOT_FOUND',
  NO_COVER: 'error.code.NO_COVER',
  BAD_RANGE: 'error.code.BAD_RANGE',
  SCAN_RUNNING: 'error.code.SCAN_RUNNING',
  CHAPTER_TOO_LARGE: 'error.code.CHAPTER_TOO_LARGE',
  CHAPTER_NOT_CACHED: 'error.code.CHAPTER_NOT_CACHED',
  BAD_NOTE_TYPE: 'error.code.BAD_NOTE_TYPE',
  SOURCE_NOT_FOUND: 'error.code.SOURCE_NOT_FOUND',
  SOURCE_TYPE_NOT_FOUND: 'error.code.SOURCE_TYPE_NOT_FOUND',
  SOURCE_UNSUPPORTED: 'error.code.SOURCE_UNSUPPORTED',
  INVALID_RESOURCE: 'error.code.INVALID_RESOURCE',
  RESOURCE_GONE: 'error.code.RESOURCE_GONE',
  AUTH_REQUIRED: 'error.code.AUTH_REQUIRED',
  AUTH_EXPIRED: 'error.code.AUTH_EXPIRED',
  VERIFICATION_REQUIRED: 'error.code.VERIFICATION_REQUIRED',
  OPDS_AUTH_REQUIRED: 'error.code.OPDS_AUTH_REQUIRED',
  PLUGIN_INVALID_PACKAGE: 'error.code.PLUGIN_INVALID_PACKAGE',
  PLUGIN_UNAVAILABLE: 'error.code.PLUGIN_UNAVAILABLE',
  PLUGIN_TRUST_REQUIRED: 'error.code.PLUGIN_TRUST_REQUIRED',
  MCP_AUTH_REQUIRED: 'error.code.MCP_AUTH_REQUIRED',
  MEDIA_STARTING: 'error.code.MEDIA_STARTING',
  MEDIA_UNAVAILABLE: 'error.code.MEDIA_UNAVAILABLE',
  MEDIA_DISABLED: 'error.code.MEDIA_DISABLED',
  MEDIA_MISSING: 'error.code.MEDIA_MISSING',
  MEDIA_RANGE: 'error.code.MEDIA_RANGE',
  MEDIA_TICKET: 'error.code.MEDIA_TICKET',
  MEDIA_LIBRARY_BUSY: 'error.code.MEDIA_LIBRARY_BUSY',
  SCRAPE_RUNNING: 'error.code.SCRAPE_RUNNING',
  PLAYBACK_TAKEN_OVER: 'error.code.PLAYBACK_TAKEN_OVER',
  QUEUE_CHANGED: 'error.code.QUEUE_CHANGED',
  MEDIA_PROVIDER_NOT_CONFIGURED: 'error.code.MEDIA_PROVIDER_NOT_CONFIGURED',
  MEDIA_ROOT_INVALID: 'error.code.MEDIA_ROOT_INVALID',
  MEDIA_DIRECTORY_UNAVAILABLE: 'error.code.MEDIA_DIRECTORY_UNAVAILABLE',
  MEDIA_COVER_UNAVAILABLE: 'error.code.MEDIA_COVER_UNAVAILABLE',
  MEDIA_SUBTITLE_INVALID: 'error.code.MEDIA_SUBTITLE_INVALID',
  SPOILER_GUARD: 'error.code.SPOILER_GUARD',
  AI_DISABLED: 'error.code.AI_DISABLED',
  AI_RATE_LIMITED: 'error.code.AI_RATE_LIMITED',
  AI_CONNECTION_FAILED: 'error.code.AI_CONNECTION_FAILED',
  AI_REQUEST_FAILED: 'error.code.AI_REQUEST_FAILED',
  AI_EMPTY_RESPONSE: 'error.code.AI_EMPTY_RESPONSE',
  AI_INVALID_JSON: 'error.code.AI_INVALID_JSON',
  AI_TEXT_TOO_LONG: 'error.code.AI_TEXT_TOO_LONG',
  AI_SCAN_RUNNING: 'error.code.AI_SCAN_RUNNING',
  INVALID_STREAM: 'error.code.INVALID_STREAM',
} as const satisfies Record<string, MessageKey>;

export type ErrorMessageKey = (typeof ERROR_MESSAGE_KEYS)[keyof typeof ERROR_MESSAGE_KEYS];

/** The localized key for a server error code, if it has one. */
export function errorMessageKey(code: string): ErrorMessageKey | undefined {
  return Object.hasOwn(ERROR_MESSAGE_KEYS, code)
    ? ERROR_MESSAGE_KEYS[code as keyof typeof ERROR_MESSAGE_KEYS]
    : undefined;
}

/**
 * What to tell the reader about a failure: a request that never reached the server,
 * a known code, or else the server's own message.
 */
export function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind === 'offline') return t('error.offline');
    if (err.kind === 'aborted') return t('error.aborted');
    const key = errorMessageKey(err.code);
    if (key) return t(key);
    if (err.message) return err.message;
    return t(err.kind === 'server' ? 'error.server' : 'error.unknown');
  }
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return t('error.unknown');
}
