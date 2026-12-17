import { Icon } from '../../../ui/icon.tsx';
import type { MediaPlayer } from '../services/player.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** `partLabel` names what one entry is ("本章", "本曲", "本集"); without it the stop-after-entry choice is not offered. */
export function SleepTimerOptions({
  player,
  onSelected,
  partLabel,
}: {
  player: MediaPlayer;
  onSelected?: () => void;
  partLabel?: string;
}) {
  const { t } = useI18n();
  const stopAfterPart = player.sleepAfterPart === true,
    timed = !!player.sleepAt,
    off = !timed && !stopAfterPart;
  function choose(minutes: number) {
    player.sleep(minutes);
    onSelected?.();
  }
  function chooseAfterPart() {
    player.setSleepAfterPart(true);
    onSelected?.();
  }
  return (
    <div className="media-sleep-options">
      <p role="status">
        {stopAfterPart
          ? t('media.sleep.afterPartStatus', { part: partLabel ?? '' })
          : timed
            ? t('media.sleep.timedStatus', { count: player.sleepRemainingMinutes })
            : t('media.sleep.prompt')}
      </p>
      <div className="media-sleep-presets">
        {[15, 30, 45, 60, 90, 120].map((minutes) => (
          <button key={minutes} onClick={() => choose(minutes)}>
            {minutes}
            <small>{t('media.sleep.minutesUnit')}</small>
          </button>
        ))}
      </div>
      <div className="media-sleep-actions">
        {partLabel && (
          <button
            className="media-sleep-part"
            aria-pressed={stopAfterPart}
            disabled={!player.canSleepAfterPart}
            onClick={chooseAfterPart}
          >
            {t('media.sleep.afterPart', { part: partLabel })}
          </button>
        )}
        <button
          className="media-sleep-off"
          aria-label={t('media.sleep.off')}
          aria-pressed={off}
          onClick={() => choose(0)}
        >
          <Icon name="timer-off" size={18} />
          <span>{t('media.sleep.off')}</span>
          {off && <Icon name="check" size={16} />}
        </button>
      </div>
      {partLabel && player.canSleepAfterPart === false && (
        <p className="media-sleep-note">{t('media.sleep.afterPartUnsupported')}</p>
      )}
    </div>
  );
}
