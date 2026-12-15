import { Select } from '../../../ui/select.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { SourceType } from '../../../api/sources.ts';
import { useSources, useSourceMutations, useSourceTypes } from '../hooks/sourceQueries.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { Button, Callout } from '../../../ui/toolkit.tsx';
import { SourcesHeader } from '../components/SourcesHeader.tsx';
import { notify } from '../../../ui/notifications.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

export function SourceEditorPage() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { sourceId } = useParams();
  const sources = useSources();
  const types = useSourceTypes();
  const mutations = useSourceMutations();
  const source = sources.data?.find((item) => item.id === sourceId);
  const [typeKey, setTypeKey] = useState(source ? `${source.pluginId}/${source.sourceType}` : '');
  const [name, setName] = useState(source?.name ?? '');
  const [config, setConfig] = useState<Record<string, unknown>>(source?.config ?? {});
  const [raw, setRaw] = useState(JSON.stringify(source?.config ?? {}, null, 2));
  const [jsonError, setJsonError] = useState('');
  const [removing, setRemoving] = useState(false);
  useEffect(() => {
    if (!source) return;
    setTypeKey(`${source.pluginId}/${source.sourceType}`);
    setName(source.name);
    setConfig(source.config ?? {});
    setRaw(JSON.stringify(source.config ?? {}, null, 2));
  }, [source]);
  const type: SourceType | undefined =
    types.data?.find((item) => `${item.pluginId}/${item.id}` === typeKey) ??
    (source
      ? types.data?.find((item) => item.pluginId === source.pluginId && item.id === source.sourceType)
      : undefined);
  if (sources.isPending || types.isPending) return <FloatingNotice message={t('sources.editor.loading')} busy />;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    let value = config;
    if (!type?.configSchema?.properties) {
      try {
        value = JSON.parse(raw) as Record<string, unknown>;
        setJsonError('');
      } catch {
        setJsonError(t('sources.editor.jsonInvalid'));
        return;
      }
    }
    try {
      await mutations.save.mutateAsync({
        id: sourceId ?? null,
        input: {
          name: name.trim(),
          config: value,
          ...(sourceId ? {} : { pluginId: type?.pluginId, sourceType: type?.id }),
        },
      });
      notify(sourceId ? t('sources.editor.saved') : t('sources.editor.added'), { kind: 'success' });
      navigate('/sources');
    } catch (reason) {
      setJsonError(reason instanceof Error ? formatApiError(reason) : t('sources.editor.saveFailed'));
    }
  };
  const setField = (key: string, value: unknown) => setConfig((previous) => ({ ...previous, [key]: value }));
  return (
    <div className="sources-screen">
      <SourcesHeader title={sourceId ? t('sources.editor.editTitle') : t('sources.editor.addTitle')} />
      <main className="sources-body">
        {sourceId && !source ? (
          <Callout tone="error">{t('sources.notFound')}</Callout>
        ) : (
          <form className="sources-card" onSubmit={save}>
            <label>
              {t('sources.editor.type')}
              <Select
                required
                disabled={!!sourceId}
                value={typeKey}
                onChange={(event) => {
                  setTypeKey(event.currentTarget.value);
                  setConfig({});
                  setRaw('{}');
                }}
              >
                <option value="" disabled>
                  {t('sources.editor.typePlaceholder')}
                </option>
                {types.data?.map((item) => (
                  <option key={`${item.pluginId}/${item.id}`} value={`${item.pluginId}/${item.id}`}>
                    {item.label} ({item.pluginId})
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t('sources.editor.name')}
              <input required value={name} onChange={(event) => setName(event.currentTarget.value)} />
            </label>
            {type?.configSchema?.properties ? (
              Object.entries(type.configSchema.properties).map(([key, field]) =>
                field.type === 'boolean' ? (
                  <label key={key} className="sources-consent">
                    <input
                      type="checkbox"
                      checked={config[key] === true}
                      onChange={(event) => setField(key, event.currentTarget.checked)}
                    />
                    {field.title ?? key}
                  </label>
                ) : field.enum ? (
                  <label key={key}>
                    {field.title ?? key}
                    <Select
                      value={String(config[key] ?? field.default ?? '')}
                      onChange={(event) => setField(key, event.currentTarget.value)}
                    >
                      {field.enum.map((value, index) => (
                        <option key={value} value={value}>
                          {field.enumNames?.[index] ?? value}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : (
                  <label key={key}>
                    {field.title ?? key}
                    <input
                      type={field.type === 'number' || field.type === 'integer' ? 'number' : 'text'}
                      value={String(config[key] ?? field.default ?? '')}
                      onChange={(event) =>
                        setField(
                          key,
                          field.type === 'number' || field.type === 'integer'
                            ? Number(event.currentTarget.value)
                            : event.currentTarget.value,
                        )
                      }
                    />
                  </label>
                ),
              )
            ) : (
              <label>
                {t('sources.editor.json')}
                <textarea rows={8} value={raw} onChange={(event) => setRaw(event.currentTarget.value)} />
              </label>
            )}
            {jsonError && <Callout tone="error">{jsonError}</Callout>}
            {source?.descriptor?.credentialKeys?.length ? (
              <p className="muted">{t('sources.editor.credentialsHint')}</p>
            ) : null}
            <div className="sources-actions">
              <Button type="submit" className="primary" disabled={mutations.save.isPending}>
                {mutations.save.isPending ? t('sources.saving') : t('common.action.save')}
              </Button>
              <Button onClick={() => navigate('/sources')}>{t('common.action.cancel')}</Button>
              {sourceId && (
                <Button className="danger" disabled={mutations.remove.isPending} onClick={() => setRemoving(true)}>
                  {t('sources.editor.remove')}
                </Button>
              )}
            </div>
          </form>
        )}
      </main>
      {removing && sourceId && (
        <ConfirmSheet
          danger
          title={t('sources.editor.remove')}
          text={t('sources.editor.removeText', { name: source?.name ?? sourceId })}
          confirmText={t('sources.action.delete')}
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void mutations.remove.mutateAsync(sourceId).then(
              () => {
                notify(t('sources.editor.removed'), { kind: 'success' });
                navigate('/sources');
              },
              (reason) =>
                notify(reason instanceof Error ? formatApiError(reason) : t('sources.editor.removeFailed'), {
                  kind: 'error',
                }),
            );
          }}
        />
      )}
    </div>
  );
}
