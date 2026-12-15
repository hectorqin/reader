import { type JSX, useEffect, useRef, useState } from 'react';
import { Sheet } from './sheet.tsx';
import { Button } from './toolkit.tsx';
import { CharacterRelationshipGraph } from './character-graph.tsx';
import { formatApiError, useI18n, type MessageKey } from '../shared/i18n/index.ts';

export type CompanionEntityCategory = 'character' | 'item' | 'place' | 'organization' | 'term';

const CATEGORY_LABELS = {
  character: 'reader.companion.category.character',
  item: 'reader.companion.category.item',
  place: 'reader.companion.category.place',
  organization: 'reader.companion.category.organization',
  term: 'reader.companion.category.term',
} as const satisfies Record<CompanionEntityCategory, MessageKey>;

const CATEGORY_ORDER: readonly CompanionEntityCategory[] = ['character', 'item', 'place', 'organization', 'term'];

export interface CompanionEntity {
  name: string;
  category: CompanionEntityCategory;
  aliases: string[];
  role: string;
  note: string;
  firstSeenSeq: number;
  lastSeenSeq: number;
  mentions: number;
  timeline: Array<{ seq: number; note: string }>;
}

export interface CompanionRelation {
  from: string;
  to: string;
  label: string;
  firstSeenSeq: number;
  lastSeenSeq: number;
  history: Array<{ seq: number; label: string }>;
}

export interface CompanionData {
  bookId: string;
  title: string;
  uptoSeq: number;
  chapterTitle: string;
  totalChapters: number;
  coveredChapters: number;
  uncachedChapters?: number;
  hasMoreBackfill?: boolean;
  newlyExtracted: number;
  recap: string;
  recapCached: boolean;
  entities: CompanionEntity[];
  relations: CompanionRelation[];
  openThreads: string[];
}

