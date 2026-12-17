import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Detail, MediaApi } from '../api/media-api.ts';
import { ApiError } from '../../../api/errors.ts';
import { formatApiError, t as translate, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const labels = {
  title: 'mediaAdmin.metadataEditor.field.title',
  plot: 'mediaAdmin.metadataEditor.field.plot',
  year: 'mediaAdmin.metadataEditor.field.year',
  artist: 'mediaAdmin.metadataEditor.field.artist',
  albumArtist: 'mediaAdmin.metadataEditor.field.albumArtist',
  album: 'mediaAdmin.metadataEditor.field.album',
  author: 'mediaAdmin.metadataEditor.field.author',
  narrator: 'mediaAdmin.metadataEditor.field.narrator',
} as const satisfies Record<string, MessageKey>;
const kindLabels = {
  movie: 'mediaAdmin.metadataEditor.kind.movie',
  series: 'mediaAdmin.metadataEditor.kind.series',
  season: 'mediaAdmin.metadataEditor.kind.season',
  episode: 'mediaAdmin.metadataEditor.kind.episode',
  artist: 'mediaAdmin.metadataEditor.kind.artist',
  album: 'mediaAdmin.metadataEditor.kind.album',
  track: 'mediaAdmin.metadataEditor.kind.track',
  audiobook: 'mediaAdmin.metadataEditor.kind.audiobook',
} as const satisfies Record<string, MessageKey>;
const fieldsFor = (kind: string) => [
  'title',
  'year',
  ...(['artist', 'album', 'track'].includes(kind)
    ? ['artist', 'albumArtist', 'album']
    : kind === 'audiobook'
      ? ['author', 'narrator']
      : []),
  'plot',
];
const valueOf = (item: Detail, field: string) =>
  String(item.overrides[field] ?? (field === 'title' ? item.title : item.metadata[field]) ?? '');
const sourceLabels = {
  rule: 'mediaAdmin.metadataEditor.source.rule',
  filename: 'mediaAdmin.metadataEditor.source.filename',
  tag: 'mediaAdmin.metadataEditor.source.tag',
  nfo: 'mediaAdmin.metadataEditor.source.nfo',
  tmdb: 'mediaAdmin.metadataEditor.source.tmdb',
  musicbrainz: 'mediaAdmin.metadataEditor.source.musicbrainz',
} as const satisfies Record<string, MessageKey>;
const baseSource = (item: Detail, field: string) => {
  if (item.metadata[field] === undefined || item.metadata[field] === null || item.metadata[field] === '')
    return translate('mediaAdmin.metadataEditor.noInfo');
  const source = (item.metadata.sources as Record<string, unknown> | undefined)?.[field];
  return typeof source === 'string' && Object.hasOwn(sourceLabels, source)
    ? translate(sourceLabels[source as keyof typeof sourceLabels])
    : translate('mediaAdmin.metadataEditor.unknownSource');
};

export interface MetadataEditState {
  dirty: boolean;
  busy: boolean;
}
export function MetadataEditor({
  api,
  item,
  onUpdated,
  onStateChange,
}: {
  api: MediaApi;
  item: Detail;
  onUpdated: (item: Detail) => void;
  onStateChange?: (state: MetadataEditState) => void;
}) {
  const { t } = useI18n();
  const [changes, setChanges] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<null | { kind: 'yearInvalid' } | { kind: 'cause'; cause: unknown }>(null);
  const pending = useRef<AbortController | null>(null);
  const dirty = Object.entries(changes).some(([field, value]) =>
    value === null ? Object.hasOwn(item.overrides, field) : value !== valueOf(item, field),
  );
  const overrideFields = fieldsFor(item.kind).filter((field) => Object.hasOwn(item.overrides, field));
  useEffect(() => {
    onStateChange?.({ dirty, busy });
  }, [dirty, busy, onStateChange]);
  useLayoutEffect(() => {
    setChanges({});
    setError(null);
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [api, item]);
  const save = async () => {
    const patch: Record<string, string | number | null> = {};
    for (const [field, value] of Object.entries(changes)) {
      if (value !== null && value === valueOf(item, field)) continue;
      if (field === 'year' && value !== null) {
        if (!/^\d{1,4}$/.test(value)) {
          setError({ kind: 'yearInvalid' });
          return;
        }
        patch[field] = Number(value);
      } else patch[field] = value;
    }
    if (!Object.keys(patch).length) {
      setChanges({});
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.request<Detail>('items/' + item.id + '/metadata', 'PATCH', patch, controller.signal);
      if (!controller.signal.aborted) {
        setChanges({});
        onUpdated(updated);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError({ kind: 'cause', cause: reason });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const errorText = !error
    ? ''
    : error.kind === 'yearInvalid'
      ? t('mediaAdmin.metadataEditor.yearInvalid')
      : error.cause instanceof ApiError && error.cause.kind === 'offline'
        ? t('mediaAdmin.metadataEditor.offline')
        : error.cause instanceof ApiError && error.cause.code === 'ADMIN_REQUIRED'
          ? t('mediaAdmin.metadataEditor.adminRequired')
          : error.cause instanceof Error
            ? formatApiError(error.cause)
            : t('mediaAdmin.permissions.saveFailed');
  return (
    <form
      className="media-form media-metadata-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void save();
      }}
    >
      <h2>{t('mediaAdmin.metadataEditor.heading')}</h2>
      <p>{t('mediaAdmin.metadataEditor.intro')}</p>
      <div className="media-metadata-fields">
        {fieldsFor(item.kind).map((field) => {
          const reset = changes[field] === null;
          const value = reset ? String(item.metadata[field] ?? '') : (changes[field] ?? valueOf(item, field));
          const source = Object.hasOwn(item.overrides, field)
            ? t('mediaAdmin.sources.manual')
            : baseSource(item, field);
          const fieldLabel = Object.hasOwn(labels, field) ? t(labels[field as keyof typeof labels]) : field;
          const update = (nextValue: string) => setChanges((current) => ({ ...current, [field]: nextValue }));
          return (
            <div
              className={
                'media-metadata-field' +
                (['title', 'plot'].includes(field) ? ' media-metadata-wide' : '') +
                (field === 'title' ? ' media-metadata-title' : '')
              }
              key={field}
            >
              <label>
                <span className="media-metadata-field-label">
                  {fieldLabel}
                  {field === 'title' && (
                    <span className="media-metadata-priority" aria-hidden="true">
                      {t('mediaAdmin.metadataEditor.manualPriority')}
                    </span>
                  )}
                </span>
                {field === 'plot' ? (
                  <textarea
                    value={value}
                    disabled={busy || reset}
                    maxLength={32000}
                    onInput={(event) => update(event.currentTarget.value)}
                  />
                ) : (
                  <input
                    aria-label={fieldLabel}
                    value={value}
                    required={field === 'title' && !reset}
                    disabled={busy || reset}
                    inputMode={field === 'year' ? 'numeric' : undefined}
                    maxLength={field === 'year' ? 4 : 32000}
                    onInput={(event) => update(event.currentTarget.value)}
                  />
                )}
              </label>
              <div className="media-metadata-field-source">
                <small>
                  {reset
                    ? t('mediaAdmin.metadataEditor.restoreAfterSave', { source: baseSource(item, field) })
                    : t('mediaAdmin.metadataEditor.currentSource', { source })}
                </small>
                {Object.hasOwn(item.overrides, field) && (
                  <>
                    <p className="media-metadata-original" title={String(item.metadata[field] ?? '')}>
                      {t('mediaAdmin.metadataEditor.sourceValue', {
                        value: String(item.metadata[field] ?? '') || t('mediaAdmin.metadataEditor.noInfo'),
                      })}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setChanges((current) => {
                          const next = { ...current };
                          if (reset) delete next[field];
                          else next[field] = null;
                          return next;
                        })
                      }
                    >
                      {reset ? t('mediaAdmin.metadataEditor.keepManual') : t('mediaAdmin.metadataEditor.revertManual')}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        <div className="media-metadata-kind">
          <span>{t('mediaAdmin.metadataEditor.kindLabel')}</span>
          <strong>
            {Object.hasOwn(kindLabels, item.kind) ? t(kindLabels[item.kind as keyof typeof kindLabels]) : item.kind}
          </strong>
          <small>{t('mediaAdmin.metadataEditor.kindHint')}</small>
        </div>
      </div>
      {errorText && (
        <p role="alert" className="media-error">
          {errorText}
        </p>
      )}
      <div className="media-metadata-footer">
        <button type="submit" className="media-primary" disabled={busy || !dirty}>
          {busy ? t('mediaAdmin.libraryEditor.saving') : t('mediaAdmin.libraryEditor.save')}
        </button>
        <button
          type="button"
          disabled={busy || (!dirty && !overrideFields.length)}
          onClick={() => setChanges(Object.fromEntries(overrideFields.map((field) => [field, null])))}
        >
          {t('mediaAdmin.metadataEditor.restoreAll')}
        </button>
      </div>
    </form>
  );
}
