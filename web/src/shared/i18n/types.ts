import type { ZhMessages } from './locales/zh-CN/index.ts';

/** The languages the interface ships in. `zh-CN` is the base dictionary and the default. */
export type Locale = 'zh-CN' | 'en';
/** What the user chose: a fixed language, or `auto` to follow the device's languages. */
export type LocalePreference = 'auto' | Locale;

/**
 * Plural variants of one message, picked by `Intl.PluralRules`. A missing category
 * falls back to `other`, so Chinese needs only `other`.
 */
export interface PluralForms {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}
export type MessageValue = string | PluralForms;

/** Every key of the base (zh-CN) dictionary. */
export type MessageKey = keyof ZhMessages & string;

/** The messages of one dictionary domain, e.g. `DomainMessages<'auth'>`: exactly the keys under `auth.`. */
export type DomainMessages<P extends string> = Record<Extract<MessageKey, `${P}.${string}`>, MessageValue>;

type ExtractPlaceholder<S extends string> = S extends `${string}{${infer Param}}${infer Rest}`
  ? Param | ExtractPlaceholder<Rest>
  : never;

type PluralText<V> =
  | (V extends { other: infer T extends string } ? T : never)
  | (V extends { zero: infer T extends string } ? T : never)
  | (V extends { one: infer T extends string } ? T : never)
  | (V extends { two: infer T extends string } ? T : never)
  | (V extends { few: infer T extends string } ? T : never)
  | (V extends { many: infer T extends string } ? T : never);

type ValuePlaceholders<V> = V extends string ? ExtractPlaceholder<V> : ExtractPlaceholder<PluralText<V>>;

/** The `{param}` names of a message, inferred from the zh-CN literal. */
export type PlaceholdersOf<K extends MessageKey> = ValuePlaceholders<ZhMessages[K]>;

/**
 * The trailing arguments of `t(key, …)`: none for a plain message, and a record with
 * exactly its placeholders otherwise — a missing or misspelt name fails typecheck.
 */
export type ParamsOf<K extends MessageKey> = [PlaceholdersOf<K>] extends [never]
  ? []
  : [params: Record<PlaceholdersOf<K>, string | number>];

/** Like `ParamsOf`, but each slot may be any rendered node (see `tParts`). */
export type SlotsOf<K extends MessageKey, Node> = [PlaceholdersOf<K>] extends [never]
  ? []
  : [slots: Record<PlaceholdersOf<K>, Node>];
