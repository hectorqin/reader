import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useRef, useState } from 'react';
import type { MediaApi, Part, Detail } from '../api/media-api.ts';
import { MediaCover } from './cover.tsx';
import { historyPosition } from './history-labels.ts';
import { resolveWork } from '../services/work.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { LocalizedError } from '../../../formats/localized-error.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

interface Recent {
  libraryId: string;
  itemId: string;
  partId: string;
  title: string;
  partTitle: string;
  start: number;
  end: number | null;
  position: number;
  completed: number;
  available: number;
  metadataJson?: string;
}

/** A single compact continuation, scoped to the selected library. */
export function ContinuePlaying({
  api,
  libraryId,
  libraryIds = [],
  onPlay,
}: {
  api: MediaApi;
  libraryId: string;
  libraryIds?: string[];
  onPlay: (parts: Part[], index: number, title: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [recent, setRecent] = useState<Recent | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<LiveText>('');
  const [work, setWork] = useState<Detail | null>(null),
    [cover, setCover] = useState<Detail | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const scope = JSON.stringify(libraryId ? [libraryId] : libraryIds);
  useEffect(() => {
    const abort = new AbortController();
    lifetime.current = abort;
    setRecent(null);
    setWork(null);
    setCover(null);
    setError('');
    const allowed = new Set<string>(JSON.parse(scope));
    if (allowed.size)
      void api
        .request<{ items: Recent[] }>('history', 'GET', undefined, abort.signal)
        .then(async (result) => {
          const row =
            result.items.find(
              (row) => allowed.has(row.libraryId) && !row.completed && row.available && row.position > row.start,
            ) ?? null;
          if (abort.signal.aborted) return;
          setRecent(row);
          if (!row) return;
          const { work, artwork } = await resolveWork(api, row.itemId, abort.signal);
          if (!abort.signal.aborted) {
            setWork(work);
            setCover(artwork);
          }
        })
        .catch(() => {
          /* Optional history must not prevent browsing. */
        });
    return () => abort.abort();
  }, [api, scope]);
  async function resume() {
    if (!recent || busy) return;
    setBusy(true);
    setError('');
    const abort = lifetime.current;
    try {
      const detail = await api.detail(recent.itemId, abort?.signal);
      if (abort?.signal.aborted) return;
      const parts =
        detail.editions
          .find((edition) => edition.parts.some((part) => part.id === recent.partId))
          ?.parts.filter((part) => part.available) ?? [];
      const index = parts.findIndex((part) => part.id === recent.partId);
      if (index < 0) throw new LocalizedError(() => t('media.continue.changed'));
      await onPlay(parts, index, detail.title);
    } catch (error) {
      setError(errorLiveText(error, () => t('media.continue.failed')));
    } finally {
      setBusy(false);
    }
  }
  if (!recent) return null;
  const elapsed = Math.max(0, recent.position - recent.start),
    duration = recent.end === null ? null : Math.max(0, recent.end - recent.start);
  return (
    <section
      className="media-continue"
      aria-label={t('media.continue.label')}
      role="button"
      tabIndex={busy ? -1 : 0}
      onClick={(event) => {
        if (!(event.target as Element).closest('button')) void resume();
      }}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !busy) {
          event.preventDefault();
          void resume();
        }
      }}
    >
      <MediaCover
        api={api}
        item={
          cover ??
          work ?? {
            id: recent.itemId,
            libraryId: recent.libraryId,
            kind: 'recent',
            title: recent.title,
            parentId: null,
            metadata: {},
            overrides: {},
          }
        }
        square={false}
      />
      <div>
        <small>{t('media.continue.recent')}</small>
        <strong title={work?.title ?? recent.title}>{work?.title ?? recent.title}</strong>
        <small>
          {work && work.id !== recent.itemId ? recent.title + ' · ' : ''}
          {t('media.continue.played', {
            position:
              historyPosition(recent.position, recent.start) +
              (duration !== null && duration > 0 ? ' / ' + historyPosition(duration, 0) : ''),
          })}
        </small>
        {duration !== null && duration > 0 && (
          <progress aria-label={t('media.continue.progress')} max={duration} value={Math.min(elapsed, duration)} />
        )}
      </div>
      <button
        className="media-continue-play"
        aria-label={busy ? t('media.continue.opening') : t('media.continue.resume')}
        title={t('media.continue.title')}
        disabled={busy}
        onClick={() => void resume()}
      >
        <Icon name="play" size={16} filled />
      </button>
      {error && <p role="alert">{resolveLiveText(error)}</p>}
    </section>
  );
}
