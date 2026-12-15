import { useEffect, useRef, useState } from 'react';
import { ApiError, type ReaderApi } from '../api/client.ts';
import type { OpdsCredential } from '../api/sources.ts';
import { formatApiError, formatDate, useI18n } from '../shared/i18n/index.ts';
import { Button } from './toolkit.tsx';
import { FloatingNotice } from './floating-notice.tsx';

/**
 * OPDS credentials for the signed-in account: the catalogue URL, and one revocable
 * username/password per external reader. A page of 我的 (/me/opds), reached from
 * 我的, from 偏好设置 › 书架, and from the shelf's settings sheet.
 */
export function OpdsAccess({ api, onSignedOut }: { api: ReaderApi; onSignedOut(): void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<OpdsCredential[]>([]),
    [name, setName] = useState('');
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);
  const [url, setUrl] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const active = useRef(true),
    running = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      if (active.current) {
        if (reason instanceof ApiError && reason.isAuthFailure) onSignedOut();
        else setError(formatApiError(reason));
      }
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  };
  const reload = async () => {
    const value = await api.opdsCredentials();
    if (!active.current) return;
    setItems(value.credentials);
    setUrl(new URL(value.catalogUrl, api.baseUrl || location.href).href);
  };
  useEffect(() => {
    void run(reload);
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <div className="sheet-form opds-access">
      <FloatingNotice message={busy ? t('common.state.processing') : error} busy={busy} error={!!error} />
      <p className="sheet-text">{t('settings.opds.intro')}</p>
      <label className="sheet-field">
        {t('settings.opds.url')}
        <input readOnly value={url} />
      </label>
      <p className="sheet-text">{t('settings.opds.setup')}</p>
      {created && (
        <div className="sheet-form" role="status">
          <p className="sheet-text">{t('settings.opds.passwordOnce')}</p>
          <label className="sheet-field">
            {t('settings.opds.username')}
            <input readOnly value={created.username} />
          </label>
          <label className="sheet-field">
            {t('settings.opds.password')}
            <input readOnly value={created.password} autoComplete="off" />
          </label>
        </div>
      )}
      <form
        className="sheet-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const result = await api.createOpdsCredential(name);
            if (!active.current) return;
            setCreated(result);
            setName('');
            await reload();
          });
        }}
      >
        <label className="sheet-field">
          {t('settings.access.clientName')}
          <input
            required
            maxLength={80}
            value={name}
            disabled={busy}
            onInput={(event) => setName(event.currentTarget.value)}
            placeholder={t('settings.opds.clientPlaceholder')}
          />
        </label>
        <Button type="submit" disabled={busy || !name.trim()}>
          {t('settings.opds.create')}
        </Button>
      </form>
      {items.map((item) => (
        <article className="sources-row" key={item.id}>
          <div>
            <strong>{item.name}</strong>
            <small>{t('settings.access.expires', { date: formatDate(item.expiresAt) })}</small>
          </div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.revokeOpdsCredential(item.id);
                if (!active.current) return;
                if (created?.username === item.id) setCreated(null);
                await reload();
              })
            }
          >
            {t('settings.access.revoke', { name: item.name })}
          </Button>
        </article>
      ))}
    </div>
  );
}
