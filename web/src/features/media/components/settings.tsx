import { useState } from 'react';
import { MediaSelect } from './select.tsx';
import type { MediaAccount } from '../api/media-api.ts';
import { readMediaPreferences, saveMediaPreferences, type MediaPreferences } from '../services/preferences.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

/**
 * 影音浏览: the media screens' per-device browsing preferences, the 影音浏览 section
 * of 我的 › 偏好设置. Like every other section there, a change applies at once;
 * a storage failure is reported and the control returns to what is stored.
 */
export function MediaBrowseSettings({ scope }: { scope: string }) {
  const { t } = useI18n();
  const [value, setValue] = useState(() => readMediaPreferences(scope));
  const [error, setError] = useState<LiveText>('');
  function change(patch: Partial<MediaPreferences>) {
    try {
      setValue(saveMediaPreferences(scope, { ...value, ...patch }));
      setError('');
    } catch (failure) {
      setError(errorLiveText(failure, () => t('media.settings.saveFailed')));
    }
  }
  return (
    <div className="media-settings-panel">
      <label className="media-setting-field">
        {t('media.settings.density')}
        <MediaSelect
          aria-label={t('media.settings.density')}
          value={value.density}
          onChange={(event) => change({ density: event.currentTarget.value as MediaPreferences['density'] })}
        >
          <option value="compact">{t('media.settings.densityCompact')}</option>
          <option value="comfortable">{t('media.settings.densityComfortable')}</option>
        </MediaSelect>
      </label>
      <label className="media-setting-field">
        {t('media.settings.defaultSort')}
        <MediaSelect
          aria-label={t('media.settings.defaultSort')}
          value={value.sort ?? 'default'}
          onChange={(event) => change({ sort: event.currentTarget.value as NonNullable<MediaPreferences['sort']> })}
        >
          <option value="default">{t('media.sort.default')}</option>
          <option value="title-asc">{t('media.sort.titleAsc')}</option>
          <option value="title-desc">{t('media.sort.titleDesc')}</option>
        </MediaSelect>
      </label>
      <label className="media-settings-check">
        <span>{t('media.settings.showContinue')}</span>
        <input
          type="checkbox"
          role="switch"
          checked={value.showContinue}
          onChange={(event) => change({ showContinue: event.currentTarget.checked })}
        />
      </label>
      <label className="media-settings-check">
        <span>{t('media.settings.showLibraryName')}</span>
        <input
          type="checkbox"
          role="switch"
          checked={value.showLibraryName}
          onChange={(event) => change({ showLibraryName: event.currentTarget.checked })}
        />
      </label>
      {error && <p role="alert">{resolveLiveText(error)}</p>}
    </div>
  );
}

/** 账号与连接: who is signed in and to which server. Never shows tokens. */
export function MediaAccountPanel({ account }: { account: MediaAccount }) {
  const { t } = useI18n();
  return (
    <section className="media-account-panel">
      <div className="media-account-avatar" aria-hidden="true">
        {Array.from(account.displayName || account.username)[0]}
      </div>
      <h2>{account.displayName || account.username}</h2>
      <p>
        @{account.username} · {account.role === 'admin' ? t('settings.mine.admin') : t('media.settings.regularUser')}
      </p>
      <p className="media-manager-note">{t('media.settings.accountNote')}</p>
      <dl>
        <dt>{t('media.settings.currentServer')}</dt>
        <dd>{account.server || window.location.origin}</dd>
      </dl>
    </section>
  );
}
