import { useEffect, useState } from 'react';
import type { MediaApi } from '../api/media-api.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

interface SettingsView {
  group: string;
  revision: number;
  values: Record<string, string | number | boolean>;
  fields: Array<{ key: string; label: string; type: string; help?: string }>;
}
/** The 扫描设置 business-settings fields this card owns, in the prototype's order. */
export const scanSettingKeys = ['mediaAutoScan', 'mediaScrape', 'mediaEmbedded', 'mediaHidden'] as const;

/**
 * 扫描与元数据 (prototype 20): four switches for every media library. They are the
 * server's 扫描设置 business settings, so the same values appear in 系统设置 too;
 * a switch saves on its own, with the settings revision guarding concurrent edits.
 */
export function MediaScanSettings({ api }: { api: Pick<MediaApi, 'businessSettingsRequest'> }) {
  const { t } = useI18n();
  const [view, setView] = useState<SettingsView | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<{ cause: unknown } | null>(null),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setStatus('loading');
    void api
      .businessSettingsRequest<{ groups: SettingsView[] }>('', 'GET', undefined, abort.signal)
      .then((result) => {
        if (abort.signal.aborted) return;
        setView(result.groups.find((group) => group.group === 'scanning') ?? null);
        setStatus('ready');
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus('error');
      });
    return () => abort.abort();
  }, [api, retry]);
  const fields = scanSettingKeys
    .map((key) => view?.fields.find((field) => field.key === key))
    .filter((field) => field !== undefined);
  // An older server without these settings: nothing to show.
  if (status === 'ready' && !fields.length) return null;
  async function toggle(key: string) {
    if (!view || busy) return;
    setBusy(true);
    setError(null);
    try {
      setView(
        await api.businessSettingsRequest<SettingsView>('scanning', 'PATCH', {
          values: { [key]: !view.values[key] },
          revision: view.revision,
        }),
      );
    } catch (cause) {
      setError({ cause });
    } finally {
      setBusy(false);
    }
  }
  const errorText = !error
    ? ''
    : error.cause instanceof Error
      ? formatApiError(error.cause)
      : t('mediaAdmin.scanSettings.saveFailed');
  return (
    <aside className="media-scan-settings" aria-label={t('mediaAdmin.scanSettings.title')}>
      <h2>{t('mediaAdmin.scanSettings.title')}</h2>
      {status === 'loading' && (
        <p className="media-scan-settings-note" role="status">
          {t('mediaAdmin.scanSettings.loading')}
        </p>
      )}
      {status === 'error' && (
        <div className="media-error" role="alert">
          <p>{t('mediaAdmin.scanSettings.loadFailed')}</p>
          <button onClick={() => setRetry((value) => value + 1)}>{t('common.action.retry')}</button>
        </div>
      )}
      {view && (
        <div className="media-scan-settings-list">
          {fields.map((field) => {
            const on = view.values[field.key] === true;
            return (
              <button
                type="button"
                role="switch"
                key={field.key}
                aria-checked={on}
                disabled={busy}
                onClick={() => void toggle(field.key)}
              >
                <span>
                  <strong>{field.label}</strong>
                  {field.help && <small>{field.help}</small>}
                </span>
                <i className="media-scan-switch" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
      {errorText && (
        <p className="media-error" role="alert">
          {errorText}
        </p>
      )}
      <p className="media-scan-settings-note">{t('mediaAdmin.scanSettings.note')}</p>
    </aside>
  );
}
