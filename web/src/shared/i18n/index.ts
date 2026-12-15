/** The interface-language layer (docs/i18n.md §2). Import from here, not from the files behind it. */
export { t, tParts } from './translate.ts';
export {
  DEFAULT_LOCALE_PREFERENCE,
  LOCALE_STORAGE_KEY,
  LOCALES,
  getLocale,
  getLocalePreference,
  initI18n,
  resolveLocale,
  setLocalePreference,
  subscribeLocale,
} from './store.ts';
export { formatDate, formatDateTime, formatNumber, formatPercent, formatRelativeTime } from './format.ts';
export { ERROR_MESSAGE_KEYS, errorMessageKey, formatApiError } from './error-messages.ts';
export { useI18n } from './use-i18n.ts';
export type { LocaleEnvironment } from './store.ts';
export type { Locale, LocalePreference, MessageKey, MessageValue, ParamsOf, PluralForms } from './types.ts';
