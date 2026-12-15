import { zhCN } from './locales/zh-CN/index.ts';
import type { Locale, LocalePreference, MessageKey, MessageValue } from './types.ts';

/**
 * The interface language: one per device, like the server address, so it applies on
 * the sign-in page and survives switching accounts (docs/i18n.md §2.3).
 */
export const LOCALE_STORAGE_KEY = 'reader.locale';
export const LOCALES: readonly Locale[] = ['zh-CN', 'en'];
/**
 * With nothing stored the interface follows the device (docs/i18n.md §2.3), so a
 * first visit from an English browser is English before anyone finds the switch.
 */
export const DEFAULT_LOCALE_PREFERENCE: LocalePreference = 'auto';

/**
 * Where `auto` looks. Left empty it reads the real device; tests pass a browser's
 * languages to check the first-visit resolution under Node.
 */
export interface LocaleEnvironment {
  languages?: readonly string[];
  node?: boolean;
}
let environment: LocaleEnvironment = {};

type Dictionary = Record<MessageKey, MessageValue>;

const dictionaries: Partial<Record<Locale, Dictionary>> = { 'zh-CN': zhCN };
const loaders: Record<Locale, () => Promise<Dictionary>> = {
  'zh-CN': async () => zhCN,
  // Its own content-hashed chunk: precached by the service worker, shipped in the Android bundle.
  en: async () => (await import('./locales/en/index.ts')).en,
};

let preference: LocalePreference = DEFAULT_LOCALE_PREFERENCE;
let locale: Locale = 'zh-CN';
let generation = 0;
const listeners = new Set<() => void>();

function isPreference(value: unknown): value is LocalePreference {
  return value === 'auto' || LOCALES.includes(value as Locale);
}

/** Node (the test runners) has no device language worth following: keep the base. */
function isNodeRuntime(): boolean {
  const scope = globalThis as { process?: { versions?: { node?: string } } };
  return typeof scope.process?.versions?.node === 'string';
}

function deviceLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  if (navigator.languages?.length) return navigator.languages;
  return navigator.language ? [navigator.language] : [];
}

/**
 * The language a preference shows. `auto` follows the device's first language: any
 * Chinese one gives zh-CN, anything else English. Under Node it is always zh-CN, so
 * tests never depend on the machine's locale.
 */
export function resolveLocale(
  value: LocalePreference,
  languages: readonly string[] = environment.languages ?? deviceLanguages(),
  node: boolean = environment.node ?? isNodeRuntime(),
): Locale {
  if (value !== 'auto') return value;
  if (node) return 'zh-CN';
  const first = languages[0]?.toLowerCase();
  if (!first) return 'zh-CN';
  return first.startsWith('zh') ? 'zh-CN' : 'en';
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readStoredPreference(): LocalePreference {
  try {
    const value = storage()?.getItem(LOCALE_STORAGE_KEY);
    return isPreference(value) ? value : DEFAULT_LOCALE_PREFERENCE;
  } catch {
    return DEFAULT_LOCALE_PREFERENCE;
  }
}

function syncDocument(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/**
 * Loads what `next` resolves to, then switches; a newer call that finished first wins.
 * A dictionary that fails to load (an offline device without the chunk) leaves the
 * current language in place instead of showing keys.
 */
async function apply(next: LocalePreference): Promise<void> {
  const run = ++generation;
  const target = resolveLocale(next);
  let loaded = dictionaries[target];
  if (!loaded) {
    try {
      loaded = await loaders[target]();
      dictionaries[target] = loaded;
    } catch {
      loaded = undefined;
    }
  }
  if (run !== generation) return;
  const changed = preference !== next || (loaded !== undefined && locale !== target);
  preference = next;
  if (loaded) locale = target;
  syncDocument();
  if (changed) notify();
}

/** Reads the stored preference and loads its dictionary. Await it before the first render. */
export async function initI18n(env: LocaleEnvironment = {}): Promise<Locale> {
  environment = env;
  await apply(readStoredPreference());
  return locale;
}

/** Saves a preference for this device and switches to it. */
export async function setLocalePreference(next: LocalePreference): Promise<void> {
  try {
    storage()?.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Private mode or a full quota: still switch for this session.
  }
  await apply(next);
}

export function getLocale(): Locale {
  return locale;
}

export function getLocalePreference(): LocalePreference {
  return preference;
}

/** The message for `key` in the current language, falling back to the base dictionary. */
export function lookup(key: MessageKey): MessageValue | undefined {
  return dictionaries[locale]?.[key] ?? zhCN[key];
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== LOCALE_STORAGE_KEY) return;
  void apply(readStoredPreference());
}

function onLanguageChange(): void {
  if (preference === 'auto') void apply('auto');
}

/**
 * Called after every language change: a save here, one in another tab (`storage`),
 * or the device language while following it. Returns the unsubscribe.
 */
export function subscribeLocale(listener: () => void): () => void {
  const first = listeners.size === 0;
  listeners.add(listener);
  if (first && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
    window.addEventListener('languagechange', onLanguageChange);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('languagechange', onLanguageChange);
    }
  };
}
