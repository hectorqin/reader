import { createElement, Fragment, type ReactNode } from 'react';
import { getLocale, lookup } from './store.ts';
import type { MessageKey, MessageValue, ParamsOf, SlotsOf } from './types.ts';

const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;
const pluralRules = new Map<string, Intl.PluralRules>();

function rulesFor(locale: string): Intl.PluralRules {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules;
}

/** The template for `key`: plural messages pick a form by `count`, falling back to `other`. */
function template(key: MessageKey, values: Record<string, unknown> | undefined): string {
  const value: MessageValue | undefined = lookup(key);
  if (value === undefined) return key;
  if (typeof value === 'string') return value;
  const count = Number(values?.['count']);
  if (!Number.isFinite(count)) return value.other;
  if (count === 0 && value.zero) return value.zero;
  const category = rulesFor(getLocale()).select(count) as keyof typeof value;
  return value[category] || value.other;
}

/**
 * The message for `key` in the current language. Placeholders `{name}` are filled
 * from `params`; their names are checked against the zh-CN dictionary at compile time.
 */
export function t<K extends MessageKey>(key: K, ...args: ParamsOf<K>): string {
  const params = args[0] as Record<string, string | number> | undefined;
  const text = template(key, params);
  if (!params) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

/**
 * The message as React nodes, with each `{name}` replaced by the given node (a link,
 * `<strong>`, …): rich text without building HTML. Text parts stay strings, so they
 * are escaped like any other child.
 */
export function tParts<K extends MessageKey>(key: K, ...args: SlotsOf<K, ReactNode>): ReactNode[] {
  const slots = args[0] as Record<string, ReactNode> | undefined;
  const text = template(key, slots as Record<string, unknown> | undefined);
  const parts: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    const name = match[1]!;
    parts.push(
      slots && Object.hasOwn(slots, name) ? createElement(Fragment, { key: `slot-${index++}` }, slots[name]) : match[0],
    );
    last = start + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
