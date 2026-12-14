import { describeError } from '../../../api/errors.ts';
import type { SourceEntry } from '../../../api/sources.ts';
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
  const options = detail.options ?? [];
  const shelfBookId = publicationId;
  return (
    <Sheet
      title={detail.title || '书籍详情'}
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
                {removing ? '处理中…' : SHELF_ACTION_LABELS.remove}
              </Button>
            )}
            {onGoToShelf && (
              <Button disabled={removing} onClick={onGoToShelf}>
                前往书架
              </Button>
            )}
            {onRead && (
              <Button className="primary" disabled={removing} onClick={() => onRead(shelfBookId)}>
                阅读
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
            加入书架
          </Button>
        )
      }
    >
      <FloatingNotice message={pending ? '正在读取书籍详情…' : ''} busy />
      <div className="book-detail">
        <p className="book-detail-author">{detail.authors?.join('、') || '作者未知'}</p>
        {error && (
          <p className="notice error" role="alert">
            {describeError(error)}
          </p>
        )}
        <p className="book-detail-description">{detail.description || '暂无简介'}</p>
        {(onEdit || onChangeCover) && (
          <div className="book-detail-manage">
            {onEdit && <Button onClick={onEdit}>编辑信息</Button>}
            {onChangeCover && <Button onClick={onChangeCover}>更换封面</Button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
