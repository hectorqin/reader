import { describeError } from '../../../api/errors.ts';
import { Icon } from '../../../ui/icon.tsx';
import { useState } from 'react';
import { usePlugins, useSourceMutations } from '../hooks/sourceQueries.ts';
import type { SourcePlugin } from '../../../api/sources.ts';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import { ConfirmSheet, Sheet } from '../../../ui/sheet.tsx';
import { Button, Callout, Segmented, SwitchRow } from '../../../ui/toolkit.tsx';
import { notify } from '../../../ui/notifications.ts';
import { formatApiError, t, useI18n } from '../../../shared/i18n/index.ts';
import '../styles/plugins.css';

function message(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message ? formatApiError(reason) : fallback;
}

function status(plugin: SourcePlugin): { label: string; tone?: 'on' | 'error' } {
  if (plugin.error) return { label: t('sources.plugins.status.failed'), tone: 'error' };
  if (!plugin.enabled) return { label: t('sources.plugins.status.disabled') };
  return { label: t('sources.plugins.status.enabled'), tone: 'on' };
}

/** 插件管理 tab of the sources hub, laid out like 书源管理: the installed plugins, and a sheet to install another. Admin only. */
export function PluginManager() {
  const { t } = useI18n();
  const plugins = usePlugins();
  const mutations = useSourceMutations();
  const [installing, setInstalling] = useState(false);
  const [removing, setRemoving] = useState<SourcePlugin | null>(null);
  const list = plugins.data ?? [];
  const toggle = (plugin: SourcePlugin) =>
    mutations.enablePlugin.mutate(
      { id: plugin.pluginId, enabled: !plugin.enabled },
      {
        onError: (reason) =>
          notify(
            message(reason, plugin.enabled ? t('sources.plugins.disableFailed') : t('sources.plugins.enableFailed')),
            { kind: 'error' },
          ),
      },
    );
  const uninstall = (plugin: SourcePlugin) =>
    mutations.uninstallPlugin.mutate(plugin.pluginId, {
      onSuccess: () => {
        setRemoving(null);
        notify(t('sources.plugins.uninstalled', { name: plugin.name || plugin.pluginId }), { kind: 'success' });
      },
      onError: (reason) => {
        setRemoving(null);
        notify(message(reason, t('sources.plugins.uninstallFailed')), { kind: 'error' });
      },
    });

  return (
    <section className="sources-card sources-list plugin-manager">
      <div className="sources-list-heading">
        <h2>
          {t('sources.plugins.installedHeading')} <span className="source-count">{list.length}</span>
        </h2>
        <button className="button source-add" type="button" onClick={() => setInstalling(true)}>
          <Icon name="upload" size={16} />
          {t('sources.plugins.install')}
        </button>
      </div>
      {plugins.isPending && <FloatingNotice message={t('sources.plugins.loading')} busy />}
      {plugins.error && (
        <Callout
          tone="error"
          title={t('sources.plugins.loadFailed')}
          action={{
            label: t('common.action.retry'),
            onClick: () => {
              void plugins.refetch();
            },
          }}
        >
          {describeError(plugins.error)}
        </Callout>
      )}
      {plugins.data && !list.length && <p className="muted">{t('sources.plugins.empty')}</p>}
      {list.map((plugin) => {
        const state = status(plugin);
        const name = plugin.name || plugin.pluginId;
        return (
          <article className="sources-row source-entry" key={plugin.pluginId}>
            <div className="source-entry-top">
              <div className="source-entry-info">
                <strong>
                  {name}
                  {plugin.builtin && <span className="source-default-badge">{t('sources.plugins.builtin')}</span>}
                </strong>
                <small>
                  {[
                    plugin.version ? `v${plugin.version}` : t('sources.plugins.unknownVersion'),
                    plugin.name ? plugin.pluginId : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
                {plugin.error && <small className="plugin-error">{plugin.error.message}</small>}
                <span
                  className={
                    'source-state' +
                    (state.tone === 'on' ? ' is-enabled' : '') +
                    (state.tone === 'error' ? ' is-error' : '')
                  }
                >
                  {state.label}
                </span>
              </div>
              {!plugin.builtin && (
                <div className="source-entry-actions">
                  <ActionMenu
                    label={t('sources.plugins.actions', { name })}
                    items={[
                      {
                        label: plugin.enabled ? t('sources.plugins.disable') : t('sources.plugins.enable'),
                        disabled: mutations.enablePlugin.isPending,
                        onSelect: () => toggle(plugin),
                      },
                      {
                        label: t('sources.plugins.uninstallMenu'),
                        danger: true,
                        disabled: mutations.uninstallPlugin.isPending,
                        onSelect: () => setRemoving(plugin),
                      },
                    ]}
                  />
                </div>
              )}
            </div>
          </article>
        );
      })}
      {installing && <InstallPluginSheet onClose={() => setInstalling(false)} />}
      {removing && (
        <ConfirmSheet
          danger
          title={t('sources.plugins.uninstallTitle')}
          confirmText={t('sources.plugins.uninstall')}
          busy={mutations.uninstallPlugin.isPending}
          text={t('sources.plugins.uninstallText', { name: removing.name || removing.pluginId })}
          onCancel={() => setRemoving(null)}
          onConfirm={() => uninstall(removing)}
        />
      )}
    </section>
  );
}

function InstallPluginSheet({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const mutations = useSourceMutations();
  const [mode, setMode] = useState<'npm' | 'file'>('npm');
  const [packageName, setPackageName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [trusted, setTrusted] = useState(false);
  const [error, setError] = useState('');
  const busy = mutations.installPlugin.isPending || mutations.uploadPlugin.isPending;
  const ready = trusted && (mode === 'npm' ? !!packageName.trim() : !!file);
  const install = async () => {
    if (!ready) return;
    setError('');
    try {
      const plugin =
        mode === 'file' && file
          ? await mutations.uploadPlugin.mutateAsync(file)
          : await mutations.installPlugin.mutateAsync(packageName.trim());
      notify(
        t('sources.plugins.installed', { name: plugin?.name || plugin?.pluginId || t('sources.plugins.fallbackName') }),
        { kind: 'success' },
      );
      onClose();
    } catch (reason) {
      setError(message(reason, t('sources.plugins.installFailed')));
    }
  };
  return (
    <Sheet
      title={t('sources.plugins.install')}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('common.action.cancel')}
          </Button>
          <Button className="primary" type="submit" form="plugin-install-form" disabled={busy || !ready}>
            {busy ? t('sources.plugins.installing') : t('sources.plugins.installAndEnable')}
          </Button>
        </>
      }
    >
      <form
        id="plugin-install-form"
        className="sheet-form plugin-install-form"
        onSubmit={(event) => {
          event.preventDefault();
          void install();
        }}
      >
        <Segmented
          label={t('sources.plugins.mode')}
          value={mode}
          onChange={(value) => {
            setMode(value);
            setError('');
          }}
          options={[
            { value: 'npm', label: t('sources.plugins.mode.npm') },
            { value: 'file', label: t('sources.plugins.mode.file') },
          ]}
        />
        {mode === 'npm' ? (
          <label className="sheet-field">
            {t('sources.plugins.npmName')}
            <input
              type="text"
              placeholder={t('sources.plugins.npmPlaceholder')}
              autoComplete="off"
              spellCheck={false}
              value={packageName}
              disabled={busy}
              onChange={(event) => setPackageName(event.currentTarget.value)}
            />
            <small>{t('sources.plugins.npmHint')}</small>
          </label>
        ) : (
          <label className="sheet-field">
            {t('sources.plugins.package')}
            <input
              type="file"
              accept=".tgz,application/gzip,application/x-gzip"
              disabled={busy}
              onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)}
            />
          </label>
        )}
        <SwitchRow
          label={t('sources.plugins.trust')}
          hint={t('sources.plugins.trustHint')}
          checked={trusted}
          onChange={setTrusted}
        />
        {error && <Callout tone="error">{error}</Callout>}
      </form>
    </Sheet>
  );
}
