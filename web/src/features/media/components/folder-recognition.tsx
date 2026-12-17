import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useRef, useState } from 'react';
import '../styles/folder-recognition.css';
import { ConfirmSheet, Sheet } from '../../../ui/sheet.tsx';
import { MediaSelect } from './select.tsx';
import type { MediaApi } from '../api/media-api.ts';
import { formatApiError, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';
type Mode = 'auto' | 'movie' | 'series' | 'season' | 'ignore';
interface Rule {
  path: string;
  mode: Mode;
  title?: string;
  season?: number | string;
  year?: number;
  stripLeadingNumber?: boolean;
  filePattern?: string;
}
interface Proposal {
  assetId: string;
  ref: string;
  before: { id: string; title: string; kind: string } | null;
  status: 'ready' | 'review' | 'protected' | 'ignored';
  reason: string;
  after: {
    kind: string;
    confidence: string;
    metadata: { title: string; show?: string; season?: number | string; episode?: number };
  };
}
interface Preview {
  id: string;
  items: Proposal[];
}
const labels = {
  auto: 'mediaAdmin.recognition.mode.auto',
  movie: 'mediaAdmin.recognition.mode.movie',
  series: 'mediaAdmin.recognition.mode.series',
  season: 'mediaAdmin.recognition.mode.season',
  ignore: 'mediaAdmin.recognition.mode.ignore',
} as const satisfies Record<Mode, MessageKey>;
const statusLabels = {
  ready: 'mediaAdmin.recognition.status.ready',
  review: 'mediaAdmin.recognition.status.review',
  protected: 'mediaAdmin.recognition.status.protected',
  ignored: 'mediaAdmin.recognition.status.ignored',
} as const satisfies Record<Proposal['status'], MessageKey>;
const PATTERN_EXAMPLE = '(?<name>[^\\\\s]+)(?<year>[0-9]{4})(?<order>[0-9]+)';

/** `startRef`: the screen opens this from its own menu, so no trigger is drawn here. */
export function FolderRecognition({
  api,
  libraryId,
  path,
  disabled,
  onBusy,
  onApplied,
  startRef,
}: {
  api: MediaApi;
  libraryId: string;
  path: string;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onApplied: () => void;
  startRef?: { current: (() => void) | null };
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<{ cause: unknown } | null>(null),
    [notice, setNotice] = useState<'mediaAdmin.recognition.saved' | ''>('');
  const [mode, setMode] = useState<Mode | 'inherit'>('inherit'),
    [title, setTitle] = useState(''),
    [season, setSeason] = useState(''),
    [year, setYear] = useState(''),
    [strip, setStrip] = useState(false),
    [filePattern, setFilePattern] = useState('');
  const [revision, setRevision] = useState(''),
    [inherited, setInherited] = useState<Rule | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [confirm, setConfirm] = useState(false),
    [page, setPage] = useState(0);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const base = 'libraries/' + encodeURIComponent(libraryId);
  async function work(action: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const abort = new AbortController();
    pending.current = abort;
    setBusy(true);
    onBusy(true);
    setError(null);
    setNotice('');
    try {
      await action(abort.signal);
    } catch (reason) {
      if (!abort.signal.aborted) setError({ cause: reason });
    } finally {
      if (!abort.signal.aborted) {
        pending.current = null;
        setBusy(false);
        onBusy(false);
      }
    }
  }
  function show() {
    setOpen(true);
    setRevision('');
    setPreview(null);
    setSelected([]);
    void work(async (signal) => {
      const result = await api.request<{ rule: Rule | null; inherited: Rule | null; revision: string }>(
        base + '/recognition-rule?' + new URLSearchParams({ path }),
        'GET',
        undefined,
        signal,
      );
      if (signal.aborted) return;
      setRevision(result.revision);
      setInherited(result.inherited);
      setMode(result.rule?.mode ?? 'inherit');
      setTitle(result.rule?.title ?? '');
      setSeason(result.rule?.season === undefined ? '' : String(result.rule.season));
      setYear(result.rule?.year === undefined ? '' : String(result.rule.year));
      setStrip(result.rule?.stripLeadingNumber ?? false);
      setFilePattern(result.rule?.filePattern ?? '');
      setPreview(null);
      setSelected([]);
    });
  }
  function invalidate() {
    setPreview(null);
    setSelected([]);
    setNotice('');
  }
  async function save(signal: AbortSignal) {
    const episodic = mode === 'series' || mode === 'season';
    const rule: Rule | null =
      mode === 'inherit'
        ? null
        : {
            path,
            mode,
            ...(episodic && title.trim() ? { title: title.trim() } : {}),
            ...(episodic && season.trim()
              ? { season: /^\d+$/.test(season.trim()) ? Number(season) : season.trim() }
              : {}),
            ...(mode !== 'ignore' && year !== '' ? { year: Number(year) } : {}),
            ...(filePattern.trim() ? { filePattern: filePattern.trim() } : {}),
            stripLeadingNumber: strip,
          };
    const result = await api.request<{ revision: string }>(
      base + '/recognition-rule',
      'PUT',
      { path, rule, revision },
      signal,
    );
    if (!signal.aborted) {
      setRevision(result.revision);
      setNotice('mediaAdmin.recognition.saved');
    }
  }
  const seasonLabel = (season: number | string | undefined) =>
    typeof season === 'number' && Number.isFinite(season)
      ? t('mediaAdmin.recognition.season', { season })
      : String(season ?? t('mediaAdmin.recognition.mainFeature'));
  const description = (row: Proposal) =>
    row.after.kind === 'ignore'
      ? t('mediaAdmin.recognition.skip')
      : row.after.kind === 'episode'
        ? t('mediaAdmin.recognition.episode', {
            show: String(row.after.metadata.show),
            season: seasonLabel(row.after.metadata.season),
            episode: String(row.after.metadata.episode),
          })
        : t('mediaAdmin.recognition.movie', { title: row.after.metadata.title });
  const selectable = (row: Proposal) => ['ready', 'review'].includes(row.status);
  const errorText = !error
    ? ''
    : error.cause instanceof Error
      ? formatApiError(error.cause)
      : t('mediaAdmin.actionFailed');
  const visible = preview?.items.slice(page * 30, page * 30 + 30) ?? [];
  const selectRows = (rows: Proposal[]) =>
    setSelected((current) => [...new Set([...current, ...rows.filter(selectable).map((row) => row.assetId)])]);
  if (startRef) startRef.current = show;
  return (
    <>
      <>
        {startRef ? null : (
          <div className="media-folder-operation">
            <span>
              <strong>{t('mediaAdmin.recognition.heading')}</strong>
              <small>{t('mediaAdmin.recognition.hint')}</small>
            </span>
            <button disabled={disabled} onClick={show}>
              <Icon name="settings" size={16} />
              {t('mediaAdmin.recognition.open')}
            </button>
          </div>
        )}
      </>
      {open && (
        <Sheet
          className="media-modal"
          size="wide"
          title={t('mediaAdmin.recognition.title')}
          busy={busy}
          onClose={() => setOpen(false)}
        >
          <div className="media-form media-recognition-form">
            <p className="media-folder-note">
              {t('mediaAdmin.recognition.note', { path: path || t('mediaAdmin.cleanup.root') })}
            </p>
            {inherited && (
              <p>
                {t('mediaAdmin.recognition.inherited', {
                  path: inherited.path || t('mediaAdmin.cleanup.root'),
                  mode: t(labels[inherited.mode]),
                })}
                {inherited.title ? ' · ' + inherited.title : ''}
              </p>
            )}
            {errorText && (
              <p className="media-error" role="alert">
                {errorText}
              </p>
            )}
            {notice && <p role="status">{t(notice)}</p>}
            <label>
              {t('mediaAdmin.recognition.type')}
              <MediaSelect
                aria-label={t('mediaAdmin.recognition.type')}
                disabled={busy || !revision}
                value={mode}
                onChange={(e) => {
                  setMode(e.currentTarget.value as Mode | 'inherit');
                  invalidate();
                }}
              >
                <option value="inherit">{t('mediaAdmin.recognition.inherit')}</option>
                {Object.entries(labels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {t(label)}
                  </option>
                ))}
              </MediaSelect>
            </label>
            {(mode === 'series' || mode === 'season') && (
              <>
                <label>
                  {t('mediaAdmin.recognition.show')}
                  <input
                    aria-label={t('mediaAdmin.recognition.show')}
                    disabled={busy}
                    maxLength={200}
                    value={title}
                    placeholder={t('mediaAdmin.recognition.showPlaceholder')}
                    onInput={(e) => {
                      setTitle(e.currentTarget.value);
                      invalidate();
                    }}
                  />
                </label>
                <label>
                  {mode === 'season'
                    ? t('mediaAdmin.recognition.seasonRequired')
                    : t('mediaAdmin.recognition.seasonOptional')}
                  <input
                    aria-label={t('mediaAdmin.recognition.seasonLabel')}
                    disabled={busy}
                    value={season}
                    placeholder={t('mediaAdmin.recognition.seasonPlaceholder')}
                    onInput={(e) => {
                      setSeason(e.currentTarget.value);
                      invalidate();
                    }}
                  />
                </label>
              </>
            )}
            {mode !== 'ignore' && mode !== 'inherit' && (
              <label>
                {t('mediaAdmin.recognition.patternOptional')}
                <input
                  aria-label={t('mediaAdmin.recognition.pattern')}
                  disabled={busy}
                  maxLength={1000}
                  value={filePattern}
                  placeholder={t('mediaAdmin.recognition.patternPlaceholder', { example: PATTERN_EXAMPLE })}
                  onInput={(e) => {
                    setFilePattern(e.currentTarget.value);
                    invalidate();
                  }}
                />
                <small>{t('mediaAdmin.recognition.patternHelp')}</small>
              </label>
            )}
            {mode !== 'ignore' && mode !== 'inherit' && (
              <>
                <label>
                  {t('mediaAdmin.recognition.yearOptional')}
                  <input
                    aria-label={t('mediaAdmin.recognition.year')}
                    disabled={busy}
                    type="number"
                    min={1800}
                    max={2199}
                    value={year}
                    onInput={(e) => {
                      setYear(e.currentTarget.value);
                      invalidate();
                    }}
                  />
                </label>
                <label className="media-recognition-check">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={strip}
                    onChange={(e) => {
                      setStrip(e.currentTarget.checked);
                      invalidate();
                    }}
                  />
                  {t('mediaAdmin.recognition.strip')}
                </label>
              </>
            )}
            {mode === 'ignore' && <p>{t('mediaAdmin.recognition.ignoreNote')}</p>}
            <div className="media-toolbar">
              <button
                disabled={busy || !revision}
                onClick={() =>
                  void work(async (signal) => {
                    await save(signal);
                    if (!signal.aborted) {
                      invalidate();
                      setNotice('mediaAdmin.recognition.saved');
                    }
                  })
                }
              >
                {t('mediaAdmin.recognition.save')}
              </button>
              <button
                className="media-primary"
                disabled={busy || !revision}
                onClick={() =>
                  void work(async (signal) => {
                    await save(signal);
                    if (signal.aborted) return;
                    const result = await api.request<Preview>(base + '/recognition-preview', 'POST', { path }, signal);
                    if (!signal.aborted) {
                      setPreview(result);
                      setSelected(result.items.filter((row) => row.status === 'ready').map((row) => row.assetId));
                      setPage(0);
                    }
                  })
                }
              >
                {busy ? t('mediaAdmin.recognition.working') : t('mediaAdmin.recognition.saveAndPreview')}
              </button>
            </div>
            {preview && (
              <section className="media-recognition-preview" aria-label={t('mediaAdmin.recognition.previewLabel')}>
                <h3>{t('mediaAdmin.recognition.results', { count: preview.items.length })}</h3>
                <p>{t('mediaAdmin.recognition.previewNote')}</p>
                <div className="media-recognition-bulk">
                  <p role="status">
                    {t('mediaAdmin.recognition.selected', {
                      selected: selected.length,
                      count: preview.items.filter(selectable).length,
                    })}
                  </p>
                  <div className="media-toolbar">
                    <button disabled={busy || !visible.some(selectable)} onClick={() => selectRows(visible)}>
                      {t('mediaAdmin.recognition.selectPage')}
                    </button>
                    <button
                      disabled={busy || !preview.items.some(selectable)}
                      onClick={() => selectRows(preview.items)}
                    >
                      {t('mediaAdmin.recognition.selectAll')}
                    </button>
                    <button disabled={busy || !selected.length} onClick={() => setSelected([])}>
                      {t('mediaAdmin.recognition.clear')}
                    </button>
                    <button
                      className="media-primary"
                      disabled={busy || !selected.length}
                      onClick={() => setConfirm(true)}
                    >
                      {t('mediaAdmin.recognition.apply', { count: selected.length })}
                    </button>
                  </div>
                  <p>{t('mediaAdmin.recognition.selectNote')}</p>
                </div>
                {!preview.items.length && <p>{t('mediaAdmin.recognition.empty')}</p>}
                {preview.items.slice(page * 30, page * 30 + 30).map((row) => (
                  <label key={row.assetId} className="media-recognition-row">
                    <input
                      type="checkbox"
                      aria-label={t('mediaAdmin.recognition.applyRow', { ref: row.ref })}
                      disabled={busy || !['ready', 'review'].includes(row.status)}
                      checked={selected.includes(row.assetId)}
                      onChange={(e) =>
                        setSelected(
                          e.currentTarget.checked
                            ? [...selected, row.assetId]
                            : selected.filter((id) => id !== row.assetId),
                        )
                      }
                    />
                    <span>
                      <strong>{row.ref}</strong>
                      <small>
                        {t('mediaAdmin.recognition.current', {
                          title: row.before?.title ?? t('mediaAdmin.recognition.unlinked'),
                        })}
                      </small>
                      <b>{description(row)}</b>
                      <small>
                        {t('mediaAdmin.recognition.statusReason', {
                          status: t(statusLabels[row.status]),
                          reason: row.reason,
                        })}
                      </small>
                    </span>
                  </label>
                ))}
                {preview.items.length > 30 && (
                  <nav className="media-toolbar" aria-label={t('mediaAdmin.recognition.pages')}>
                    <button disabled={busy || !page} onClick={() => setPage(page - 1)}>
                      {t('mediaAdmin.order.previous')}
                    </button>
                    <span>
                      {page + 1} / {Math.ceil(preview.items.length / 30)}
                    </span>
                    <button
                      disabled={busy || (page + 1) * 30 >= preview.items.length}
                      onClick={() => setPage(page + 1)}
                    >
                      {t('mediaAdmin.order.next')}
                    </button>
                  </nav>
                )}
              </section>
            )}
          </div>
        </Sheet>
      )}
      {confirm && (
        <ConfirmSheet
          title={t('mediaAdmin.recognition.confirmTitle')}
          text={t('mediaAdmin.recognition.confirmText', { count: selected.length })}
          confirmText={t('mediaAdmin.recognition.confirm')}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            void work(async (signal) => {
              await api.request(
                base + '/recognition-apply',
                'POST',
                { path, previewId: preview!.id, assetIds: selected },
                signal,
              );
              if (!signal.aborted) {
                setOpen(false);
                onApplied();
              }
            });
          }}
        />
      )}
    </>
  );
}
