import { readingText } from './text-anchor.ts';

export const BILINGUAL_LANGUAGES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'ru'] as const;

export interface BilingualPreferences {
  enabled: boolean;
  target: (typeof BILINGUAL_LANGUAGES)[number];
  polish: boolean;
}

export function readBilingualPreferences(
  raw: string | null,
  target: BilingualPreferences['target'],
): BilingualPreferences {
  const defaults = { enabled: false, target, polish: false };
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<BilingualPreferences> | null;
    if (value && value.target && BILINGUAL_LANGUAGES.includes(value.target)) {
      return { enabled: value.enabled === true, target: value.target, polish: value.polish === true };
    }
  } catch {
    // An old or invalid preference can be replaced by the next change.
  }
  return defaults;
}

const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, dd, dt, div';
export const TRANSLATION_MARK = '[data-reader-mark="translation"]';
export const BILINGUAL_CSS_LIMIT = 4000;

/** Let the browser parse CSS, then retain only typography and decoration declarations. */
export function bilingualInlineCss(document: Document, css: string): string {
  const source = document.createElement('span').style;
  source.cssText = css.slice(0, BILINGUAL_CSS_LIMIT);
  const scoped = document.createElement('span').style;
  const allowed =
    /^(?:color|background-color|font(?:-(?:family|size|weight|style))?|line-height|text-(?:indent|align)|letter-spacing|word-spacing|padding(?:-.*)?|border(?:-(?!image).*?)?)$/;
  for (let index = 0; index < source.length; index++) {
    const name = source.item(index);
    const property = name === 'background' ? 'background-color' : name;
    if (!allowed.test(property)) continue;
    const value = source.getPropertyValue(property);
    if (value) scoped.setProperty(property, value, source.getPropertyPriority(property));
  }
  return scoped.cssText;
}

export interface TranslationPart {
  block: HTMLElement;
  text: string;
  last: boolean;
}

/** Preserve the rendered paragraph boundary even when a long paragraph needs several requests. */
export function translationBatches(root: HTMLElement): TranslationPart[][] {
  const batches: TranslationPart[][] = [];
  let batch: TranslationPart[] = [];
  let length = 0;
  for (const block of root.querySelectorAll<HTMLElement>(BLOCKS)) {
    if (
      block.querySelector(BLOCKS) ||
      block.closest('nav, pre, table, [hidden], [aria-hidden="true"], [data-reader-mark]')
    )
      continue;
    let text = readingText(block).replace(/\s+/g, ' ').trim();
    while (text) {
      let end = text.length;
      if (end > 1500) {
        const space = text.lastIndexOf(' ', 1500);
        end = space >= 750 ? space : 1500;
        // Keep a surrogate pair together when there is no good word boundary.
        if (/[\uDC00-\uDFFF]/.test(text.charAt(end))) end--;
      }
      const part = text.slice(0, end);
      text = text.slice(end).trimStart();
      if (batch.length === 8 || length + part.length > 4500) {
        batches.push(batch);
        batch = [];
        length = 0;
      }
      batch.push({ block, text: part, last: !text });
      length += part.length;
    }
  }
  if (batch.length) batches.push(batch);
  return batches;
}
