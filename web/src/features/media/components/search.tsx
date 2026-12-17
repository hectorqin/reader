import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useRef, useState } from 'react';
import { MediaCover } from './cover.tsx';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { useScrollMemory } from '../hooks/use-scroll-memory.ts';
import type { MediaApi, MediaChannel, SearchItem } from '../api/media-api.ts';
import { t, useI18n } from '../../../shared/i18n/index.ts';
import { channelLabels } from '../hooks/use-media-channel.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

const kindKeys = {
  movie: 'media.kind.movie',
  series: 'media.kind.series',
  season: 'media.kind.season',
  episode: 'media.kind.episode',
  album: 'media.kind.album',
  artist: 'media.kind.artist',
  track: 'media.kind.track',
  audiobook: 'media.kind.audiobook',
} as const;
type SearchKindKey = (typeof kindKeys)[keyof typeof kindKeys];
interface SearchReturn {
  identity: string;
  channel: MediaChannel;
  input: string;
  query: string;
  scope: MediaChannel | 'all';
  kind?: string;
  offset: number;
  scroll: number;
}
const returns = new WeakMap<MediaApi, SearchReturn>();
export function searchReturnFor(api: MediaApi) {
  const saved = returns.get(api);
  return saved?.identity === api.preferenceScope() ? saved : undefined;
}

