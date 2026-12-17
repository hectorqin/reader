import { Icon } from '../../../ui/icon.tsx';
import type { MediaChannel } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { channelLabels } from '../hooks/use-media-channel.ts';

export function EmptyMediaLibrary({
  channel,
  hasLibraries,
  admin,
  category,
  onCreate,
  onManage,
}: {
  channel: MediaChannel;
  hasLibraries: boolean;
  admin: boolean;
  category: string;
  onCreate: () => void;
  onManage: () => void;
}) {
  const { t } = useI18n();
  const label = t(channelLabels[channel]);
  return (
    <section className="media-library-empty" aria-label={t('media.empty.label')}>
      <span className="media-empty-emblem">
        <Icon name="folder-browse" size={32} />
      </span>
      <h2>{hasLibraries ? t('media.empty.noCategory', { category }) : t('media.empty.welcome')}</h2>
      <p>
        {hasLibraries
          ? admin
            ? t('media.empty.adminHint')
            : t('media.empty.memberHint')
          : admin
            ? t('media.empty.adminSetup')
            : t('media.empty.memberSetup', { channel: label })}
      </p>
      {admin && (
        <button className="media-primary" onClick={hasLibraries ? onManage : onCreate}>
          {hasLibraries ? t('media.empty.manage') : t('media.empty.create')}
        </button>
      )}
    </section>
  );
}
