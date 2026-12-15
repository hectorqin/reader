import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useSyncStore } from '../../../shared/stores/sync.store.ts';
import type { SyncState } from '../../../core/sync.ts';
import { MediaPageFrame } from '../../media/components/MediaPageFrame.tsx';
import { MediaAccountPanel } from '../../media/components/settings.tsx';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { OpdsAccess } from '../../../ui/opds-access.tsx';
import { McpAccess } from '../../../ui/mcp-access.tsx';
import { formatDateTime, useI18n } from '../../../shared/i18n/index.ts';

/** 账号与连接 (/me/account): who is signed in, and to which server. */
export function AccountPage() {
  const { t } = useI18n();
  const account = useRuntime().mediaApi.accountInfo();
  if (!account) return <Navigate to="/me" replace />;
  return (
    <MediaPageFrame
      className="media-secondary-page"
      title={t('nav.title.account')}
      backTo="/me"
      backLabel={t('settings.backToMe')}
    >
      <MediaAccountPanel account={account} />
      <SyncPanel />
    </MediaPageFrame>
  );
}

/**
 * 同步状态: the sidebar and 我的 only have room for the verdict ("同步出错"); this is
 * where it is explained — what the engine last said, when it last succeeded, and a
 * way to try again now instead of waiting out the backoff.
 */
function SyncPanel() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const status = useSyncStore((state) => state.status);
  const [busy, setBusy] = useState(false);
  const retry = () => {
    setBusy(true);
    void runtime.sync.syncNow().finally(() => setBusy(false));
  };
  const working = busy || status.state === 'syncing';
  return (
    <section className="media-account-panel account-sync" aria-label={t('settings.sync.panel')}>
      <h3>{t('settings.sync.title')}</h3>
      <dl>
        <dt>{t('settings.sync.state')}</dt>
        <dd data-state={status.state} role="status">
          {t(`settings.sync.${status.state satisfies SyncState}`)}
          {status.state === 'idle' && status.pending ? t('settings.sync.pending') : ''}
        </dd>
        {status.message && (
          <>
            <dt>{status.state === 'error' ? t('settings.sync.reason') : t('settings.sync.detail')}</dt>
            <dd>{status.message}</dd>
          </>
        )}
        <dt>{t('settings.sync.lastSuccess')}</dt>
        <dd>{status.lastSyncAt ? formatDateTime(status.lastSyncAt) : t('settings.sync.never')}</dd>
      </dl>
      {status.state !== 'signed-out' && (
        <button type="button" className="media-primary" disabled={working} onClick={retry}>
          {working ? t('settings.sync.running') : t('settings.sync.now')}
        </button>
      )}
    </section>
  );
}

/**
 * 外部阅读器 (/me/opds). Reached from 我的, from 偏好设置 › 书架 and from the shelf's
 * settings sheet; back returns to whichever of them opened it (`state.returnTo`).
 */
export function OpdsPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const returnTo = useLocation().state?.returnTo;
  const back = typeof returnTo === 'string' && returnTo.startsWith('/') ? returnTo : '/me';
  return (
    <MediaPageFrame
      className="media-secondary-page opds-page"
      title={t('settings.opds.title')}
      backTo={back}
      backLabel={back === '/me' ? t('settings.backToMe') : t('settings.backToPrevious')}
    >
      <OpdsAccess
        api={runtime.api}
        onSignedOut={() => {
          void runtime.api.signOut();
        }}
      />
    </MediaPageFrame>
  );
}

/** AI 助手接入 (/me/mcp): personal MCP Streamable HTTP tokens. */
export function McpPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  return (
    <MediaPageFrame
      className="media-secondary-page opds-page"
      title={t('settings.mcp.title')}
      backTo="/me"
      backLabel={t('settings.backToMe')}
    >
      <McpAccess
        api={runtime.api}
        onSignedOut={() => {
          void runtime.api.signOut();
        }}
      />
    </MediaPageFrame>
  );
}
