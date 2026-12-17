import { MediaSelect } from './select.tsx';
import { mediaActionError } from './action-error.ts';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/errors.ts';
import type { Detail, Item, MediaApi } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

export function VideoHierarchyEditor({
  api,
  item,
  onUpdated,
}: {
  api: MediaApi;
  item: Detail;
  onUpdated: (item: Detail) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0),
    [attempt, setAttempt] = useState(0);
  const [shows, setShows] = useState<Item[]>([]),
    [total, setTotal] = useState(0),
    [show, setShow] = useState<Detail | null>(null),
    [target, setTarget] = useState<Item | null>(null);
  const [number, setNumber] = useState(String(item.ordinal ?? '')),
    [preview, setPreview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<{
      cause: unknown;
      fallback: 'mediaAdmin.videoHierarchy.loadFailed' | 'mediaAdmin.videoHierarchy.saveFailed';
    } | null>(null),
    [conflict, setConflict] = useState(false);
  const [creating, setCreating] = useState(false),
    [seriesTitle, setSeriesTitle] = useState(''),
    [seasonNumber, setSeasonNumber] = useState('1');
  const pending = useRef<AbortController | null>(null),
    isSeason = item.kind === 'season';
  const numberLabel = isSeason
    ? t('mediaAdmin.videoHierarchy.seasonNumber')
    : t('mediaAdmin.videoHierarchy.episodeNumber');
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    setShows([]);
    setShow(null);
    setTarget(null);
    setPreview(false);
    setCreating(false);
    setNumber(String(item.ordinal ?? ''));
    void api
      .items(item.libraryId, 'series', search, offset, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setShows(result.items);
          setTotal(result.total);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError({ cause: reason, fallback: 'mediaAdmin.videoHierarchy.loadFailed' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [api, item.id, item.parentId, item.ordinal, item.libraryId, open, search, offset, attempt]);
  if (!['season', 'episode'].includes(item.kind)) return null;
  const valid =
    /^\d+$/.test(number) && Number(number) >= (isSeason ? 0 : 1) && Number(number) <= (isSeason ? 9999 : 99999);
  const validCreate =
    (!!show || !!seriesTitle.trim()) && (isSeason || (/^\d+$/.test(seasonNumber) && Number(seasonNumber) <= 9999));
  const run = async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (busy || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      await operation(controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError({ cause: reason, fallback: 'mediaAdmin.videoHierarchy.saveFailed' });
        if (reason instanceof ApiError && reason.code === 'MEDIA_PARENT_CHANGED') {
          setConflict(true);
          setPreview(false);
          setTarget(null);
        }
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const errorText = error ? mediaActionError(error.cause, t(error.fallback)) : '';
  const select = (candidate: Item) =>
    void run(async (signal) => {
      const detail = await api.detail(candidate.id, signal);
      if (signal.aborted) return;
      setShow(detail);
      setTarget(isSeason ? detail : null);
    });
  const save = () =>
    void run(async (signal) => {
      if ((creating ? !validCreate : !target) || !valid || conflict || item.ordinal === undefined) return;
      const base = { ordinal: Number(number), expectedParentId: item.parentId, expectedOrdinal: item.ordinal };
      const body = creating
        ? {
            ...base,
            ...(show ? { targetSeriesId: show.id } : { seriesTitle: seriesTitle.trim() }),
            ...(!isSeason ? { seasonOrdinal: Number(seasonNumber) } : {}),
          }
        : { ...base, targetParentId: target!.id };
      const updated = await api.request<Detail>(
        'items/' + item.id + '/hierarchy',
        creating ? 'POST' : 'PUT',
        body,
        signal,
      );
      if (!signal.aborted) {
        setOpen(false);
        setPreview(false);
        onUpdated(updated);
      }
    });
  const previewTarget =
    (show?.title ?? seriesTitle.trim()) +
    (!isSeason
      ? ' / ' +
        (creating ? t('mediaAdmin.recognition.season', { season: Number(seasonNumber) }) : (target?.title ?? ''))
      : '');
  return (
    <section className="media-parent-editor">
      <button disabled={busy} onClick={() => setOpen((value) => !value)}>
        {open
          ? t('mediaAdmin.videoHierarchy.collapse')
          : isSeason
            ? t('mediaAdmin.videoHierarchy.toggleSeason')
            : t('mediaAdmin.videoHierarchy.toggleEpisode')}
      </button>
      {open && (
        <>
          <h2>
            {isSeason ? t('mediaAdmin.videoHierarchy.headingSeason') : t('mediaAdmin.videoHierarchy.headingEpisode')}
          </h2>
          <p>{isSeason ? t('mediaAdmin.videoHierarchy.introSeason') : t('mediaAdmin.videoHierarchy.introEpisode')}</p>
          {errorText && (
            <p className="media-error" role="alert">
              {errorText}
            </p>
          )}
          {conflict ? (
            <p role="status">
              {t('mediaAdmin.videoHierarchy.conflict')}
              <button
                disabled={busy}
                onClick={() =>
                  void run(async (signal) => {
                    const updated = await api.detail(item.id, signal);
                    if (!signal.aborted) {
                      setConflict(false);
                      onUpdated(updated);
                      setAttempt((value) => value + 1);
                    }
                  })
                }
              >
                {t('mediaAdmin.parentEditor.refresh')}
              </button>
            </p>
          ) : (
            <>
              {preview && (target || creating) ? (
                <div className="media-parent-preview">
                  <p>
                    {t(
                      creating
                        ? isSeason
                          ? 'mediaAdmin.videoHierarchy.previewCreateSeason'
                          : 'mediaAdmin.videoHierarchy.previewCreateEpisode'
                        : isSeason
                          ? 'mediaAdmin.videoHierarchy.previewMoveSeason'
                          : 'mediaAdmin.videoHierarchy.previewMoveEpisode',
                      { title: item.title, target: previewTarget, number: Number(number) },
                    )}
                  </p>
                  <p>
                    {creating
                      ? t('mediaAdmin.videoHierarchy.previewCreateNote')
                      : t('mediaAdmin.videoHierarchy.previewMoveNote')}
                  </p>
                  <button disabled={busy} onClick={save}>
                    {t('mediaAdmin.videoHierarchy.confirm')}
                  </button>
                  <button disabled={busy} onClick={() => setPreview(false)}>
                    {t('mediaAdmin.videoHierarchy.backToSelect')}
                  </button>
                </div>
              ) : creating ? (
                <>
                  {show ? (
                    <p>{t('mediaAdmin.videoHierarchy.parentSeries', { title: show.title })}</p>
                  ) : (
                    <label>
                      {t('mediaAdmin.videoHierarchy.newSeriesTitle')}
                      <input
                        aria-label={t('mediaAdmin.videoHierarchy.newSeriesTitle')}
                        maxLength={200}
                        disabled={busy}
                        value={seriesTitle}
                        onInput={(event) => setSeriesTitle(event.currentTarget.value)}
                      />
                    </label>
                  )}
                  {!isSeason && (
                    <label>
                      {t('mediaAdmin.videoHierarchy.newSeasonNumber')}
                      <input
                        aria-label={t('mediaAdmin.videoHierarchy.newSeasonNumber')}
                        type="number"
                        min={0}
                        max={9999}
                        disabled={busy}
                        value={seasonNumber}
                        onInput={(event) => setSeasonNumber(event.currentTarget.value)}
                      />
                    </label>
                  )}
                  <label>
                    {numberLabel}
                    <input
                      aria-label={numberLabel}
                      type="number"
                      min={isSeason ? 0 : 1}
                      max={isSeason ? 9999 : 99999}
                      disabled={busy}
                      value={number}
                      onInput={(event) => setNumber(event.currentTarget.value)}
                    />
                  </label>
                  <button
                    disabled={busy || !valid || !validCreate || item.ordinal === undefined}
                    onClick={() => setPreview(true)}
                  >
                    {t('mediaAdmin.videoHierarchy.previewCreate')}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      setCreating(false);
                      setPreview(false);
                    }}
                  >
                    {t('mediaAdmin.assign.cancelCreate')}
                  </button>
                </>
              ) : (
                <>
                  <form
                    className="media-search"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setSearch(query.trim());
                      setOffset(0);
                      setAttempt((value) => value + 1);
                    }}
                  >
                    <input
                      aria-label={t('mediaAdmin.videoHierarchy.findSeriesAria')}
                      placeholder={t('mediaAdmin.videoHierarchy.findSeriesPlaceholder')}
                      disabled={busy}
                      value={query}
                      onInput={(event) => setQuery(event.currentTarget.value)}
                      maxLength={200}
                    />
                    <button disabled={busy}>{t('mediaAdmin.videoHierarchy.findSeries')}</button>
                  </form>
                  {!show ? (
                    shows.map((candidate) => (
                      <div className="media-row" key={candidate.id}>
                        <span>{candidate.title}</span>
                        <button disabled={busy} onClick={() => select(candidate)}>
                          {t('mediaAdmin.videoHierarchy.chooseSeries')}
                        </button>
                      </div>
                    ))
                  ) : (
                    <>
                      <p>
                        {t('mediaAdmin.videoHierarchy.targetSeries', { title: show.title })}{' '}
                        <button
                          disabled={busy}
                          onClick={() => {
                            setShow(null);
                            setTarget(null);
                          }}
                        >
                          {t('mediaAdmin.videoHierarchy.rechooseSeries')}
                        </button>
                      </p>
                      {!isSeason && (
                        <label>
                          {t('mediaAdmin.videoHierarchy.targetSeason')}
                          <MediaSelect
                            aria-label={t('mediaAdmin.videoHierarchy.targetSeason')}
                            disabled={busy}
                            value={target?.id ?? ''}
                            onChange={(event) =>
                              setTarget(show.children.find((child) => child.id === event.currentTarget.value) ?? null)
                            }
                          >
                            <option value="">{t('mediaAdmin.videoHierarchy.chooseOption')}</option>
                            {show.children
                              .filter((child) => child.kind === 'season')
                              .map((child) => (
                                <option key={child.id} value={child.id}>
                                  {t('mediaAdmin.videoHierarchy.seasonOption', {
                                    title: child.title,
                                    season: child.ordinal ?? '',
                                  })}
                                </option>
                              ))}
                          </MediaSelect>
                        </label>
                      )}
                    </>
                  )}
                  {!show && total > 60 && (
                    <nav className="media-toolbar">
                      <button
                        disabled={busy || offset === 0}
                        onClick={() => setOffset((value) => Math.max(0, value - 60))}
                      >
                        {t('mediaAdmin.order.previous')}
                      </button>
                      <span>
                        {Math.floor(offset / 60) + 1} / {Math.ceil(total / 60)}
                      </span>
                      <button disabled={busy || offset + 60 >= total} onClick={() => setOffset((value) => value + 60)}>
                        {t('mediaAdmin.order.next')}
                      </button>
                    </nav>
                  )}
                  {!busy && !error && !shows.length && <p>{t('mediaAdmin.videoHierarchy.noSeries')}</p>}
                  {(!show || !isSeason) && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        setTarget(null);
                        setCreating(true);
                      }}
                    >
                      {show ? t('mediaAdmin.videoHierarchy.createSeason') : t('mediaAdmin.videoHierarchy.createSeries')}
                    </button>
                  )}
                  {target && (
                    <>
                      <label>
                        {numberLabel}
                        <input
                          aria-label={numberLabel}
                          type="number"
                          min={isSeason ? 0 : 1}
                          max={isSeason ? 9999 : 99999}
                          value={number}
                          disabled={busy}
                          onInput={(event) => setNumber(event.currentTarget.value)}
                        />
                      </label>
                      <button disabled={busy || !valid || item.ordinal === undefined} onClick={() => setPreview(true)}>
                        {t('mediaAdmin.videoHierarchy.previewMove')}
                      </button>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {busy && <p role="status">{t('mediaAdmin.recognition.working')}</p>}
        </>
      )}
    </section>
  );
}
