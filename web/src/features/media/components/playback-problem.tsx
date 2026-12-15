import { Icon } from '../../../ui/icon.tsx';
import type { MediaPlayer } from '../services/player.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** Recovery opens an existing selector; it never creates a session automatically. */
export function PlaybackProblem({
  player,
  onVersions,
  onBack,
  backLabel,
}: {
  player: MediaPlayer;
  onVersions?: () => void;
  onBack?: () => void;
  backLabel?: string;
}) {
  const { t } = useI18n();
  const blocked = player.playbackUnavailable,
    code = player.playbackErrorCode;
  return (
    <section className="media-playback-problem" role="alert">
      <Icon name={blocked ? 'lock' : 'warning'} size={32} />
      <strong>
        {blocked
          ? t('media.problem.blocked')
          : code === 4
            ? t('media.problem.unsupported')
            : code === 3
              ? t('media.problem.decode')
              : t('media.problem.title')}
      </strong>
      <p>{player.error}</p>
      {!blocked && (
        <button className="media-primary" onClick={() => player.retryPlayback()}>
          {t('media.problem.retry')}
        </button>
      )}
      {!blocked && player.canRetryViaProxy && (
        <button onClick={() => player.retryViaProxy()}>{t('media.problem.viaServer')}</button>
      )}
      {(onVersions || onBack) && (
        <div>
          {onVersions && (
            <button className={blocked ? 'media-primary' : undefined} onClick={onVersions}>
              {blocked ? t('media.problem.reselect') : t('media.problem.chooseVersion')}
            </button>
          )}
          {onBack && <button onClick={onBack}>{backLabel ?? t('media.problem.back')}</button>}
        </div>
      )}
    </section>
  );
}
