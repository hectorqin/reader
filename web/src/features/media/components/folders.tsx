import { Icon } from '../../../ui/icon.tsx';
import { FolderRecognition } from './folder-recognition.tsx';
import { FolderCleanup } from './folder-cleanup.tsx';
import { MediaSelect } from './select.tsx';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionMenu } from '../../../ui/action-menu.tsx';
import type { Detail, MediaApi, Part } from '../api/media-api.ts';
import { EditionDetails, type ChapterPosition } from './edition-details.tsx';
import { ResourceInfo } from './resource-info.tsx';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { ApiError } from '../../../api/errors.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';
interface Entry {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  assetId: string | null;
  files: number;
  availableFiles: number;
  size: number;
}
interface Listing {
  path: string;
  total: number;
  items: Entry[];
}
interface FileDetail {
  assetId: string;
  path: string;
  available: boolean;
  items: Detail[];
}
export interface FolderLocation {
  path: string;
  offset: number;
  assetId: string | null;
  editions: Record<string, string>;
  chapters: Record<string, ChapterPosition>;
}
function FileWork({
  api,
  item,
  busy,
  selected,
  onSelect,
  positions,
  onPosition,
  onPlay,
  onQueue,
  onDetail,
  onRefresh,
}: {
  api: MediaApi;
  item: Detail;
  busy: boolean;
  selected: string;
  onSelect: (id: string) => void;
  positions: Record<string, ChapterPosition>;
  onPosition: (id: string, position: ChapterPosition) => void;
  onPlay: (parts: Part[], index: number) => void;
  onQueue: (ids: string[]) => void;
  onDetail: () => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const edition = item.editions.find((value) => value.id === selected) || item.editions[0];
  return (
    <section className="media-folder-work">
      <div className="media-folder-work-heading">
        <h3>{item.title}</h3>
        <button
          aria-label={t('mediaAdmin.folders.fullDetails')}
          title={t('mediaAdmin.folders.fullDetails')}
          disabled={busy}
          onClick={onDetail}
        >
          <Icon name="external" size={18} />
          <span>{t('mediaAdmin.folders.details')}</span>
        </button>
      </div>
      {item.editions.length > 1 && (
        <label className="media-edition-picker">
          {t('mediaAdmin.folders.fileVersion')}
          <MediaSelect
            aria-label={t('mediaAdmin.folders.fileVersionLabel', { title: item.title })}
            value={edition?.id}
            disabled={busy}
            onChange={(event) => onSelect(event.currentTarget.value)}
          >
            {item.editions.map((value) => (
              <option key={value.id} value={value.id}>
                {value.label}
              </option>
            ))}
          </MediaSelect>
        </label>
      )}
      {edition && (
        <EditionDetails
          key={edition.id}
          api={api}
          item={item}
          edition={edition}
          busy={busy}
          showTools={false}
          position={positions[edition.id] ?? { query: '', page: 0 }}
          onPositionChange={(position) => onPosition(edition.id, position)}
          onPlay={onPlay}
          onQueue={onQueue}
          onRefresh={onRefresh}
          onChooseVersion={onDetail}
        />
      )}
    </section>
  );
}
export function MediaFolders({
  api,
  admin = false,
  video = false,
  libraryId,
  initialLocation,
  onLocationChange,
  onPlay,
  onQueue,
  onDetail,
  actionsHost,
}: {
  api: MediaApi;
  admin?: boolean;
  video?: boolean;
  libraryId: string;
  initialLocation?: FolderLocation | undefined;
  onLocationChange?: (location: FolderLocation) => void;
  onPlay: (parts: Part[], index: number, title: string) => Promise<void>;
  onQueue: (ids: string[]) => Promise<void>;
  onDetail: (id: string, location: FolderLocation) => void;
  actionsHost?: HTMLElement | null;
}) {
  const { t } = useI18n();
  const [path, setPath] = useState(initialLocation?.path ?? ''),
    [offset, setOffset] = useState(initialLocation?.offset ?? 0),
    [assetId, setAssetId] = useState<string | null>(initialLocation?.assetId ?? null),
    [retry, setRetry] = useState(0);
  const [editions, setEditions] = useState(initialLocation?.editions ?? {}),
    [chapters, setChapters] = useState(initialLocation?.chapters ?? {});
  const [listing, setListing] = useState<Listing | null>(null),
    [file, setFile] = useState<FileDetail | null>(null),
    [hasError, setHasError] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<'mediaAdmin.folders.queued' | ''>('');
  const [loading, setLoading] = useState(true),
    [cause, setCause] = useState<unknown>(),
    [actionError, setActionError] = useState<{ cause: unknown; queue: boolean } | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<
    null | { kind: 'applied' } | { kind: 'cleaned'; count: number; returnedUp: boolean }
  >(null);
  const generation = useRef(0);
  const folderRoot = useRef<HTMLElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    ++generation.current;
    setLoading(true);
    setListing(null);
    setFile(null);
    setHasError(false);
    setCause(undefined);
    setActionError(null);
    setNotice('');
    setBusy(false);
    void (async () => {
      try {
        if (assetId) {
          const result = await api.request<FileDetail>(
            'assets/' + encodeURIComponent(assetId) + '/catalog',
            'GET',
            undefined,
            abort.signal,
          );
          if (!abort.signal.aborted) setFile(result);
        } else {
          const query = new URLSearchParams({ path, offset: String(offset), limit: '60' });
          const result = await api.request<Listing>(
            'libraries/' + encodeURIComponent(libraryId) + '/folders?' + query,
            'GET',
            undefined,
            abort.signal,
          );
          if (!abort.signal.aborted) {
            if (offset > 0 && offset >= result.total) setOffset(Math.max(0, Math.floor((result.total - 1) / 60) * 60));
            else setListing(result);
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          setHasError(true);
          setCause(error);
        }
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      abort.abort();
      ++generation.current;
    };
  }, [api, libraryId, path, offset, assetId, retry]);
  useEffect(() => {
    onLocationChange?.({ path, offset, assetId, editions, chapters });
  }, [path, offset, assetId]);
  function open(next: string) {
    setCleanupNotice(null);
    setPath(next);
    setOffset(0);
    setAssetId(null);
  }
  async function action(run: () => Promise<void>, queue = false) {
    if (busy) return;
    const current = generation.current;
    setBusy(true);
    setActionError(null);
    setNotice('');
    try {
      await run();
      if (current === generation.current) setNotice(queue ? 'mediaAdmin.folders.queued' : '');
    } catch (error) {
      if (current === generation.current) setActionError({ cause: error, queue });
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  const error = hasError ? (cause instanceof Error ? formatApiError(cause) : t('mediaAdmin.folders.readFailed')) : '';
  const noticeText = notice ? t(notice) : '';
  const actionErrorText = !actionError
    ? ''
    : (() => {
        const text =
          actionError.cause instanceof ApiError && actionError.cause.kind === 'offline'
            ? t('mediaAdmin.folders.offline')
            : actionError.cause instanceof Error
              ? formatApiError(actionError.cause)
              : t('mediaAdmin.actionFailed');
        return actionError.queue
          ? t('mediaAdmin.folders.queueFailed', { error: text })
          : t('mediaAdmin.folders.playFailed', { error: text });
      })();
  const cleanupNoticeText = !cleanupNotice
    ? ''
    : cleanupNotice.kind === 'applied'
      ? t('mediaAdmin.folders.applied')
      : cleanupNotice.returnedUp
        ? t('mediaAdmin.folders.cleanedUp', { count: cleanupNotice.count })
        : t('mediaAdmin.folders.cleaned', { count: cleanupNotice.count });
  const startRecognition = useRef<(() => void) | null>(null),
    startCleanup = useRef<(() => void) | null>(null);
  const managementActions =
    admin && listing ? (
      <>
        <ActionMenu
          className="media-folder-actions media-icon-button"
          label={t('mediaAdmin.folders.actions')}
          items={[
            video && {
              label: t('mediaAdmin.recognition.open'),
              icon: <Icon name="settings" size={16} />,
              disabled: busy || loading,
              onSelect: () => startRecognition.current?.(),
            },
            {
              label: t('mediaAdmin.cleanup.action'),
              icon: <Icon name="trash" size={16} />,
              danger: true,
              disabled: busy || loading,
              onSelect: () => startCleanup.current?.(),
            },
          ]}
        />
        {video && (
          <FolderRecognition
            key={libraryId + '-rules-' + path}
            api={api}
            libraryId={libraryId}
            path={path}
            disabled={busy || loading}
            startRef={startRecognition}
            onBusy={setBusy}
            onApplied={() => {
              setCleanupNotice({ kind: 'applied' });
              setRetry((value) => value + 1);
            }}
          />
        )}
        <FolderCleanup
          key={libraryId + '-cleanup-' + path}
          api={api}
          libraryId={libraryId}
          path={path}
          disabled={busy || loading}
          startRef={startCleanup}
          onBusy={setBusy}
          onCleaned={(result) => {
            setCleanupNotice({ kind: 'cleaned', count: result.assets, returnedUp: result.returnPath !== path });
            setPath(result.returnPath);
            setOffset(0);
            setRetry((value) => value + 1);
          }}
        />
      </>
    ) : null;
  const segments = path ? path.split('/') : [];
  return (
    <section ref={folderRoot} className="media-folders" aria-label={t('mediaAdmin.folders.label')}>
      {actionsHost && managementActions ? createPortal(managementActions, actionsHost) : managementActions}
      <nav className="media-folder-path" aria-label={t('mediaAdmin.folders.path')}>
        <button disabled={busy} onClick={() => open('')}>
          {t('mediaAdmin.folders.root')}
        </button>
        {segments.map((segment, index) => (
          <button key={index} disabled={busy} onClick={() => open(segments.slice(0, index + 1).join('/'))}>
            / {segment}
          </button>
        ))}
      </nav>
      {(path || assetId) && (
        <button
          className="media-folder-back"
          disabled={busy}
          aria-label={t('mediaAdmin.folders.backLabel', {
            label: assetId ? t('mediaAdmin.folders.backToFiles') : t('mediaAdmin.folders.parent'),
          })}
          onClick={() => (assetId ? setAssetId(null) : open(segments.slice(0, -1).join('/')))}
        >
          <Icon name="chevron-left" size={16} />
          {assetId ? t('mediaAdmin.folders.backToFiles') : t('mediaAdmin.folders.parent')}
        </button>
      )}
      {error && (
        <MediaScreenError
          fullPage
          error={cause}
          message={error}
          busy={loading}
          retryLabel={t('mediaAdmin.folders.reload')}
          onRetry={() => setRetry((value) => value + 1)}
        />
      )}
      {actionErrorText && (
        <div className="media-error" role="alert">
          {actionErrorText}
        </div>
      )}
      {noticeText && <p role="status">{noticeText}</p>}
      {loading && (
        <MediaLoading
          layout={assetId ? 'tracks' : 'list'}
          square
          label={assetId ? t('mediaAdmin.folders.loadingFile') : t('mediaAdmin.folders.loadingFolder')}
        />
      )}
      {cleanupNoticeText && <p role="status">{cleanupNoticeText}</p>}
      {listing && (
        <div className="media-folder-listing">
          <div>
            {listing.items.map((entry) => (
              <div className="media-row media-folder-row" key={entry.path}>
                <button
                  disabled={busy}
                  onClick={() => (entry.kind === 'folder' ? open(entry.path) : setAssetId(entry.assetId))}
                >
                  {entry.kind === 'folder' ? <Icon name="folder" size={20} /> : <Icon name="file" size={20} />}
                  <span>
                    <strong>{entry.name}</strong>
                    <small>
                      {entry.kind === 'folder'
                        ? t('mediaAdmin.folders.folderMeta', {
                            files: t('mediaAdmin.folders.mediaFiles', { count: entry.files }),
                            available: t('mediaAdmin.folders.availableFiles', { count: entry.availableFiles }),
                          })
                        : t('mediaAdmin.folders.fileMeta', {
                            size: (entry.size / 1024 / 1024).toFixed(1),
                            status: entry.availableFiles
                              ? t('mediaAdmin.folders.fileAvailable')
                              : t('mediaAdmin.resource.fileMissing'),
                          })}
                    </small>
                  </span>
                  <Icon name="chevron-right" size={16} />
                </button>
              </div>
            ))}
          </div>
          {!listing.total && <p className="media-empty">{t('mediaAdmin.folders.empty')}</p>}
          {listing.total > 60 && (
            <nav className="media-toolbar" aria-label={t('mediaAdmin.folders.pages')}>
              <button disabled={busy || !offset} onClick={() => setOffset(Math.max(0, offset - 60))}>
                {t('mediaAdmin.order.previous')}
              </button>
              <span>
                {Math.floor(offset / 60) + 1} / {Math.ceil(listing.total / 60)}
              </span>
              <button disabled={busy || offset + 60 >= listing.total} onClick={() => setOffset(offset + 60)}>
                {t('mediaAdmin.order.next')}
              </button>
            </nav>
          )}
          <p className="media-folder-note">{t('mediaAdmin.folders.note')}</p>
        </div>
      )}
      {file && (
        <div className="media-folder-file">
          <header className="media-folder-file-heading">
            <Icon name="file" size={24} />
            <div>
              <h2>{file.path.split('/').at(-1)}</h2>
              <small>
                {t('mediaAdmin.folders.linkedTitles', {
                  status: file.available ? t('mediaAdmin.folders.fileAvailable') : t('mediaAdmin.folders.fileGone'),
                  count: file.items.length,
                })}
              </small>
            </div>
          </header>
          <div className="media-folder-file-layout">
            <div>
              <div>
                {file.items.map((item) => (
                  <FileWork
                    key={file.assetId + '-' + item.id}
                    api={api}
                    item={item}
                    busy={busy}
                    selected={editions[item.id] ?? ''}
                    onSelect={(id) => setEditions({ ...editions, [item.id]: id })}
                    positions={chapters}
                    onPosition={(id, position) => setChapters({ ...chapters, [id]: position })}
                    onDetail={() => onDetail(item.id, { path, offset, assetId, editions, chapters })}
                    onRefresh={() => setRetry((value) => value + 1)}
                    onPlay={(parts, index) => void action(() => onPlay(parts, index, item.title))}
                    onQueue={(ids) => void action(() => onQueue(ids), true)}
                  />
                ))}
              </div>
              {!file.items.length && (
                <div className="media-folder-unlinked">
                  <Icon name="folder-browse" size={32} />
                  <h3>{t('mediaAdmin.folders.unlinked')}</h3>
                  <p>{file.available ? t('mediaAdmin.folders.rescan') : t('mediaAdmin.folders.restore')}</p>
                </div>
              )}
            </div>
            <aside className="media-folder-file-resources">
              <h2>{t('mediaAdmin.resource.fileInfo')}</h2>
              <ResourceInfo key={file.assetId} api={api} assetId={file.assetId} />
              <p className="media-folder-note">{t('mediaAdmin.folders.fileOnlyNote')}</p>
            </aside>
          </div>
        </div>
      )}
    </section>
  );
}
