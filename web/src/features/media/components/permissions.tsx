import { Icon } from '../../../ui/icon.tsx';
import { ConfirmSheet } from '../../../ui/sheet.tsx';
import { MediaSelect } from './select.tsx';
import { useEffect, useState, useRef } from 'react';
import type { ManagedUser } from '../../../api/types.ts';
import type { Library, MediaApi } from '../api/media-api.ts';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { ApiError } from '../../../api/errors.ts';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

export function MediaPermissions({
  api,
  library,
  onSaved,
  onCancel,
}: {
  api: MediaApi;
  library: Library;
  onSaved: (access: Library['access']) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [access, setAccess] = useState<Library['access']>('restricted');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0),
    [cause, setCause] = useState<unknown>();
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<null | { kind: 'load' | 'save'; cause: unknown }>(null);
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const pending = useRef<AbortController | null>(null),
    original = useRef('');
  const userList = useRef<HTMLDivElement>(null);
  const changePage = (value: number) => {
    setPage(value);
    userList.current?.scrollIntoView?.({ block: 'start' });
  };
  const fingerprint = (scope: Library['access'], ids: string[]) => JSON.stringify([scope, [...ids].sort()]);
  const close = () => {
    if (saving) return;
    if (ready && original.current !== fingerprint(access, selected)) {
      setLeaving(true);
      return;
    }
    onCancel();
  };
  const visibleUsers = users.filter((user) =>
    (user.username + ' ' + user.displayName).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(visibleUsers.length / 30)),
    current = Math.min(page, pages - 1),
    pageUsers = visibleUsers.slice(current * 30, (current + 1) * 30);
  useEffect(() => {
    const controller = new AbortController();
    setReady(false);
    setError(null);
    setCause(undefined);
    void Promise.all([
      api.users(),
      api.request<{ access: Library['access']; userIds: string[] }>(
        `libraries/${library.id}/configuration`,
        'GET',
        undefined,
        controller.signal,
      ),
    ])
      .then(([people, config]) => {
        if (!controller.signal.aborted) {
          setUsers(people.users);
          setSelected(config.userIds);
          setAccess(config.access);
          original.current = fingerprint(config.access, config.userIds);
          setReady(true);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setError({ kind: 'load', cause: error });
          setCause(error);
        }
      });
    return () => {
      controller.abort();
      pending.current?.abort();
    };
  }, [api, library.id, attempt]);
  const save = async () => {
    if (pending.current || !ready) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setError(null);
    try {
      await api.request(`libraries/${library.id}/access`, 'PUT', { access, userIds: selected }, controller.signal);
      if (!controller.signal.aborted) onSaved(access);
    } catch (error) {
      if (!controller.signal.aborted) setError({ kind: 'save', cause: error });
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  };
  const errorText = !error
    ? ''
    : error.kind === 'load'
      ? error.cause instanceof Error
        ? formatApiError(error.cause)
        : t('mediaAdmin.permissions.loadFailed')
      : error.cause instanceof ApiError && error.cause.kind === 'offline'
        ? t('mediaAdmin.permissions.offline')
        : error.cause instanceof ApiError && error.cause.code === 'ADMIN_REQUIRED'
          ? t('mediaAdmin.permissions.adminRequired')
          : error.cause instanceof Error
            ? formatApiError(error.cause)
            : t('mediaAdmin.permissions.saveFailed');
  return (
    <section className="media-permissions-page">
      <header className="media-settings-heading">
        <button
          className="media-back-button"
          data-media-back
          aria-label={t('mediaAdmin.pages.backToLibraries')}
          title={t('mediaAdmin.pages.backToLibraries')}
          disabled={saving}
          onClick={close}
        >
          <Icon name="chevron-left" size={20} />
        </button>
        <h1>{t('mediaAdmin.pages.permissionsTitle')}</h1>
      </header>
      {leaving && (
        <ConfirmSheet
          danger
          title={t('mediaAdmin.permissions.discardTitle')}
          text={t('mediaAdmin.permissions.discardText')}
          confirmText={t('mediaAdmin.create.discard')}
          cancelText={t('mediaAdmin.metadataPage.keepEditing')}
          onCancel={() => setLeaving(false)}
          onConfirm={() => {
            setLeaving(false);
            onCancel();
          }}
        />
      )}
      <form
        className="media-form media-permissions-form"
        aria-label={t('mediaAdmin.permissions.formLabel')}
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !saving) void save();
        }}
      >
        <div className="media-permissions-intro">
          <h2>{library.name}</h2>
          <p>{t('mediaAdmin.permissions.intro')}</p>
        </div>
        {errorText &&
          (ready ? (
            <div role="alert" className="media-error">
              {errorText}
            </div>
          ) : (
            <MediaScreenError
              fullPage
              error={cause}
              message={errorText}
              busy={false}
              onRetry={() => setAttempt((value) => value + 1)}
            />
          ))}
        {!ready && !errorText && (
          <MediaLoading layout="list" square count={4} label={t('mediaAdmin.permissions.loading')} />
        )}
        {ready && (
          <fieldset disabled={saving} className="media-permission-fields">
            <label>
              {t('mediaAdmin.create.access')}
              <MediaSelect
                aria-label={t('mediaAdmin.create.access')}
                value={access}
                onChange={(event) => setAccess(event.currentTarget.value as Library['access'])}
              >
                <option value="all">{t('mediaAdmin.create.accessAll')}</option>
                <option value="restricted">{t('mediaAdmin.permissions.restricted')}</option>
              </MediaSelect>
            </label>
            <p>
              {access === 'all'
                ? t('mediaAdmin.permissions.allNote')
                : selected.length
                  ? t('mediaAdmin.permissions.restrictedWithUsers')
                  : t('mediaAdmin.permissions.restrictedAdminOnly')}
            </p>
            <label className="media-user-search">
              <Icon name="search" size={16} />
              <input
                aria-label={t('mediaAdmin.permissions.findUser')}
                type="search"
                value={filter}
                placeholder={t('mediaAdmin.permissions.findUserPlaceholder')}
                onInput={(event) => {
                  setFilter(event.currentTarget.value);
                  setPage(0);
                }}
              />
            </label>
            <small>
              {t('mediaAdmin.permissions.selectionSummary', {
                selected:
                  access === 'all'
                    ? t('mediaAdmin.permissions.preselectedCount', { count: selected.length })
                    : t('mediaAdmin.permissions.selectedCount', { count: selected.length }),
                visible: filter.trim()
                  ? t('mediaAdmin.permissions.foundCount', { count: visibleUsers.length })
                  : t('mediaAdmin.permissions.totalCount', { count: visibleUsers.length }),
              })}
            </small>
            <div className="media-permission-users" ref={userList}>
              {pageUsers.map((user) => (
                <label className="media-user-option" key={user.id}>
                  <input
                    type="checkbox"
                    checked={user.role === 'admin' || selected.includes(user.id)}
                    disabled={user.role === 'admin' || (user.disabled && !selected.includes(user.id))}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setSelected((current) =>
                        checked ? [...new Set([...current, user.id])] : current.filter((id) => id !== user.id),
                      );
                    }}
                  />
                  <span>
                    {user.displayName || user.username}
                    <small>
                      @{user.username}
                      {user.disabled ? t('mediaAdmin.permissions.userDisabled') : ''}
                      {user.role === 'admin'
                        ? t('mediaAdmin.permissions.userAdmin')
                        : t('mediaAdmin.permissions.userMember')}
                    </small>
                  </span>
                </label>
              ))}
              {!visibleUsers.length && (
                <p role="status">
                  {filter.trim() ? t('mediaAdmin.permissions.noMatch') : t('mediaAdmin.permissions.noUsers')}
                </p>
              )}
            </div>
            {pages > 1 && (
              <nav className="media-toolbar media-permission-pagination" aria-label={t('mediaAdmin.permissions.pages')}>
                <button type="button" disabled={saving || current === 0} onClick={() => changePage(current - 1)}>
                  {t('mediaAdmin.order.previous')}
                </button>
                <span>
                  {current + 1} / {pages}
                </span>
                <button type="button" disabled={saving || current + 1 >= pages} onClick={() => changePage(current + 1)}>
                  {t('mediaAdmin.order.next')}
                </button>
              </nav>
            )}
            <small>{t('mediaAdmin.permissions.footerNote')}</small>
          </fieldset>
        )}
        {ready && (
          <div className="media-toolbar media-form-footer">
            <button type="button" disabled={saving} onClick={close}>
              {t('common.action.cancel')}
            </button>
            <button className="media-primary" type="submit" disabled={saving}>
              {saving ? t('mediaAdmin.libraryEditor.saving') : t('mediaAdmin.permissions.save')}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