export function GlossaryEntrySheet({
  entity,
  uptoSeq,
  onOpenCompanion,
  onClose,
}: {
  entity: CompanionEntity;
  uptoSeq: number;
  onOpenCompanion?(): void;
  onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <Sheet
      title={t('reader.companion.entryTitle', { category: t(CATEGORY_LABELS[entity.category]), name: entity.name })}
      size="compact"
      className="ai-assist-sheet"
      onClose={onClose}
      footer={onOpenCompanion ? <Button onClick={onOpenCompanion}>{t('reader.companion.openFull')}</Button> : undefined}
    >
      <div className="ai-assist">
        <p className="ai-assist-hint">
          {t('reader.companion.entryMeta', {
            upto: uptoSeq + 1,
            first: entity.firstSeenSeq + 1,
            mentions: entity.mentions,
          })}
        </p>
        {entity.aliases.length > 0 && (
          <p>
            <strong>{t('reader.companion.aliasesLabel')}</strong>
            {entity.aliases.join(t('reader.companion.listSeparator'))}
          </p>
        )}
        {entity.role && (
          <p>
            <strong>{t('reader.companion.roleLabel')}</strong>
            {entity.role}
          </p>
        )}
        <p>{entity.note || t('reader.companion.appeared')}</p>
        {entity.timeline.length > 1 && (
          <div>
            <strong>{t('reader.companion.timelineTitle')}</strong>
            <ul>
              {entity.timeline.map((item, idx) => (
                <li key={idx}>{t('reader.companion.timelineItem', { chapter: item.seq + 1, note: item.note })}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Sheet>
  );
}

/**
 * Spoiler-free AI reading companion: 30-second recap, evolving character graph,
 * and an X-Ray style book glossary (characters, items, places, organizations, terms)
 * strictly bounded by `section_seq <= current`.
 */
const BACKFILL_BATCH = 8;
const MAX_AUTO_BACKFILL_BATCHES = 64;

export function AiCompanionSheet({
  load,
  onLoaded,
  onClose,
}: {
  load(options: { window: number; backfill?: boolean; generateRecap?: boolean }): Promise<CompanionData>;
  onLoaded?(data: CompanionData): void;
  onClose(): void;
}): JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState<'recap' | 'graph' | 'glossary'>('recap');
  const [category, setCategory] = useState<'all' | CompanionEntityCategory>('all');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<CompanionData | null>(null);
  const [busy, setBusy] = useState(true);
  const [backfillMode, setBackfillMode] = useState<'idle' | 'single' | 'all'>('idle');
  const [error, setError] = useState('');
  const cancelBackfillRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    cancelBackfillRef.current = false;
    let live = true;
    setBusy(true);
    setError('');
    void load({ window: BACKFILL_BATCH })
      .then((result) => {
        if (live) {
          setData(result);
          onLoaded?.(result);
        }
      })
      .catch((failure: unknown) => {
        if (live) setError(failure instanceof Error ? formatApiError(failure) : t('reader.companion.loadFailed'));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
      mountedRef.current = false;
      cancelBackfillRef.current = true;
    };
  }, [load]);

  const backfilling = backfillMode !== 'idle';

  const runBackfill = async (mode: 'single' | 'all') => {
    if (busy || backfilling) return;
    cancelBackfillRef.current = false;
    setBackfillMode(mode);
    setError('');
    const maxRounds = mode === 'all' ? MAX_AUTO_BACKFILL_BATCHES : 1;
    try {
      for (let round = 0; round < maxRounds; round += 1) {
        if (cancelBackfillRef.current || !mountedRef.current) break;
        const result = await load({ window: BACKFILL_BATCH, backfill: true, generateRecap: false });
        if (!mountedRef.current) break;
        setData((prev) => ({
          ...result,
          recap: result.recap || prev?.recap || '',
        }));
        onLoaded?.(result);
        const rem = Math.max(0, result.uncachedChapters ?? result.uptoSeq + 1 - result.coveredChapters);
        const hasMore = (result.hasMoreBackfill ?? rem > 0) && rem > 0;
        if (!hasMore || result.newlyExtracted === 0) break;
      }
    } catch (failure: unknown) {
      if (mountedRef.current) {
        setError(failure instanceof Error ? formatApiError(failure) : t('reader.companion.backfillFailed'));
      }
    } finally {
      if (mountedRef.current) setBackfillMode('idle');
    }
  };

  const stopBackfill = () => {
    cancelBackfillRef.current = true;
  };

  const remainingUncached = data ? Math.max(0, data.uncachedChapters ?? data.uptoSeq + 1 - data.coveredChapters) : 0;
  const canBackfill = Boolean(data && (data.hasMoreBackfill ?? remainingUncached > 0) && remainingUncached > 0);

  const counts: Record<CompanionEntityCategory, number> = {
    character: 0,
    item: 0,
    place: 0,
    organization: 0,
    term: 0,
  };
  for (const entity of data?.entities ?? []) {
    counts[entity.category] = (counts[entity.category] ?? 0) + 1;
  }

  const needle = query.trim().toLowerCase();
  const glossaryItems = (data?.entities ?? []).filter((entity) => {
    if (category !== 'all' && entity.category !== category) return false;
    if (!needle) return true;
    return (
      entity.name.toLowerCase().includes(needle) ||
      entity.aliases.some((a) => a.toLowerCase().includes(needle)) ||
      entity.role.toLowerCase().includes(needle) ||
      entity.note.toLowerCase().includes(needle)
    );
  });

  return (
    <Sheet title={t('reader.companion.title')} className="ai-assist-sheet" onClose={onClose}>
      <div className="ai-assist">
        {data && (
          <p className="ai-assist-hint">
            {t('reader.companion.boundary', {
              upto: data.uptoSeq + 1,
              chapter: data.chapterTitle ? t('reader.companion.boundaryChapter', { title: data.chapterTitle }) : '',
              covered: data.coveredChapters,
            })}
          </p>
        )}
        <div className="ai-companion-tabs" role="tablist" aria-label={t('reader.companion.views')}>
          <button
            type="button"
            role="tab"
            className={tab === 'recap' ? 'ai-companion-tab is-active' : 'ai-companion-tab'}
            aria-selected={tab === 'recap'}
            onClick={() => setTab('recap')}
          >
            {t('reader.companion.tab.recap')}
          </button>
          <button
            type="button"
            role="tab"
            className={tab === 'graph' ? 'ai-companion-tab is-active' : 'ai-companion-tab'}
            aria-selected={tab === 'graph'}
            onClick={() => setTab('graph')}
          >
            {t('reader.companion.tab.graph')}
          </button>
          <button
            type="button"
            role="tab"
            className={tab === 'glossary' ? 'ai-companion-tab is-active' : 'ai-companion-tab'}
            aria-selected={tab === 'glossary'}
            onClick={() => setTab('glossary')}
          >
            {t('reader.companion.tab.glossary')}
            {data ? ` (${data.entities.length})` : ''}
          </button>
        </div>
        {(canBackfill || backfillMode === 'all') && (
          <div className="ai-companion-toolbar">
            {backfillMode === 'all' ? (
              <Button onClick={stopBackfill}>
                {t('reader.companion.stopBackfill', { count: data?.coveredChapters ?? 0 })}
              </Button>
            ) : (
              <>
                <Button disabled={busy || backfilling} onClick={() => void runBackfill('single')}>
                  {backfilling
                    ? t('reader.companion.backfilling')
                    : remainingUncached <= BACKFILL_BATCH
                      ? t('reader.companion.backfillRest', { count: remainingUncached })
                      : t('reader.companion.backfillBatch', { count: BACKFILL_BATCH })}
                </Button>
                {remainingUncached > BACKFILL_BATCH && (
                  <Button disabled={busy || backfilling} onClick={() => void runBackfill('all')}>
                    {t('reader.companion.backfillAll', { count: remainingUncached })}
                  </Button>
                )}
              </>
            )}
          </div>
        )}
        {(busy || backfilling) && (
          <p className="ai-assist-status" role="status">
            {backfillMode === 'all' && data
              ? t('reader.companion.backfillingAll', {
                  covered: data.coveredChapters,
                  upto: data.uptoSeq + 1,
                  count: remainingUncached,
                })
              : backfilling
                ? t('reader.companion.backfillingBatch')
                : t('reader.companion.extracting')}
          </p>
        )}
        {error && (
          <p className="ai-assist-error" role="alert">
            {error}
          </p>
        )}
        {data && tab === 'recap' && (
          <article className="ai-assist-answer" aria-live="polite">
            <p>{data.recap || t('reader.companion.recapEmpty')}</p>
            {data.openThreads.length > 0 && (
              <div className="ai-companion-card">
                <div className="ai-companion-card-head">
                  <strong>{t('reader.companion.openThreads')}</strong>
                </div>
                <ul className="ai-companion-threads">
                  {data.openThreads.map((thread, index) => (
                    <li key={index}>{thread}</li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        )}
        {data && tab === 'graph' && (
          <div className="ai-assist">
            <CharacterRelationshipGraph entities={data.entities} relations={data.relations} />
            {data.relations.length > 0 ? (
              <div className="ai-companion-cards">
                {data.relations.map((rel, index) => (
                  <div className="ai-companion-card" key={index}>
                    <div className="ai-companion-card-head">
                      <strong>
                        {rel.from} → {rel.to}
                      </strong>
                      <span className="ai-companion-badge">{rel.label}</span>
                    </div>
                    <p className="ai-companion-meta">
                      {rel.history.length > 1
                        ? t('reader.companion.relationHistory', {
                            history: rel.history
                              .map((h) => t('reader.companion.chapterStep', { chapter: h.seq + 1, text: h.label }))
                              .join(' → '),
                          })
                        : t('reader.companion.relationFirst', { chapter: rel.firstSeenSeq + 1 })}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="ai-assist-hint">{t('reader.companion.noRelations')}</p>
            )}
          </div>
        )}
        {data && tab === 'glossary' && (
          <div className="ai-assist">
            <label className="sheet-field">
              <span>{t('reader.companion.searchLabel')}</span>
              <input
                value={query}
                placeholder={t('reader.companion.searchPlaceholder')}
                onInput={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
            <div className="ai-glossary-pills">
              <button
                type="button"
                className={category === 'all' ? 'ai-glossary-pill is-active' : 'ai-glossary-pill'}
                onClick={() => setCategory('all')}
              >
                {t('reader.companion.all')} ({data.entities.length})
              </button>
              {CATEGORY_ORDER.map((cat) => (
                <button
                  type="button"
                  key={cat}
                  className={category === cat ? 'ai-glossary-pill is-active' : 'ai-glossary-pill'}
                  onClick={() => setCategory(cat)}
                >
                  {t(CATEGORY_LABELS[cat])} ({counts[cat]})
                </button>
              ))}
            </div>
            {glossaryItems.length > 0 ? (
              <div className="ai-companion-cards">
                {glossaryItems.map((entity) => (
                  <div className="ai-companion-card" key={`${entity.category}:${entity.name}`}>
                    <div className="ai-companion-card-head">
                      <span className="ai-companion-badge" data-category={entity.category}>
                        {t(CATEGORY_LABELS[entity.category])}
                      </span>
                      <strong>{entity.name}</strong>
                      {entity.role && <span className="ai-companion-meta">{entity.role}</span>}
                    </div>
                    {entity.aliases.length > 0 && (
                      <p className="ai-companion-sub">
                        {t('reader.companion.aliases', { aliases: entity.aliases.join(' / ') })}
                      </p>
                    )}
                    <p className="ai-companion-body">{entity.note || t('reader.companion.appeared')}</p>
                    <p className="ai-companion-meta">
                      {t('reader.companion.seen', { first: entity.firstSeenSeq + 1, mentions: entity.mentions })}
                    </p>
                    {entity.timeline.length > 1 && (
                      <p className="ai-companion-timeline">
                        {t('reader.companion.track', {
                          track: entity.timeline
                            .map((step) =>
                              t('reader.companion.chapterStep', { chapter: step.seq + 1, text: step.note }),
                            )
                            .join(' → '),
                        })}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="ai-assist-hint">{t('reader.companion.noEntries')}</p>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
