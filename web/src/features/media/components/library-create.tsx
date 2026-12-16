import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Library, MediaApi, MediaChannel } from '../api/media-api.ts';
import { newId } from '../../../core/id.ts';
import { MediaSelect } from './select.tsx';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

const labels = {
  video: 'common.channel.video',
  music: 'common.channel.music',
  audiobook: 'common.channel.audiobook',
} as const;
export function MediaLibraryCreate({
  api,
  channel,
  disabled,
  onCreated,
  onJobs,
  onCancel,
  hideHeader = false,
}: {
  api: MediaApi;
  channel: MediaChannel;
  disabled: boolean;
  onCreated: (library: Library) => void;
  onJobs: (id: string) => Promise<void>;
  onCancel?: () => void;
  hideHeader?: boolean;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState<MediaChannel>(channel),
    [dirty, setDirty] = useState(false),
    [leaving, setLeaving] = useState(false);
  const [storage, setStorage] = useState<'local' | 'openlist'>('local');
  const [created, setCreated] = useState<Library | null>(null);
  const [scanStarted, setScanStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ cause: unknown } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const close = () => {
    if (busy || disabled) return;
    if (dirty && !created) {
      setLeaving(true);
      return;
    }
    onCancel?.();
  };
  const submission = useRef<{ fingerprint: string; requestId: string } | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const run = async (action: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      await action(controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) setError({ cause: reason });
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const errorText = !error
    ? ''
    : error.cause instanceof Error
      ? formatApiError(error.cause)
      : t('mediaAdmin.create.failed');
  const scan = async (library: Library, signal: AbortSignal) => {
    await api.request(`libraries/${library.id}/scan`, 'POST', undefined, signal);
    if (signal.aborted) return;
    setScanStarted(true);
    await onJobs(library.id);
  };
  return (
    <section className="media-library-create">
      {!hideHeader && <h2>{t(`mediaAdmin.create.title.${channel}`)}</h2>}
      {leaving && (
        <ConfirmSheet
          danger
          title={t('mediaAdmin.create.discardTitle')}
          text={t('mediaAdmin.create.discardText')}
          confirmText={t('mediaAdmin.create.discard')}
          cancelText={t('mediaAdmin.metadataPage.keepEditing')}
          onCancel={() => setLeaving(false)}
          onConfirm={() => {
            setLeaving(false);
            onCancel?.();
          }}
        />
      )}
      {errorText && (
        <p className="media-error" role="alert">
          {errorText}
        </p>
      )}
      {created ? (
        <>
          <p role="status">
            {t('mediaAdmin.create.created', { name: created.name })}
            {scanStarted ? t('mediaAdmin.create.scanStarted') : t('mediaAdmin.create.scanUnconfirmed')}
          </p>
          <div className="media-toolbar">
            {!scanStarted && (
              <button disabled={busy || disabled} onClick={() => void run((signal) => scan(created, signal))}>
                {t('mediaAdmin.create.startScan')}
              </button>
            )}
            <button disabled={busy || disabled} onClick={() => void run(() => onJobs(created.id))}>
              {t('mediaAdmin.create.viewJobs')}
            </button>
            <button
              disabled={busy || disabled}
              onClick={() => {
                submission.current = null;
                setCreated(null);
                setDirty(false);
                setScanStarted(false);
                setError(null);
              }}
            >
              {t('mediaAdmin.create.another')}
            </button>
          </div>
        </>
      ) : (
        <form
          className="media-form"
          onInput={() => setDirty(true)}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void run(async (signal) => {
              const input = {
                name: String(data.get('name') || '').trim(),
                root: String(data.get('root') || '').trim(),
                kind,
                access: data.get('access'),
                storage,
                ...(storage === 'openlist'
                  ? {
                      openlist: {
                        baseUrl: String(data.get('baseUrl') || '').trim(),
                        token: String(data.get('token') || '').trim(),
                        password: String(data.get('password') || ''),
                      },
                    }
                  : {}),
              };
              const fingerprint = JSON.stringify(input);
              if (submission.current?.fingerprint !== fingerprint)
                submission.current = { fingerprint, requestId: newId() };
              const library = await api.request<Library>(
                'libraries',
                'POST',
                { ...input, requestId: submission.current.requestId },
                signal,
              );
              if (signal.aborted) return;
              setCreated(library);
              onCreated(library);
              await scan(library, signal);
            });
          }}
        >
          <fieldset disabled={busy || disabled} className="media-permission-fields">
            <label>
              {t('mediaAdmin.create.name')}
              <input
                name="name"
                placeholder={t(`mediaAdmin.create.namePlaceholder.${channel}`)}
                required
                maxLength={200}
              />
            </label>
            <div className="media-library-fields">
              <label>
                {t('mediaAdmin.create.kind')}
                <MediaSelect
                  aria-label={t('mediaAdmin.create.kind')}
                  value={kind}
                  onChange={(event) => {
                    setKind(event.currentTarget.value as MediaChannel);
                    setDirty(true);
                  }}
                >
                  {Object.entries(labels).map(([value, label]) => (
                    <option value={value} key={value}>
                      {t(label)}
                    </option>
                  ))}
                </MediaSelect>
              </label>
              <label>
                {t('mediaAdmin.create.storage')}
                <MediaSelect
                  aria-label={t('mediaAdmin.create.storage')}
                  value={storage}
                  onChange={(event) => {
                    setStorage(event.currentTarget.value as 'local' | 'openlist');
                    setDirty(true);
                  }}
                >
                  <option value="local">{t('mediaAdmin.create.serverFolder')}</option>
                  <option value="openlist">OpenList</option>
                </MediaSelect>
              </label>
            </div>
            {storage === 'openlist' && (
              <>
                <label>
                  {t('mediaAdmin.create.openlistUrl')}
                  <input
                    name="baseUrl"
                    type="url"
                    placeholder="https://openlist.example.com"
                    required
                    autoComplete="url"
                    spellCheck={false}
                  />
                </label>
                <div className="media-library-fields">
                  <label>
                    {t('mediaAdmin.create.token')}
                    <input
                      name="token"
                      type="password"
                      autoComplete="new-password"
                      placeholder={t('mediaAdmin.create.tokenPlaceholder')}
                      spellCheck={false}
                    />
                  </label>
                  <label>
                    {t('mediaAdmin.create.password')}
                    <input
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      placeholder={t('mediaAdmin.create.passwordPlaceholder')}
                    />
                  </label>
                </div>
              </>
            )}
            <label>
              {storage === 'openlist' ? t('mediaAdmin.create.remoteFolder') : t('mediaAdmin.create.serverFolder')}
              <input
                key={storage}
                name="root"
                placeholder={
                  storage === 'openlist'
                    ? t('mediaAdmin.create.remotePlaceholder')
                    : `/media/${kind === 'video' ? 'videos' : kind === 'music' ? 'music' : 'audiobooks'}`
                }
                required
              />
            </label>
            <p className="media-manager-note">
              {storage === 'openlist' ? t('mediaAdmin.create.openlistNote') : t('mediaAdmin.create.localNote')}
            </p>
            <label>
              {t('mediaAdmin.create.access')}
              <MediaSelect name="access" aria-label={t('mediaAdmin.create.access')}>
                <option value="restricted">{t('mediaAdmin.create.accessRestricted')}</option>
                <option value="all">{t('mediaAdmin.create.accessAll')}</option>
              </MediaSelect>
            </label>
          </fieldset>
          {error && <small>{t('mediaAdmin.create.retryNote')}</small>}
          <div className="media-form-footer">
            {onCancel && (
              <button type="button" disabled={busy || disabled} onClick={close}>
                {t('common.action.cancel')}
              </button>
            )}
            <button className="media-primary" type="submit" disabled={busy || disabled}>
              {busy ? t('mediaAdmin.create.creating') : t('mediaAdmin.create.submit')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
