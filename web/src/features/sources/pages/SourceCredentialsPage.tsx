import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useSources, useSourceMutations } from '../hooks/sourceQueries.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { Button, Callout } from '../../../ui/toolkit.tsx';
import { SourcesHeader } from '../components/SourcesHeader.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { notify } from '../../../ui/notifications.ts';
import { formatApiError, useI18n, type MessageKey } from '../../../shared/i18n/index.ts';

const STATES = {
  unknown: 'sources.credentials.state.unknown',
  reachable: 'sources.credentials.state.reachable',
  'auth-required': 'sources.credentials.state.authRequired',
  'verification-required': 'sources.credentials.state.verificationRequired',
} as const satisfies Record<string, MessageKey>;

export function SourceCredentialsPage() {
  const { api } = useRuntime();
  const { t } = useI18n();
  const navigate = useNavigate();
  const { sourceId = '' } = useParams();
  const sources = useSources();
  const source = sources.data?.find((item) => item.id === sourceId);
  const mutations = useSourceMutations();
  const status = useQuery({
    queryKey: ['source-credentials', api.baseUrl, sourceId],
    queryFn: () => api.credentialStatus(sourceId),
    enabled: !!source,
  });
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clearing, setClearing] = useState<{ key: string; label: string } | null>(null);
  if (sources.isPending) return <FloatingNotice message={t('sources.loadingSources')} busy />;
  // An empty field leaves the stored credential alone; deleting one is its own confirmed action.
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!source) return;
    setBusy(true);
    setError('');
    try {
      for (const field of source.descriptor?.credentialKeys ?? []) {
        const value = values[field.key] ?? '';
        if (value) await mutations.credential.mutateAsync({ id: source.id, key: field.key, value });
      }
      notify(t('sources.credentials.saved'), { kind: 'success' });
      navigate('/sources');
    } catch (reason) {
      setError(reason instanceof Error ? formatApiError(reason) : t('sources.credentials.saveFailed'));
    } finally {
      setBusy(false);
    }
  };
  const clear = async (key: string, label: string) => {
    if (!source) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteCredential(source.id, key);
      setValues((previous) => ({ ...previous, [key]: '' }));
      await status.refetch();
      notify(t('sources.credentials.cleared', { label }), { kind: 'success' });
    } catch (reason) {
      setError(reason instanceof Error ? formatApiError(reason) : t('sources.credentials.clearFailed'));
    } finally {
      setBusy(false);
      setClearing(null);
    }
  };
  return (
    <div className="sources-screen">
      <SourcesHeader
        title={source ? t('sources.credentials.titleFor', { name: source.name }) : t('sources.credentials.title')}
      />
      <main className="sources-body">
        {!source ? (
          <Callout tone="error">{t('sources.notFound')}</Callout>
        ) : (
          <form className="sources-card" onSubmit={save}>
            <FloatingNotice message={status.isPending ? t('sources.credentials.loadingStatus') : ''} busy />
            {status.data && <p>{t('sources.credentials.status', { state: t(STATES[status.data.state]) })}</p>}
            {status.data && !status.data.available && (
              <Callout tone="warning">{t('sources.credentials.unavailable')}</Callout>
            )}
            {source.descriptor?.credentialKeys?.map((field) => {
              const configured = !!status.data?.fields.find((item) => item.key === field.key)?.configured;
              return (
                <label key={field.key}>
                  {field.label} ·{' '}
                  {configured ? t('sources.credentials.configured') : t('sources.credentials.notConfigured')}
                  <input
                    type="password"
                    autoComplete="off"
                    disabled={busy}
                    value={values[field.key] ?? ''}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setValues((previous) => ({ ...previous, [field.key]: value }));
                    }}
                  />
                  <small className="muted">
                    {configured ? t('sources.credentials.keepHint') : t('sources.credentials.fillHint')}
                  </small>
                  {configured && (
                    <Button
                      className="danger"
                      disabled={busy}
                      onClick={() => setClearing({ key: field.key, label: field.label })}
                    >
                      {t('sources.credentials.clearField', { label: field.label })}
                    </Button>
                  )}
                </label>
              );
            })}
            {error && <Callout tone="error">{error}</Callout>}
            <div className="sources-actions">
              <Button type="submit" className="primary" disabled={busy || !Object.values(values).some(Boolean)}>
                {busy ? t('sources.saving') : t('sources.credentials.save')}
              </Button>
              <Button disabled={busy} onClick={() => navigate('/sources')}>
                {t('common.action.cancel')}
              </Button>
            </div>
          </form>
        )}
      </main>
      {clearing && (
        <ConfirmSheet
          danger
          title={t('sources.credentials.clearField', { label: clearing.label })}
          busy={busy}
          confirmText={t('sources.credentials.clear')}
          text={t('sources.credentials.clearText', { label: clearing.label })}
          onCancel={() => setClearing(null)}
          onConfirm={() => void clear(clearing.key, clearing.label)}
        />
      )}
    </div>
  );
}
