import { Icon } from '../../../ui/icon.tsx';
import { createPortal } from 'react-dom';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { playerPath, usePlaybackStore } from '../stores/playback.store.ts';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { PlaybackControls, type PlaybackPanel } from '../components/playback-controls.tsx';
import { VideoControls } from '../components/video-controls.tsx';
import { restorePlaybackEntries } from '../services/restore-playback.ts';
import { useEffect, useState } from 'react';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';
import { resolveAppTheme, themes } from '../../../shared/theme/theme.ts';
import { useThemeState } from '../../../shared/theme/use-theme.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { errorLiveText, resolveLiveText, type LiveText } from '../services/localized-text.ts';

export function MediaPlayerPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const navigate = useNavigate();
  const { channel: routeChannel, panel } = useParams();
  const [params] = useSearchParams();
  const channel = routeChannel === 'music' || routeChannel === 'audiobook' ? routeChannel : 'video';
  const active = usePlaybackStore((state) => state.active);
  const video = usePlaybackStore((state) => state.video);
  const requested = panel === 'lyrics' || panel === 'queue' || panel === 'chapters' ? (panel as PlaybackPanel) : 'main';
  // Keep the routed player shell aligned with the legacy Preact screen. The
  // live media element is mounted outside this tree, but the screen classes
  // drive the fixed heading, channel navigation visibility, and page sizing.
  const videoPage = video || channel === 'video';
  const rootClassName = [
    'media-screen',
    'media-secondary-page',
    'media-playback-page',
    'media-player-page',
    videoPage ? 'media-video-page' : undefined,
  ]
    .filter(Boolean)
    .join(' ');
  const [restoreError, setRestoreError] = useState<LiveText>('');
  // Music keeps its immersive dark surface; video and audiobooks follow the app.
  const { preference, systemDark } = useThemeState(runtime.mediaApi.preferenceScope());
  const immersiveTheme = channel === 'music' ? resolveAppTheme(preference, systemDark).theme : undefined;
  useEffect(() => {
    if (!immersiveTheme) return;
    // The live player sits outside this tree (it survives navigation), and the page
    // column does not span wide screens, so both the player and the body follow too.
    const player = runtime.player.element,
      body = document.body;
    player.dataset.theme = immersiveTheme;
    player.dataset.mode = 'dark';
    body.style.background = themes[immersiveTheme].dark.bg;
    return () => {
      delete player.dataset.theme;
      delete player.dataset.mode;
      body.style.removeProperty('background');
    };
  }, [runtime, immersiveTheme]);
  // The player element lives outside the routed React tree so playback survives
  // navigation. A player route is the explicit full-screen/expanded view; mirror
  // that lifecycle here and collapse the persistent mini-player when leaving it.
  // While a link cannot be restored, its explanation is the page: whatever else is
  // playing stays in the mini player instead of covering it.
  useEffect(() => {
    runtime.player.setControlsExpanded(!restoreError);
    return () => runtime.player.setControlsExpanded(false);
  }, [runtime, restoreError]);
  // The address names what is playing (item/part), so a refresh restores it: kept in
  // step when the track changes, and carried by every panel switch below.
  const itemId = usePlaybackStore((state) => state.itemId),
    partId = usePlaybackStore((state) => state.partId);
  const here = (value: PlaybackPanel | 'main') =>
    playerPath({ channel, itemId, partId }, value === 'main' ? '' : value);
  useEffect(() => {
    if (!active || !itemId || !partId || restoreError) return;
    if (params.get('item') === itemId && params.get('part') === partId) return;
    navigate(here(requested), { replace: true });
  }, [active, itemId, partId, restoreError]);
  useEffect(() => {
    const itemId = params.get('item') ?? '',
      partId = params.get('part') ?? '';
    if (!itemId || !partId || (runtime.player.currentItemId === itemId && runtime.player.currentPartId === partId))
      return;
    const controller = new AbortController();
    setRestoreError('');
    void restorePlaybackEntries(runtime.mediaApi, itemId, partId, controller.signal)
      .then(({ entries, index }) =>
        runtime.player.play(entries, Math.max(0, index), false, { autoplay: false, signal: controller.signal }),
      )
      .catch((reason) => {
        if (!controller.signal.aborted) setRestoreError(errorLiveText(reason, () => t('media.restore.failed')));
      });
    return () => controller.abort();
  }, [runtime, params]);
  // Legacy playback keeps the expanded player open when leaving queue/lyrics/
  // chapter sub-panels; only the main player view exits back to the catalogue.
  const back = () => {
    if (requested !== 'main') {
      navigate(here('main'), { replace: true });
      return;
    }
    navigate(-1);
  };
  return (
    <div className={rootClassName} data-theme={immersiveTheme} data-mode={immersiveTheme ? 'dark' : undefined}>
      {videoPage && (
        <header className="media-heading">
          <button
            type="button"
            className="media-back-button"
            aria-label={t('media.playerPage.backAria')}
            title={t('media.problem.back')}
            onClick={back}
          >
            <Icon name="chevron-left" size={20} />
          </button>
          <strong>{t('media.playerPage.video')}</strong>
        </header>
      )}
      {restoreError ? (
        <div className="page-state" role="alert">
          <h2>{t('media.restore.failed')}</h2>
          <p>{resolveLiveText(restoreError)}</p>
          <button type="button" onClick={() => navigate(`/media/${channel}`)}>
            {t('media.back.channel')}
          </button>
        </div>
      ) : // A link naming item/part is being restored: say so rather than flash 当前没有播放内容.
      !active && params.get('item') && params.get('part') ? (
        <FloatingNotice message={t('media.restore.pending')} busy />
      ) : !active ? (
        <div className="media-player-empty">
          <p>{t('media.playerPage.empty')}</p>
          <button type="button" onClick={() => navigate(`/media/${channel}`)}>
            {t('media.playerPage.choose')}
          </button>
        </div>
      ) : video ? (
        createPortal(
          <VideoControls player={runtime.player} api={runtime.mediaApi} onBack={back} />,
          runtime.player.videoControlsHost,
        )
      ) : (
        <PlaybackControls
          player={runtime.player}
          api={runtime.mediaApi}
          panel={requested}
          onPanelChange={(value) => navigate(here(value), { replace: true })}
          onBack={back}
        />
      )}
    </div>
  );
}
