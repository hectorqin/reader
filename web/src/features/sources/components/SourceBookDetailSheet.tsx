import { describeError } from '../../../api/errors.ts';
import type { SourceEntry } from '../../../api/sources.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { Sheet } from '../../../ui/sheet.tsx';
import { SHELF_ACTION_LABELS } from '../../../ui/shelf-membership.ts';
import { Button } from '../../../ui/toolkit.tsx';
import { FloatingNotice } from '../../../ui/floating-notice.tsx';

/**
 * A source result's detail, shared by the source hub and a single source's catalog:
 * they show the same entry and offer the same 加入书架 / 阅读 / 从书架拿掉 choices.
 */
export function SourceBookDetailSheet({
  detail,
  pending,
  error,
  acquiring,
  publicationId,
  removing = false,
  onAcquire,
  onRead,
  onRemoveFromShelf,
  onGoToShelf,
  onClose,
  onEdit,
  onChangeCover,
}: {
  detail: SourceEntry;
  pending: boolean;
  error: Error | null;
  acquiring: boolean;
  /** When set, this entry is already on the caller's shelf under this book id. */
  publicationId?: string | undefined;
  removing?: boolean;
  onAcquire(entry: SourceEntry, option?: string): void;
  onRead?(bookId: string): void;
  onRemoveFromShelf?(entry: SourceEntry, bookId: string): void;
  onGoToShelf?(): void;
  onClose(): void;
  /** 书库's own books only: their metadata and cover are the server's to change. */
  onEdit?(): void;
  onChangeCover?(): void;
}) {
  const { t } = useI18n();
  const options = detail.options ?? [];
  const shelfBookId = publicationId;
  return (
    <Sheet
      title={detail.title || t('sources.detail.title')}
      onClose={onClose}
      footer={
        shelfBookId ? (
          <>
            {onRemoveFromShelf && (
              <Button
                className="danger"
                disabled={removing || acquiring}
                onClick={() => onRemoveFromShelf(detail, shelfBookId)}
              >
                {removing ? t('sources.detail.processing') : SHELF_ACTION_LABELS.remove}
              </Button>
            )}
            {onGoToShelf && (
              <Button disabled={removing} onClick={onGoToShelf}>
                {t('sources.action.goToShelf')}
              </Button>
            )}
            {onRead && (
              <Button className="primary" disabled={removing} onClick={() => onRead(shelfBookId)}>
                {t('sources.action.read')}
              </Button>
            )}
          </>
        ) : options.length ? (
          options.map((option) => (
            <Button
              key={option.id}
              className="primary"
              disabled={option.available === false || acquiring}
              onClick={() => onAcquire(detail, option.id)}
            >
              {option.label}
            </Button>
          ))
        ) : (
          <Button className="primary" disabled={acquiring} onClick={() => onAcquire(detail)}>
            {t('sources.action.addToShelf')}
          </Button>
        )
      }
    >
      <FloatingNotice message={pending ? t('sources.detail.loading') : ''} busy />
      <div className="book-detail">
        <p className="book-detail-author">
          {detail.authors?.join(t('sources.author.separator')) || t('sources.author.unknown')}
        </p>
        {error && (
          <p className="notice error" role="alert">
            {describeError(error)}
          </p>
        )}
        <p className="book-detail-description">{detail.description || t('sources.detail.noDescription')}</p>
        {(onEdit || onChangeCover) && (
          <div className="book-detail-manage">
            {onEdit && <Button onClick={onEdit}>{t('sources.detail.edit')}</Button>}
            {onChangeCover && <Button onClick={onChangeCover}>{t('sources.detail.changeCover')}</Button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
