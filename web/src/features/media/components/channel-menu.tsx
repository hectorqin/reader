import { Icon } from '../../../ui/icon.tsx';
import { useNavigate } from 'react-router-dom';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import type { MediaChannel } from '../api/media-api.ts';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/**
 * The ⋯ menu on a channel's landing page: 收藏, 历史 and 队列 on every channel, and
 * 媒体库管理 for an administrator only. Until the role is known it counts as a member's
 * (docs/ui.md §3.4.4), so the entry never leads a member to 需要管理员权限.
 */
export function ChannelMenu({ channel }: { channel: MediaChannel }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const admin = useAuthStore((state) => state.verifiedUser?.role === 'admin');
  return (
    <ActionMenu
      className="media-icon-button"
      label={t('media.menu.more')}
      items={[
        {
          label: t('media.menu.favorites'),
          icon: <Icon name="star" size={16} />,
          onSelect: () => navigate('/media/favorites'),
        },
        {
          label: t('media.menu.history'),
          icon: <Icon name="history" size={16} />,
          onSelect: () => navigate(`/media/${channel}/history`),
        },
        {
          label: t('media.menu.queue'),
          icon: <Icon name="episodes" size={16} />,
          onSelect: () => navigate(`/media/${channel}/queue`),
        },
        ...(admin
          ? [
              {
                label: t('media.menu.libraries'),
                icon: <Icon name="library" size={16} />,
                onSelect: () => navigate(`/media/${channel}/settings/libraries`),
              },
            ]
          : []),
      ]}
    />
  );
}
