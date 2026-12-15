import { Navigate } from 'react-router-dom';
import { MediaPageFrame } from '../../media/components/MediaPageFrame.tsx';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useAuthStore } from '../../../shared/stores/auth.store.ts';
import { RegistrationManagement, UserManagement } from '../../../ui/system-settings.tsx';
import { BusinessSettings } from '../../../ui/business-settings.tsx';
import type { ReactNode } from 'react';
import { useMediaEnabled } from '../../../shared/stores/features.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/**
 * 我的 › 管理: one page per job (用户管理, 注册与邀请, 服务配置), like 媒体库 and
 * 扫描与刮削 beside them. Lazily loaded (app/router/lazy-pages.tsx). A member who
 * follows an old link lands back on 我的; the server checks the role regardless.
 */
function AdminFrame({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useI18n();
  const role = useAuthStore((state) => (state.verifiedUser ?? state.session?.user)?.role);
  if (role !== 'admin') return <Navigate to="/me" replace />;
  return (
    <MediaPageFrame
      className="media-secondary-page admin-page"
      title={title}
      backTo="/me"
      backLabel={t('settings.backToMe')}
    >
      {children}
    </MediaPageFrame>
  );
}

export function AdminUsersPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  return (
    <AdminFrame title={t('nav.title.adminUsers')}>
      <UserManagement api={runtime.api} onSaved={() => void runtime.refreshCapabilities().catch(() => undefined)} />
    </AdminFrame>
  );
}

export function AdminRegistrationPage() {
  const { t } = useI18n();
  const { api } = useRuntime();
  return (
    <AdminFrame title={t('nav.title.adminRegistration')}>
      <RegistrationManagement api={api} />
    </AdminFrame>
  );
}

export function AdminServicesPage() {
  const { t } = useI18n();
  const runtime = useRuntime();
  const media = useMediaEnabled();
  const state = useAuthStore((store) => (store.verifiedUser ?? store.session?.user)?.mediaState);
  return (
    <AdminFrame title={t('nav.title.adminServices')}>
      <div className="user-management">
        <BusinessSettings
          api={runtime.api}
          showMedia={media}
          modulesStatus={
            <p role="status">
              {t('admin.media.status', { state: state ? t(`admin.media.${state}`) : t('admin.media.unknown') })}
            </p>
          }
          onSaved={() => void runtime.refreshCapabilities().catch(() => undefined)}
        />
      </div>
    </AdminFrame>
  );
}
