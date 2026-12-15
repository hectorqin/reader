import { Icon } from '../../../ui/icon.tsx';
import type { MediaPlayer } from '../services/player.ts';
import { playModeLabels, playModes } from '../services/play-mode.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** The 播放队列 panel's choice of how the queue advances: in order, at random, or the same entry again. */
export function PlayModeSegments({ player }: { player: MediaPlayer }) {
  const { t } = useI18n();
  return (
    <div className="media-play-mode" role="group" aria-label={t('media.playMode.title')}>
      <span aria-hidden="true">{t('media.playMode.title')}</span>
      <div>
        {playModes.map((mode) => (
          <button key={mode} aria-pressed={player.playMode === mode} onClick={() => player.setPlayMode(mode)}>
            {t(playModeLabels[mode])}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One tap on the transport row steps through the modes. Disabled, not hidden, where the player cannot honour a mode, so the row keeps its balance. */
export function PlayModeCycle({ player }: { player: MediaPlayer }) {
  const { t } = useI18n();
  const mode = player.playMode ?? 'sequential',
    next = playModes[(playModes.indexOf(mode) + 1) % playModes.length]!;
  const glyph = mode === 'shuffle' ? 'shuffle' : mode === 'repeat-one' ? 'repeat-one' : 'repeat';
  const label = t('media.playMode.current', { mode: t(playModeLabels[mode]) });
  return (
    <button
      className="media-symbol-button media-play-mode-cycle"
      data-mode={mode}
      aria-label={label}
      disabled={!player.canChoosePlayMode}
      title={
        player.canChoosePlayMode
          ? t('media.playMode.cycle', { label, next: t(playModeLabels[next]) })
          : t('media.playMode.unsupported')
      }
      onClick={() => player.setPlayMode(next)}
    >
      <Icon name={glyph} size={20} />
    </button>
  );
}
