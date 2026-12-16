import { Icon } from '../../../ui/icon.tsx';
import { useEffect, useRef, useState } from 'react';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import type { MediaApi } from '../api/media-api.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

export interface CleanupPreview {
  path: string;
  revision: string;
  assets: number;
  parts: number;
  editions: number;
  items: number;
  favorites: number;
  progress: number;
  queue: number;
}
export interface CleanupResult extends CleanupPreview {
  returnPath: string;
}

/** `startRef`: the screen opens this from its own menu, so no trigger is drawn here. */
export function FolderCleanup({
  api,
  libraryId,
  path,
  disabled,
  onBusy,
  onCleaned,
  startRef,
}: {
  api: MediaApi;
  libraryId: string;
  path: string;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onCleaned: (result: CleanupResult) => void;
  startRef?: { current: (() => void) | null };
}) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<CleanupPreview | null>(null),
    [message, setMessage] = useState<'mediaAdmin.cleanup.none' | ''>(''),
    [error, setError] = useState<{ cause: unknown; remove: boolean } | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  async function run(remove = false) {
    if (disabled || request.current) return;
    const abort = new AbortController();
    request.current = abort;
    onBusy(true);
    setError(null);
    setMessage('');
    setPreview(null);
    try {
      const base = 'libraries/' + encodeURIComponent(libraryId) + '/missing-resources';
      if (remove && preview) {
        const result = await api.request<CleanupResult>(
          base + '/cleanup',
          'POST',
          { path, revision: preview.revision },
          abort.signal,
        );
        if (!abort.signal.aborted) onCleaned(result);
      } else {
        const result = await api.request<CleanupPreview>(
          base + '?' + new URLSearchParams({ path }),
          'GET',
          undefined,
          abort.signal,
        );
        if (!abort.signal.aborted) {
          if (result.assets) setPreview(result);
          else setMessage('mediaAdmin.cleanup.none');
        }
      }
    } catch (reason) {
      if (!abort.signal.aborted) setError({ cause: reason, remove });
    } finally {
      if (!abort.signal.aborted) {
        request.current = null;
        onBusy(false);
      }
    }
  }
  const errorText = !error
    ? ''
    : (() => {
        const text = error.cause instanceof Error ? formatApiError(error.cause) : t('mediaAdmin.cleanup.failed');
        return error.remove ? t('mediaAdmin.cleanup.failedRetry', { error: text }) : text;
      })();
  if (startRef) startRef.current = () => void run();
  return (
    <>
      <>
        {startRef ? null : (
          <div className="media-folder-operation">
            <span>
              <strong>{t('mediaAdmin.cleanup.heading')}</strong>
              <small>{t('mediaAdmin.cleanup.hint')}</small>
            </span>
            <button disabled={disabled} onClick={() => void run()}>
              <Icon name="trash" size={16} />
              {t('mediaAdmin.cleanup.action')}
            </button>
          </div>
        )}
      </>
      {message && <p role="status">{t(message)}</p>}
      {errorText && (
        <p className="media-error" role="alert">
          {errorText}
        </p>
      )}
      {preview && (
        <ConfirmSheet
          danger
          title={t('mediaAdmin.cleanup.action')}
          confirmText={t('mediaAdmin.cleanup.confirm')}
          cancelText={t('common.action.cancel')}
          onCancel={() => setPreview(null)}
          onConfirm={() => void run(true)}
          text={t('mediaAdmin.cleanup.text', {
            path: path || t('mediaAdmin.cleanup.root'),
            assets: t('mediaAdmin.cleanup.assets', { count: preview.assets }),
            parts: t('mediaAdmin.cleanup.parts', { count: preview.parts }),
            editions: t('mediaAdmin.cleanup.editions', { count: preview.editions }),
            items: t('mediaAdmin.cleanup.items', { count: preview.items }),
            favorites: t('mediaAdmin.cleanup.favorites', { count: preview.favorites }),
            progress: t('mediaAdmin.cleanup.progress', { count: preview.progress }),
            queue: t('mediaAdmin.cleanup.queue', { count: preview.queue }),
          })}
        />
      )}
    </>
  );
}
