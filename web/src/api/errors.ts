import type { ApiErrorBody } from './types.ts';
import { errorMessageKey } from '../shared/i18n/error-messages.ts';
import { getLocale } from '../shared/i18n/store.ts';
import { t } from '../shared/i18n/translate.ts';
import type { MessageKey } from '../shared/i18n/types.ts';

/**
 * Every failure the client can distinguish, in one place.
 *
 * `offline` is not a server error: it means the request never reached a server.
 * The whole three-state design (LAN / public / fully offline, product design
 * §4) hangs off this being a first-class outcome rather than a generic throw.
 */
export type ApiErrorKind =
  'offline' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'bad_request' | 'server' | 'aborted';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly code: string;
  readonly status: number;

  constructor(kind: ApiErrorKind, message: string, code = '', status = 0) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.code = code;
    this.status = status;
  }

  /** True when the failure is a connectivity problem and a retry may succeed. */
  get isConnectivity(): boolean {
    return this.kind === 'offline';
  }

  /**
   * True when the failure means the stored credentials are no longer usable.
   *
   * A 403 is ambiguous on this API and the distinction matters: the server uses it
   * both for "your account is gone" (`ACCOUNT_DISABLED`, which has to sign the
   * reader out) and for "that operation is refused" (`ADMIN_REQUIRED`,
   * `PATH_TRAVERSAL`, `READ_ONLY_MOUNT` — none of which say anything about the
   * session). Treating every 403 as a dead session meant a reader who tried to
   * rename a file on a read-only mount was thrown back to the login screen, with
   * their credentials silently discarded, for an error that had nothing to do
   * with signing in.
   *
   * So the code decides, and the status is only the fallback for a 403 whose code
   * the client cannot classify.
   */
  get isAuthFailure(): boolean {
    // Source credentials are independent of the reader account session.
    if (['AUTH_REQUIRED', 'AUTH_EXPIRED', 'VERIFICATION_REQUIRED'].includes(this.code)) return false;
    if (this.kind === 'unauthorized') return true;
    if (this.kind !== 'forbidden') return false;
    return AUTH_FAILURE_CODES.has(this.code);
  }
}

/** The 403 codes that mean the session itself is no longer valid. */
const AUTH_FAILURE_CODES = new Set(['ACCOUNT_DISABLED', 'TOKEN_INVALID', 'NO_TOKEN']);

const KIND_BY_STATUS: Record<number, ApiErrorKind> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
};

export function errorForStatus(status: number): ApiErrorKind {
  if (KIND_BY_STATUS[status]) return KIND_BY_STATUS[status]!;
  if (status >= 500) return 'server';
  return 'server';
}

export function parseErrorBody(raw: string): { code: string; message: string } {
  try {
    const parsed = JSON.parse(raw) as ApiErrorBody;
    if (parsed?.error?.code) return { code: parsed.error.code, message: parsed.error.message ?? '' };
  } catch {
    // Non-JSON error bodies (a proxy's HTML error page, an empty 502) are
    // common when a self-hosted instance sits behind a reverse proxy.
  }
  return { code: '', message: raw.slice(0, 200) };
}

const HAS_CJK = /[\u4e00-\u9fff]/;

/** Errors the client wrote itself, in the interface language (see `readerFacing`). */
const READER_FACING = new WeakSet<Error>();

/**
 * Marks an error whose message the client wrote for the reader, through `t()`: it
 * is shown as is by `describeError` in every language. Returns the error, so a
 * throw reads `throw readerFacing(new Error(t('…')))`.
 */
export function readerFacing<E extends Error>(error: E): E {
  READER_FACING.add(error);
  return error;
}

/**
 * Whether a message was written for the interface: the client's own (marked), or —
 * the server still writes Chinese — a Chinese message while the interface is Chinese.
 */
function writtenForReader(error: Error): boolean {
  return READER_FACING.has(error) || (getLocale() === 'zh-CN' && HAS_CJK.test(error.message));
}

const KIND_MESSAGE_KEYS = {
  offline: 'error.kind.offline',
  unauthorized: 'error.kind.unauthorized',
  forbidden: 'error.kind.forbidden',
  not_found: 'error.kind.not_found',
  conflict: 'error.kind.conflict',
  bad_request: 'error.kind.bad_request',
  server: 'error.kind.server',
  aborted: 'error.kind.aborted',
} as const satisfies Record<ApiErrorKind, MessageKey>;

/**
 * The sentence a screen shows for a failure (docs/ui.md §4: say what happened).
 *
 * Messages come from three places — the server's own wording, the transport
 * (`request failed with status 502`, a browser's `Failed to fetch`) and a
 * proxy's error page — and only the first is written for a reader. A message
 * with Chinese in it was written for the interface and is shown as is while the
 * interface is Chinese; in another language a known error code is worded from the
 * dictionary instead. Anything else is a diagnostic, and the screen says what kind
 * of failure it was. Connectivity failures always use our sentence: the browser's
 * text for them is never useful and differs per engine.
 */
export function describeError(error: unknown, fallback = t('error.generic')): string {
  if (error instanceof ApiError) {
    if (error.code === 'TIMEOUT') return t('error.timeout');
    if (error.kind === 'offline' && error.code !== 'STREAM_INTERRUPTED') return t(KIND_MESSAGE_KEYS.offline);
    if (writtenForReader(error)) return error.message;
    const key = getLocale() === 'zh-CN' ? undefined : errorMessageKey(error.code);
    return t(key ?? KIND_MESSAGE_KEYS[error.kind]);
  }
  if (error instanceof Error && writtenForReader(error)) return error.message;
  return fallback;
}
