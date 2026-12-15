/**
 * The interface language a request asks AI output in.
 *
 * Only languages the server writes prompts for are returned; anything else
 * (missing header, `fr`, `*`) falls back to the default `zh-CN`.
 */
export type RequestLocale = 'zh-CN' | 'en';

export const DEFAULT_LOCALE: RequestLocale = 'zh-CN';

function supported(tag: string): RequestLocale | null {
  const lower = tag.toLowerCase();
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  if (lower === 'zh' || lower.startsWith('zh-')) return 'zh-CN';
  return null;
}

/**
 * Normalizes an `Accept-Language` header: the supported tag with the highest
 * weight wins (ties keep header order, `q=0` means "not this one").
 */
export function resolveRequestLocale(acceptLanguage?: string | readonly string[] | null): RequestLocale {
  const header = Array.isArray(acceptLanguage) ? acceptLanguage.join(',') : acceptLanguage;
  if (typeof header !== 'string' || !header.trim()) return DEFAULT_LOCALE;
  const ranges = header
    .split(',')
    .map((part, index) => {
      const [rawTag = '', ...params] = part.split(';');
      let q = 1;
      for (const param of params) {
        const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param);
        if (match) {
          const value = Number.parseFloat(match[1]!);
          q = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
        }
      }
      return { tag: rawTag.trim(), q, index };
    })
    .filter((range) => range.tag && range.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const range of ranges) {
    const locale = supported(range.tag);
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}

/**
 * The cache key of AI output in `locale`.
 *
 * `zh-CN` keeps the bare hex hash every existing row was written with, so old
 * caches stay valid; any other language is namespaced as `${locale}:${hash}`.
 * Hex never contains `:`, which is what {@link localeHashFilter} relies on.
 */
export function localizedHash(hash: string, locale: RequestLocale): string {
  return locale === DEFAULT_LOCALE ? hash : `${locale}:${hash}`;
}

/**
 * An SQL condition (and its parameters) restricting `column` to hashes written
 * by {@link localizedHash} for `locale`, for queries that do not match one exact hash.
 */
export function localeHashFilter(column: string, locale: RequestLocale): { sql: string; params: string[] } {
  return locale === DEFAULT_LOCALE
    ? { sql: `instr(${column}, ':') = 0`, params: [] }
    : { sql: `${column} LIKE ?`, params: [`${locale}:%`] };
}
