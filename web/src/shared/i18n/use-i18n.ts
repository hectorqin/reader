import { useMemo, useSyncExternalStore } from 'react';
import { getLocale, getLocalePreference, setLocalePreference, subscribeLocale } from './store.ts';
import { t, tParts } from './translate.ts';
import type { Locale, LocalePreference } from './types.ts';

const snapshot = () => `${getLocale()}|${getLocalePreference()}`;

/**
 * The interface language for a component: re-renders on every switch (here, in
 * another tab, or the device language while following it).
 */
export function useI18n(): {
  t: typeof t;
  tParts: typeof tParts;
  locale: Locale;
  preference: LocalePreference;
  setPreference(value: LocalePreference): Promise<void>;
} {
  const raw = useSyncExternalStore(subscribeLocale, snapshot, snapshot);
  return useMemo(() => {
    const [locale, preference] = raw.split('|') as [Locale, LocalePreference];
    return { t, tParts, locale, preference, setPreference: setLocalePreference };
  }, [raw]);
}
