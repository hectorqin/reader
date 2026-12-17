import { useEffect, useLayoutEffect, useState } from 'react';
import { formatApiError, useI18n } from '../shared/i18n/index.ts';
import { FloatingNotice } from './floating-notice.tsx';
import { Callout } from './toolkit.tsx';
import { Select as ThemedSelect } from './select.tsx';
import { ConfirmSheet } from './sheet.tsx';
import { AiUsagePanel, type AiUsageSummary } from './ai-usage-panel.tsx';
import '../styles/business-settings.css';
import type { ChangeEvent, ReactNode } from 'react';

export interface SettingsTransport {
  businessSettingsRequest<T>(path?: string, method?: string, body?: unknown, signal?: AbortSignal): Promise<T>;
  businessTtsPreview(values: Record<string, unknown>, voice: string): Promise<Blob>;
  businessAiModels?(values?: { baseUrl?: string; apiKey?: string }): Promise<string[]>;
  businessAiUsage?(days?: number): Promise<AiUsageSummary>;
}
interface SettingsView {
  group: string;
  label: string;
  revision: number;
  values: Record<string, string | number | boolean>;
  secrets: Record<string, boolean>;
  fields: Array<{
    key: string;
    label: string;
    type: 'text' | 'textarea' | 'password' | 'number' | 'checkbox' | 'url' | 'select';
    min?: number;
    max?: number;
    help?: string;
    options?: Array<{ value: string; label: string }>;
  }>;
}
export function BusinessSettings({
  api,
  group,
  onSaved,
  selectControl,
  showMedia = true,
  modulesStatus,
}: {
  api: SettingsTransport;
  group?: string;
  onSaved?: () => void;
  selectControl?: any;
  showMedia?: boolean;
  modulesStatus?: ReactNode;
}) {
  const { t } = useI18n();
  const Select = selectControl ?? ThemedSelect;
  const [groups, setGroups] = useState<SettingsView[]>([]),
    [selected, setSelected] = useState(group || 'tts');
  const [values, setValues] = useState<Record<string, string | number | boolean>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [retry, setRetry] = useState(0);
  const [voices, setVoices] = useState<Array<{ id: string; name: string }>>([]),
    [voice, setVoice] = useState(''),
    [audio, setAudio] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [confirmMedia, setConfirmMedia] = useState(false);
  const [directory, setDirectory] = useState(''),
    [name, setName] = useState('reader-backup.zip'),
    [clear, setClear] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    void api
      .businessSettingsRequest<{ groups: SettingsView[] }>('', 'GET', undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setGroups(result.groups);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? formatApiError(error) : t('admin.business.loadFailed'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [api, retry]);
  useEffect(() => {
    if (group) setSelected(group);
  }, [group]);
  const current = groups.find((item) => item.group === selected);
  const visibleGroups = groups.filter(
    (item) => showMedia || !['playback', 'tmdb', 'musicbrainz', 'scraping'].includes(item.group),
  );
  useEffect(() => {
    if (!group && !showMedia && ['playback', 'tmdb', 'musicbrainz', 'scraping'].includes(selected))
      setSelected('modules');
  }, [group, showMedia, selected]);
  useLayoutEffect(() => {
    setValues(current?.values || {});
    setVoices([]);
    setVoice('');
    setAudio('');
    setModels([]);
  }, [current]);
  useEffect(
    () => () => {
      if (audio) URL.revokeObjectURL(audio);
    },
    [audio],
  );
  async function work(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (error) {
      setError(formatApiError(error));
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    void work(async () => {
      if (!current) return;
      const result = await api.businessSettingsRequest<SettingsView>(selected, 'PATCH', {
        values,
        revision: current.revision,
      });
      setGroups((items) => items.map((item) => (item.group === selected ? result : item)));
      setMessage(t('admin.business.saved'));
      onSaved?.();
    });
  return (
    <section className="business-settings" aria-label={current?.label || t('admin.business.label')}>
      <FloatingNotice
        message={busy ? t('common.state.processing') : error || message}
        busy={busy}
        error={!!error}
        kind="success"
      />
      {!group && visibleGroups.length > 0 && (
        <label className="user-manager-mode">
          {t('admin.business.category')}
          <Select
            aria-label={t('admin.business.category')}
            value={selected}
            disabled={busy}
            onChange={(event: ChangeEvent<HTMLSelectElement>) => setSelected(event.currentTarget.value)}
          >
            {visibleGroups.map((item) => (
              <option key={item.group} value={item.group}>
                {item.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      {/* Nothing to choose from: say so and offer the way out, instead of an empty select. */}
      {!current && !busy && (
        <Callout
          tone={error ? 'error' : 'warning'}
          title={t('admin.business.emptyTitle')}
          action={{ label: t('admin.business.reloadConfig'), onClick: () => setRetry((value) => value + 1) }}
        >
          {t(error ? 'admin.business.emptyAfterError' : 'admin.business.emptyNoGroups')}
        </Callout>
      )}
      {current && (
        <>
          {selected === 'modules' && modulesStatus}
          <p className="muted">{t(selected === 'modules' ? 'admin.business.modulesNote' : 'admin.business.note')}</p>
          <form
            className="user-manager-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (selected === 'modules' && current.values.mediaEnabled && !values.mediaEnabled) setConfirmMedia(true);
              else save();
            }}
          >
            {current.fields
              .filter(
                (field) =>
                  showMedia ||
                  (!(selected === 'scanning' && /^(media|libraries$|files$)/.test(field.key)) &&
                    !(selected === 'ai' && ['scanEnabled', 'scanPrompt', 'batchSize'].includes(field.key))),
              )
              .map((field) => (
                <label key={field.key} className={field.type === 'checkbox' ? 'business-setting-toggle' : undefined}>
                  {field.label}
                  {field.type === 'checkbox' ? (
                    <input
                      type="checkbox"
                      checked={!!values[field.key]}
                      disabled={busy}
                      onChange={(event) => setValues({ ...values, [field.key]: event.currentTarget.checked })}
                    />
                  ) : selected === 'ai' && field.key === 'model' ? (
                    <Select
                      aria-label={field.label}
                      value={String(values.model || '')}
                      disabled={busy}
                      onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                        setValues({ ...values, model: event.currentTarget.value })
                      }
                    >
                      <option value="">{t('admin.business.pickModel')}</option>
                      {Array.from(new Set([String(values.model || ''), ...models]))
                        .filter(Boolean)
                        .map((model) => (
                          <option key={model} value={model}>
                            {model}
                          </option>
                        ))}
                    </Select>
                  ) : field.type === 'select' ? (
                    <Select
                      aria-label={field.label}
                      value={String(values[field.key] ?? '')}
                      disabled={busy}
                      onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                        setValues({ ...values, [field.key]: event.currentTarget.value })
                      }
                    >
                      {field.options?.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  ) : field.type === 'textarea' ? (
                    <textarea
                      aria-label={field.label}
                      value={String(values[field.key] ?? '')}
                      disabled={busy}
                      maxLength={4096}
                      rows={5}
                      onInput={(event) => setValues({ ...values, [field.key]: event.currentTarget.value })}
                    />
                  ) : (
                    <input
                      aria-label={field.label}
                      list={selected === 'ai' && field.key === 'model' ? 'ai-models' : undefined}
                      type={field.type}
                      value={String(values[field.key] ?? '')}
                      disabled={busy}
                      min={field.min}
                      max={field.max}
                      step={field.type === 'number' ? 1 : undefined}
                      maxLength={4096}
                      autoComplete={field.type === 'password' ? 'new-password' : 'off'}
                      placeholder={
                        field.type === 'password' && current.secrets[field.key]
                          ? t('admin.business.secretSaved')
                          : undefined
                      }
                      onInput={(event) =>
                        setValues({
                          ...values,
                          [field.key]:
                            field.type === 'number' ? Number(event.currentTarget.value) : event.currentTarget.value,
                        })
                      }
                    />
                  )}
                  {field.help && <small className="muted">{field.help}</small>}
                  {field.type === 'password' && (
                    <>
                      <small className="muted">
                        {t(
                          values[field.key] === ''
                            ? 'admin.business.secretWillClear'
                            : current.secrets[field.key]
                              ? 'admin.business.secretExists'
                              : 'admin.business.secretMissing',
                        )}
                      </small>
                      <button
                        className="button business-secret-clear"
                        type="button"
                        disabled={busy}
                        onClick={() => setValues({ ...values, [field.key]: '' })}
                      >
                        {t('admin.business.clearSecret', { label: field.label })}
                      </button>
                    </>
                  )}
                </label>
              ))}
            {selected === 'ai' && (
              <datalist id="ai-models">
                {models.map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
            )}
            <div className="user-manager-actions">
              <button className="button primary" disabled={busy}>
                {t('admin.business.save')}
              </button>
              {selected === 'ai' && api.businessAiModels && (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void work(async () => {
                      const result = await api.businessAiModels!({
                        baseUrl: String(values.baseUrl || ''),
                        apiKey: String(values.apiKey || ''),
                      });
                      setModels(result);
                      setMessage(t('admin.business.modelsFetched', { count: result.length }));
                    })
                  }
                >
                  {t('admin.business.fetchModels')}
                </button>
              )}
              {['tmdb', 'musicbrainz', 'tts', 'webdav'].includes(selected) && (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void work(async () => {
                      const result = await api.businessSettingsRequest<{
                        elapsedMs: number;
                        voices?: Array<{ id: string; name: string }>;
                      }>(selected + '/test', 'POST', { values });
                      setVoices(result.voices || []);
                      setMessage(t('admin.business.testOk', { ms: result.elapsedMs }));
                    })
                  }
                >
                  {t(selected === 'tts' ? 'admin.business.testTts' : 'admin.business.test')}
                </button>
              )}
              <button type="button" className="button" disabled={busy} onClick={() => setRetry((value) => value + 1)}>
                {t('common.action.reload')}
              </button>
            </div>
          </form>
          {confirmMedia && (
            <ConfirmSheet
              danger
              title={t('admin.business.mediaOffTitle')}
              text={t('admin.business.mediaOffText')}
              onCancel={() => setConfirmMedia(false)}
              onConfirm={() => {
                setConfirmMedia(false);
                save();
              }}
            />
          )}
          {selected === 'ai' && models.length > 0 && (
            <p className="muted">{t('admin.business.models', { models: models.join(t('common.listSeparator')) })}</p>
          )}
          {selected === 'ai' && api.businessAiUsage && (
            <AiUsagePanel load={(days) => api.businessAiUsage!(days)} Select={Select} />
          )}
          {selected === 'tts' && (
            <div className="user-manager-form">
              <label>
                {t('admin.business.ttsVoice')}
                <input
                  list="business-tts-voices"
                  value={voice}
                  onInput={(event) => setVoice(event.currentTarget.value)}
                />
                <datalist id="business-tts-voices">
                  {voices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </datalist>
              </label>
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void work(async () => {
                    setAudio(URL.createObjectURL(await api.businessTtsPreview(values, voice)));
                    setMessage(t('admin.business.ttsReady'));
                  })
                }
              >
                {t('admin.business.ttsGenerate')}
              </button>
              {audio && <audio controls src={audio} aria-label={t('admin.business.ttsAudio')} />}
              <button className="button" disabled={busy} onClick={() => setClear(true)}>
                {t('admin.business.ttsClear')}
              </button>
            </div>
          )}
          {clear && (
            <ConfirmSheet
              danger
              text={t('admin.business.ttsClearConfirm')}
              onCancel={() => setClear(false)}
              onConfirm={() => {
                setClear(false);
                void work(async () => {
                  await api.businessSettingsRequest('tts/clear-cache', 'POST');
                  setMessage(t('admin.business.ttsCleared'));
                });
              }}
            />
          )}
          {selected === 'webdav' && (
            <details>
              <summary>{t('admin.business.backup.summary')}</summary>
              <p>{t('admin.business.backup.text')}</p>
              <form
                className="user-manager-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void work(async () => {
                    await api.businessSettingsRequest('webdav/upload', 'POST', { directory, name });
                    setMessage(t('admin.business.backup.uploaded'));
                  });
                }}
              >
                <label>
                  {t('admin.business.backup.directory')}
                  <input required value={directory} onInput={(event) => setDirectory(event.currentTarget.value)} />
                </label>
                <label>
                  {t('admin.business.backup.name')}
                  <input
                    required
                    pattern="[a-zA-Z0-9][a-zA-Z0-9._-]*\.zip"
                    value={name}
                    onInput={(event) => setName(event.currentTarget.value)}
                  />
                </label>
                <button className="button" disabled={busy}>
                  {t('admin.business.backup.submit')}
                </button>
              </form>
            </details>
          )}
        </>
      )}
    </section>
  );
}
