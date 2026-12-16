import { LocalizedError } from '../../../formats/localized-error.ts';

/**
 * Interface wording kept either as raw external text (server/native) or as a
 * wrapped resolver object (never a bare function, so React `setState` never
 * invokes it as an updater) that resolves in the current interface language.
 */
export type LiveText = string | { readonly resolve: () => string };

export function liveText(resolve: () => string): LiveText {
  return { resolve };
}

export function resolveLiveText(value: LiveText): string {
  return typeof value === 'string' ? value : value.resolve();
}

export function errorLiveText(cause: unknown, fallback: () => string): LiveText {
  if (cause instanceof LocalizedError) return liveText(() => cause.localized());
  if (cause instanceof Error) return cause.message;
  return liveText(fallback);
}
