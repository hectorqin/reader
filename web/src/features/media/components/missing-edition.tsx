import { Icon } from '../../../ui/icon.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';
export function MissingEdition({
  label,
  busy,
  onRefresh,
  onChooseVersion,
  title,
  onManage,
}: {
  label: string;
  busy: boolean;
  onRefresh?: (() => void) | undefined;
  onChooseVersion?: (() => void) | undefined;
  title?: string;
  onManage?: () => void;
}) {
  const { t } = useI18n();
  if (title)
    return (
      <section className="media-missing-edition media-state-page" role="status">
        <span className="media-state-icon">
          <Icon name="warning" size={32} />
        </span>
        <h2>{t('mediaAdmin.missing.titleUnavailable', { title })}</h2>
        <p>{t('mediaAdmin.missing.titleBody', { label })}</p>
        {onChooseVersion ? (
          <button className="media-primary" disabled={busy} onClick={onChooseVersion}>
            {t('mediaAdmin.missing.chooseVersion')}
          </button>
        ) : (
          onRefresh && (
            <button className="media-primary" disabled={busy} onClick={onRefresh}>
              {t('mediaAdmin.missing.refresh')}
            </button>
          )
        )}
        {onManage && (
          <button className="media-state-link" onClick={onManage}>
            {t('mediaAdmin.missing.checkLibrary')}
          </button>
        )}
      </section>
    );
  return (
    <section className="media-missing-edition" role="status">
      <Icon name="folder-missing" size={32} />
      <h2>{t('mediaAdmin.missing.heading')}</h2>
      <p>{t('mediaAdmin.missing.body', { label })}</p>
      <div>
        {onChooseVersion && (
          <button className="media-primary" disabled={busy} onClick={onChooseVersion}>
            {t('mediaAdmin.missing.chooseVersion')}
          </button>
        )}
        {onRefresh && (
          <button disabled={busy} onClick={onRefresh}>
            {t('mediaAdmin.missing.refresh')}
          </button>
        )}
      </div>
      <small>{t('mediaAdmin.missing.hint')}</small>
    </section>
  );
}
