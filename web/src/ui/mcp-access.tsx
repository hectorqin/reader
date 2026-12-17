import { useEffect, useRef, useState } from 'react';
import { ApiError, type ReaderApi } from '../api/client.ts';
import type { McpCredential, McpScope } from '../api/sources.ts';
import { formatApiError, formatDate, useI18n } from '../shared/i18n/index.ts';
import { Button } from './toolkit.tsx';
import { FloatingNotice } from './floating-notice.tsx';
import { Select } from './select.tsx';

/**
 * Personal MCP credentials for AI assistants (Claude Desktop, Claude Code,
 * Cursor, OpenClaw, etc.). Mirrors `OpdsAccess` under 我的 (/me/mcp).
 */
export function McpAccess({ api, onSignedOut }: { api: ReaderApi; onSignedOut(): void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<McpCredential[]>([]);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<McpScope>('read');
  const [created, setCreated] = useState<{ id: string; token: string; scope: McpScope } | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const running = useRef(false);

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
    const value = await api.mcpCredentials();
    if (!active.current) return;
    setItems(value.credentials);
    setUrl(new URL(value.endpointUrl, api.baseUrl || location.href).href);
  };

  useEffect(() => {
    void run(reload);
    return () => {
      active.current = false;
    };
  }, []);

  const snippet = created
    ? JSON.stringify(
        {
          mcpServers: {
            reader: {
              url,
              headers: { Authorization: `Bearer ${created.token}` },
            },
          },
        },
        null,
        2,
      )
    : '';

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => {
        if (active.current) setCopied('');
      }, 2000);
    } catch {
      setError(t('settings.mcp.copyFailed'));
    }
  };

  return (
    <div className="sheet-form opds-access">
      <FloatingNotice
        message={busy ? t('common.state.processing') : copied ? t('settings.mcp.copied', { label: copied }) : error}
        busy={busy}
        error={!!error}
      />
      <p className="sheet-text">{t('settings.mcp.intro')}</p>
      <label className="sheet-field">
        {t('settings.mcp.endpoint')}
        <input readOnly value={url} />
      </label>
      <p className="sheet-text">{t('settings.mcp.note')}</p>
      {created && (
        <div className="sheet-form" role="status">
          <p className="sheet-text">{t('settings.mcp.tokenOnce')}</p>
          <label className="sheet-field">
            {t('settings.mcp.token', {
              scope: t(created.scope === 'write' ? 'settings.mcp.scopeWrite' : 'settings.mcp.scopeRead'),
            })}
            <input readOnly value={created.token} autoComplete="off" />
          </label>
          <label className="sheet-field">
            {t('settings.mcp.snippet')}
            <textarea readOnly rows={8} value={snippet} />
          </label>
          <div>
            <Button type="button" onClick={() => void copyText(t('settings.mcp.snippetName'), snippet)}>
              {t('settings.mcp.copySnippet')}
            </Button>
          </div>
        </div>
      )}
      <form
        className="sheet-form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const result = await api.createMcpCredential(name, scope);
            if (!active.current) return;
            setCreated({ id: result.id, token: result.token, scope: result.scope });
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
            placeholder={t('settings.mcp.clientPlaceholder')}
          />
        </label>
        <label className="sheet-field">
          {t('settings.mcp.scope')}
          <Select value={scope} disabled={busy} onChange={(event) => setScope(event.currentTarget.value as McpScope)}>
            <option value="read">{t('settings.mcp.scopeReadDetail')}</option>
            <option value="write">{t('settings.mcp.scopeWriteDetail')}</option>
          </Select>
        </label>
        <Button type="submit" disabled={busy || !name.trim()}>
          {t('settings.mcp.create')}
        </Button>
      </form>
      {items.map((item) => (
        <article className="sources-row" key={item.id}>
          <div>
            <strong>{item.name}</strong>
            <small>
              {t('settings.mcp.itemMeta', {
                scope: t(item.scope === 'write' ? 'settings.mcp.scopeWrite' : 'settings.mcp.scopeRead'),
                date: formatDate(item.expiresAt),
              })}
            </small>
          </div>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.revokeMcpCredential(item.id);
                if (!active.current) return;
                if (created?.id === item.id) setCreated(null);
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
