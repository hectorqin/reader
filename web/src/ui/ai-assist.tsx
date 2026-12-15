/**
 * Ask about a passage: translate it, explain it, or put a question to it.
 *
 * The passage is what the reader selected, and every answer is about that
 * passage alone — there is no conversation to scroll back through. A second
 * question replaces the first answer, because the thing being read is the book.
 *
 * The sheet stays closable while a request is in flight: an answer the reader no
 * longer wants is not worth holding them for, and the server keeps what it
 * produced, so asking again costs nothing.
 *
 * An answer worth keeping becomes an annotation on the passage (存为批注), which is
 * how it reaches 读书笔记 and the export; nothing is kept otherwise.
 */
import { type JSX, useRef, useState } from 'react';
import { Sheet } from './sheet.tsx';
import { Button } from './toolkit.tsx';
import { formatApiError, t, useI18n, type MessageKey } from '../shared/i18n/index.ts';

export type AssistAction = 'translate' | 'explain' | 'ask';

const WORKING = {
  translate: 'reader.assist.translating',
  explain: 'reader.assist.explaining',
  ask: 'reader.assist.thinking',
} as const satisfies Record<AssistAction, MessageKey>;
const MAX_QUESTION = 500;
/** The annotation editor's own limit: a kept answer must stay editable there. */
export const MAX_KEPT_ANSWER = 4000;

/** The annotation an answer is kept as: what was asked, then the answer, cut to what an annotation holds. */
export function keptAnswer(action: AssistAction, question: string, answer: string): string {
  const heading =
    action === 'translate'
      ? t('reader.assist.keptTranslate')
      : action === 'explain'
        ? t('reader.assist.keptExplain')
        : t('reader.assist.keptAsk', { question });
  const text = `${heading}\n${answer.trim()}`;
  return text.length > MAX_KEPT_ANSWER ? `${text.slice(0, MAX_KEPT_ANSWER - 1)}…` : text;
}

export function AiAssistSheet({
  quote,
  ask,
  keep,
  onClose,
}: {
  quote: string;
  ask(action: AssistAction, question: string): Promise<string>;
  /** Saves the answer as an annotation on the passage. Absent where notes cannot be written. */
  keep?(comment: string): Promise<void>;
  onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const [asked, setAsked] = useState<{ action: AssistAction; question: string } | null>(null);
  const [kept, setKept] = useState<'' | 'saving' | 'saved'>('');
  const [busy, setBusy] = useState<AssistAction | null>(null);
  const [answer, setAnswer] = useState(''),
    [error, setError] = useState(''),
    [question, setQuestion] = useState('');
  /** Only the latest request may write: a slow 翻译 must not overwrite the 解释 asked after it. */
  const latest = useRef(0);

  async function run(action: AssistAction, text = ''): Promise<void> {
    const id = ++latest.current;
    setBusy(action);
    setError('');
    setAnswer('');
    setKept('');
    try {
      const result = await ask(action, text);
      if (id === latest.current) {
        setAnswer(result);
        setAsked({ action, question: text });
      }
    } catch (failure) {
      if (id === latest.current)
        setError(failure instanceof Error ? formatApiError(failure) : t('reader.assist.failed'));
    } finally {
      if (id === latest.current) setBusy(null);
    }
  }

  return (
    <Sheet title={t('reader.assist.title')} className="ai-assist-sheet" onClose={onClose}>
      <div className="ai-assist">
        <blockquote>{quote}</blockquote>
        <div className="ai-assist-actions">
          <Button aria-pressed={busy === 'translate'} onClick={() => void run('translate')}>
            {t('reader.assist.translate')}
          </Button>
          <Button aria-pressed={busy === 'explain'} onClick={() => void run('explain')}>
            {t('reader.assist.explain')}
          </Button>
        </div>
        <form
          className="ai-assist-ask"
          onSubmit={(event) => {
            event.preventDefault();
            const text = question.trim();
            if (text) void run('ask', text);
          }}
        >
          <label className="sheet-field">
            <span>{t('reader.assist.askLabel')}</span>
            <input
              value={question}
              maxLength={MAX_QUESTION}
              enterKeyHint="send"
              placeholder={t('reader.assist.askPlaceholder')}
              onInput={(event) => setQuestion(event.currentTarget.value)}
            />
          </label>
          <Button type="submit" className="primary" disabled={!question.trim()}>
            {t('reader.assist.ask')}
          </Button>
        </form>
        {busy && (
          <p className="ai-assist-status" role="status">
            {t(WORKING[busy])}
          </p>
        )}
        {error && (
          <p className="ai-assist-error" role="alert">
            {error}
          </p>
        )}
        {answer && (
          <article className="ai-assist-answer" aria-live="polite">
            {answer}
          </article>
        )}
        {answer && keep && asked && (
          <div className="ai-assist-keep">
            <Button
              disabled={kept !== ''}
              onClick={() => {
                setKept('saving');
                setError('');
                void keep(keptAnswer(asked.action, asked.question, answer)).then(
                  () => setKept('saved'),
                  (failure: unknown) => {
                    setKept('');
                    setError(failure instanceof Error ? formatApiError(failure) : t('reader.saveFailed'));
                  },
                );
              }}
            >
              {kept === 'saved'
                ? t('reader.assist.kept')
                : kept === 'saving'
                  ? t('reader.saving')
                  : t('reader.assist.keep')}
            </Button>
          </div>
        )}
        <p className="ai-assist-hint">{t('reader.assist.hint')}</p>
      </div>
    </Sheet>
  );
}
