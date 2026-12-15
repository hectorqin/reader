import { Icon } from '../../../ui/icon.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Detail, MediaApi } from '../api/media-api.ts';
import { MetadataEditor, type MetadataEditState } from './metadata-editor.tsx';
import { MetadataMatcher } from './metadata-matcher.tsx';
import { useI18n } from '../../../shared/i18n/index.ts';

export type MetadataView = 'edit' | 'match';
export function MediaMetadataPage({
  api,
  item,
  initialView,
  onViewChange,
  onUpdated,
  onBack,
}: {
  api: MediaApi;
  item: Detail;
  initialView: MetadataView;
  onViewChange?: (view: MetadataView) => void;
  onUpdated: (item: Detail) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState(initialView),
    [editState, setEditState] = useState<MetadataEditState>({ dirty: false, busy: false }),
    [matching, setMatching] = useState(false);
  const [destination, setDestination] = useState<MetadataView | 'back' | null>(null),
    [notice, setNotice] = useState<'mediaAdmin.metadataPage.saved' | 'mediaAdmin.metadataPage.matched' | ''>('');
  const page = useRef<HTMLElement>(null),
    leaveNotice = useRef<HTMLElement>(null);
  useEffect(() => {
    const screen = page.current?.closest('.media-screen');
    if (screen) screen.scrollTop = 0;
  }, [view]);
  useEffect(() => {
    if (destination) {
      leaveNotice.current?.scrollIntoView?.({ block: 'nearest' });
      leaveNotice.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    }
  }, [destination]);
  useEffect(() => setView(initialView), [initialView]);
  const busy = editState.busy || matching;
  const navigate = (next: MetadataView | 'back') => {
    setDestination(null);
    setNotice('');
    setEditState({ dirty: false, busy: false });
    if (next === 'back') onBack();
    else {
      setView(next);
      onViewChange?.(next);
    }
  };
  const requestLeave = (next: MetadataView | 'back') => {
    if (busy) return;
    if (view === 'edit' && editState.dirty) setDestination(next);
    else navigate(next);
  };
  return (
    <>
      <header className="media-heading">
        <div className="media-page-heading">
          <button
            className="media-back-button"
            aria-label={t('mediaAdmin.metadataPage.back')}
            disabled={busy}
            onClick={() => requestLeave('back')}
          >
            <Icon name="chevron-left" size={20} />
          </button>
          <h1>{view === 'edit' ? t('mediaAdmin.metadataPage.edit') : t('mediaAdmin.metadataPage.match')}</h1>
        </div>
        <button
          className="media-metadata-mode"
          disabled={busy}
          onClick={() => requestLeave(view === 'edit' ? 'match' : 'edit')}
        >
          {view === 'edit' ? t('mediaAdmin.metadataPage.toMatch') : t('mediaAdmin.metadataPage.toEdit')}
        </button>
      </header>
      <article className="media-metadata-page" data-view={view} ref={page}>
        {destination && (
          <ConfirmSheet
            danger
            title={t('mediaAdmin.metadataPage.discardTitle')}
            text={t('mediaAdmin.metadataPage.discardText')}
            confirmText={t('mediaAdmin.metadataPage.discardConfirm')}
            cancelText={t('mediaAdmin.metadataPage.keepEditing')}
            onCancel={() => setDestination(null)}
            onConfirm={() => navigate(destination)}
          />
        )}
        {notice && (
          <p role="status" className="media-metadata-notice">
            {t(notice)}
          </p>
        )}
        {view === 'edit' ? (
          <MetadataEditor
            api={api}
            item={item}
            onStateChange={setEditState}
            onUpdated={(updated) => {
              setNotice('mediaAdmin.metadataPage.saved');
              onUpdated(updated);
            }}
          />
        ) : (
          <MetadataMatcher
            api={api}
            item={item}
            layout="page"
            onBusyChange={setMatching}
            onUpdated={(updated) => {
              setNotice('mediaAdmin.metadataPage.matched');
              onUpdated(updated);
            }}
          />
        )}
      </article>
    </>
  );
}
