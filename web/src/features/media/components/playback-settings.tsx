import { MediaSelect } from './select.tsx';
import { useState } from 'react';
import { readPlaybackPreferences, savePlaybackPreferences, playbackRates } from '../services/playback-preferences.ts';
import type { MediaPlayer } from '../services/player.ts';
import { SleepTimerOptions } from './sleep-timer.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';

export function PlaybackSettings({
  scope,
  player,
  onPlayback,
}: {
  scope: string;
  player: MediaPlayer;
  onPlayback?: () => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(() => readPlaybackPreferences(scope)),
    [error, setError] = useState('');
  function change(patch: Partial<typeof value>) {
    const next = { ...value, ...patch };
    try {
      savePlaybackPreferences(scope, next);
      setValue(next);
      setError('');
    } catch {
      setError(t('media.playbackSettings.saveFailed'));
    }
  }
  return (
    <section className="media-settings-panel">
      <label className="media-setting-field">
        {t('media.playbackSettings.defaultSpeed')}
        <MediaSelect
          aria-label={t('media.playbackSettings.defaultSpeed')}
          value={value.defaultRate}
          onChange={(event) => change({ defaultRate: Number(event.currentTarget.value) })}
        >
          {playbackRates.map((rate) => (
            <option key={rate} value={rate}>
              {rate}×
            </option>
          ))}
        </MediaSelect>
      </label>
      <label className="media-settings-check">
        <span>{t('media.playbackSettings.continuous')}</span>
        <input
          type="checkbox"
          checked={value.continuous}
          onChange={(event) => change({ continuous: event.currentTarget.checked })}
        />
      </label>
      <p className="media-theme-note">{t('media.playbackSettings.note')}</p>
      {error && <p role="alert">{error}</p>}
      {player.active && (
        <>
          <h2>{t('media.playbackSettings.nowPlaying')}</h2>
          <div className="media-settings-playing">
            <strong>{player.title}</strong>
            {onPlayback && <button onClick={onPlayback}>{t('media.playbackSettings.openPlayer')}</button>}
          </div>
          <label className="media-setting-field">
            {t('media.playbackSettings.currentSpeed')}
            <MediaSelect
              aria-label={t('media.controls.playbackSpeed')}
              value={player.playbackRate}
              onChange={(event) => player.speed(Number(event.currentTarget.value))}
            >
              {playbackRates.map((rate) => (
                <option key={rate} value={rate}>
                  {rate}×
                </option>
              ))}
            </MediaSelect>
          </label>
          <h2>{t('media.controls.sleepTimer')}</h2>
          <SleepTimerOptions player={player} />
        </>
      )}
    </section>
  );
}
