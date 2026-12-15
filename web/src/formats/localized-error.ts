/**
 * An error whose message is interface wording, kept as a way to word it rather
 * than as the words: `message` is the text in the language current when it was
 * thrown (what logs and `formatApiError` see), and `localized()` words it again
 * in whatever language is current now — so a failure page left on screen follows
 * a language switch (docs/i18n.md §2.2).
 */
export class LocalizedError extends Error {
  constructor(private readonly words: () => string) {
    super(words());
    this.name = 'LocalizedError';
  }

  /** The message in the current interface language. */
  localized(): string {
    return this.words();
  }
}