function resultDescription(item: SearchItem): string {
  const field = (key: string) => {
    const value = item.overrides[key] ?? item.metadata[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  };
  const parts: string[] = [];
  if (['album', 'track'].includes(item.kind)) {
    const artist = field('artist') || field('albumArtist');
    if (artist) parts.push(artist);
  }
  if (item.kind === 'audiobook') {
    const author = field('author'),
      narrator = field('narrator');
    if (author) parts.push(t('media.search.author', { name: author }));
    if (narrator) parts.push(t('media.search.narrator', { name: narrator }));
  }
  const year = field('year');
  if (year) parts.push(year);
  return parts.join(' · ');
}

/**
 * `initialLocation` (the search route) reads the search from the URL; then `scrollKey` (account + URL)
 * restores the scroll on Back through the shared scroll memory. Without it the search lives in
 * `returns` (one snapshot per account, taken when a result is opened).
 */
export function MediaSearch({
  api,
  channel,
  navigate,
  initialLocation,
  onLocationChange,
  scrollKey,
}: {
  api: MediaApi;
  channel: MediaChannel;
  navigate: (channel: MediaChannel, id: string) => void;
  initialLocation?: Record<string, string> | undefined;
  onLocationChange?: (params: Record<string, string>) => void;
  scrollKey?: string;
}) {
  const { t: translate } = useI18n();
  const saved = searchReturnFor(api),
    initial = initialLocation
      ? {
          input: initialLocation.q ?? '',
          query: initialLocation.q ?? '',
          scope: (['all', 'music', 'video', 'audiobook'].includes(initialLocation.scope ?? '')
            ? initialLocation.scope
            : 'all') as MediaChannel | 'all',
          offset: Number(initialLocation.offset) || 0,
          scroll: 0,
        }
      : saved?.channel === channel
        ? saved
        : undefined;
  const host = useRef<HTMLElement>(null);
  const scrollToRestore = useRef<number | null>(initialLocation ? null : (initial?.scroll ?? null));
  const [input, setInput] = useState(initial?.input ?? '');
  const [scope, setScope] = useState<MediaChannel | 'all'>(initial?.scope ?? channel);
  const [query, setQuery] = useState(initial?.query ?? '');
  const [offset, setOffset] = useState(initial?.offset ?? 0);
  useEffect(() => {
    if (returns.get(api) === initial) returns.delete(api);
  }, [api, initial]);
  const open = (item: SearchItem) => {
    const snapshot: SearchReturn = {
      identity: api.preferenceScope(),
      channel,
      input,
      query,
      scope,
      offset,
      scroll: host.current?.closest('.media-screen')?.scrollTop ?? 0,
    };
    returns.set(api, snapshot);
    navigate(item.channel, item.id);
  };
  function change(next: Partial<{ q: string; scope: MediaChannel | 'all'; offset: number }>) {
    onLocationChange?.({ q: next.q ?? query, scope: next.scope ?? scope, offset: String(next.offset ?? offset) });
  }
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<SearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LiveText>('');
  const [errorCause, setErrorCause] = useState<unknown>();
  const [loaded, setLoaded] = useState(false);
  const skipRestore = useScrollMemory(host, initialLocation ? scrollKey : undefined, loaded && !busy && !error);
  useEffect(() => {
    if (!loaded || busy || error || scrollToRestore.current === null) return;
    const screen = host.current?.closest('.media-screen');
    if (screen) screen.scrollTop = scrollToRestore.current;
    scrollToRestore.current = null;
  }, [loaded, busy, error, items]);
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setTotal(0);
    setError('');
    setErrorCause(undefined);
    setLoaded(false);
    if (!query) {
      setBusy(false);
      return () => controller.abort();
    }
    setBusy(true);
    let recovering = false;
    void api
      .search(query, scope, offset, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (offset > 0 && offset >= result.total) {
          recovering = true;
          skipRestore();
          scrollToRestore.current = 0;
          setOffset(0);
          change({ offset: 0 });
          return;
        }
        setItems(result.items);
        setTotal(result.total);
        setLoaded(true);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setError(errorLiveText(error, () => t('media.search.failed')));
          setErrorCause(error);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && !recovering) setBusy(false);
      });
    return () => controller.abort();
  }, [api, query, scope, offset, attempt]);
  return (
    <section ref={host} aria-label={translate('common.search.mediaResults')}>
      <form
        className="media-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          skipRestore();
          scrollToRestore.current = null;
          setQuery(input.trim());
          setOffset(0);
          change({ q: input.trim(), offset: 0 });
          setAttempt((value) => value + 1);
        }}
      >
        <input
          name="q"
          aria-label={translate('media.search.inputLabel')}
          placeholder={translate('media.search.placeholder')}
          value={input}
          maxLength={200}
          onInput={(event) => setInput(event.currentTarget.value)}
        />
        <button className="media-primary" type="submit" disabled={!input.trim()}>
          {translate('common.search.submit')}
        </button>
      </form>
      <nav className="media-search-scopes" aria-label={translate('media.search.scopeLabel')}>
        {(['all', 'video', 'music', 'audiobook'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={scope === value}
            data-scope={value}
            onClick={() => {
              skipRestore();
              scrollToRestore.current = null;
              setScope(value);
              setOffset(0);
              change({ scope: value, offset: 0 });
            }}
          >
            {value === 'all' ? translate('common.action.viewAll') : translate(channelLabels[value])}
          </button>
        ))}
      </nav>
      {loaded && !busy && !error && (
        <p className="media-search-count media-visually-hidden" role="status">
          {translate('media.search.resultCount', { count: total })}
        </p>
      )}
      {busy ? (
        <MediaLoading label={translate('media.search.searching')} layout="list" />
      ) : error ? (
        <MediaScreenError
          fullPage
          error={errorCause}
          message={resolveLiveText(error)}
          busy={busy}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      ) : !query || !items.length ? (
        <div className="media-search-empty">
          <Icon name="search" size={32} />
          <h2>{query ? translate('media.search.noResultsTitle') : translate('media.search.idleTitle')}</h2>
          <p>{query ? translate('media.search.noResultsBody') : translate('media.search.idleBody')}</p>
          {query && (
            <button
              onClick={() => {
                skipRestore();
                setInput('');
                setQuery('');
                setOffset(0);
                change({ q: '', offset: 0 });
                host.current?.querySelector<HTMLInputElement>('input')?.focus();
              }}
            >
              {translate('media.search.clearKeyword')}
            </button>
          )}
        </div>
      ) : (
        <div className="media-search-results">
          {(['video', 'music', 'audiobook'] as const).map((group) => {
            const entries = items.filter((item) => item.channel === group);
            if (!entries.length) return null;
            const channelName = translate(channelLabels[group]);
            return (
              <section
                key={group}
                className="media-search-group"
                aria-label={translate('media.search.groupLabel', { channel: channelName })}
              >
                <h2>
                  {channelName}{' '}
                  <small>
                    {entries.length}
                    {total > 60 ? translate('media.search.thisPage') : ''}
                  </small>
                </h2>
                {entries.map((item) => {
                  const kindKey = (kindKeys as Record<string, SearchKindKey>)[item.kind];
                  const kindLabel = kindKey ? translate(kindKey) : item.kind;
                  const description = resultDescription(item);
                  return (
                    <button className="media-search-result" key={item.id} onClick={() => open(item)}>
                      <MediaCover api={api} item={item} square={item.channel === 'music'} />
                      <span className="media-search-copy">
                        <strong title={item.title}>{item.title}</strong>
                        {description && (
                          <small className="media-search-description" title={description}>
                            {description}
                          </small>
                        )}
                        <small title={kindLabel + ' · ' + item.libraryName}>
                          {kindLabel} · {item.libraryName}
                        </small>
                      </span>
                      <Icon name="chevron-right" size={18} />
                    </button>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {total > 60 && (
        <div className="media-toolbar">
          <button
            disabled={busy || offset === 0}
            onClick={() => {
              skipRestore();
              setOffset(Math.max(0, offset - 60));
              change({ offset: Math.max(0, offset - 60) });
            }}
          >
            {translate('media.page.previous')}
          </button>
          <span>
            {Math.floor(offset / 60) + 1} / {Math.ceil(total / 60)}
          </span>
          <button
            disabled={busy || offset + 60 >= total}
            onClick={() => {
              skipRestore();
              setOffset(offset + 60);
              change({ offset: offset + 60 });
            }}
          >
            {translate('media.page.next')}
          </button>
        </div>
      )}
    </section>
  );
}
