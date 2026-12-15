import '../styles/pwa.css';
import { t } from '../shared/i18n/index.ts';

/** Native shells and development builds keep their existing loading lifecycle. */
export function registerPwa(): void {
  if (
    !import.meta.env.PROD ||
    window.ReaderAndroid ||
    !window.isSecureContext ||
    !['http:', 'https:'].includes(location.protocol) ||
    !('serviceWorker' in navigator)
  )
    return;

  const register = () => {
    const base = new URL(import.meta.env.BASE_URL, document.baseURI);
    void navigator.serviceWorker
      .register(new URL('sw.js', base), {
        scope: base.pathname,
        updateViaCache: 'none',
      })
      .then((registration) => watchPwaUpdates(registration))
      .catch((error: unknown) => {
        // PWA availability must not prevent ordinary online reading.
        console.warn(t('common.update.registerFailed'), error);
      });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

/** Keep activation opt-in, including when another tab activates the new worker. */
export function watchPwaUpdates(
  registration: ServiceWorkerRegistration,
  save: () => Promise<void> = async () => {
    await window.__readerFlush?.();
  },
  reload: () => void = () => location.reload(),
): () => void {
  const banner = document.createElement('aside');
  banner.className = 'pwa-update';
  banner.setAttribute('aria-label', t('common.update.label'));
  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  message.textContent = t('common.update.ready');
  const button = document.createElement('button');
  button.className = 'button primary';
  button.type = 'button';
  button.textContent = t('common.update.now');
  banner.append(message, button);
  let updating = false;
  let changed = false;
  let reloaded = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let installing: ServiceWorker | null = null;
  const show = () => {
    if (registration.waiting && navigator.serviceWorker.controller && !banner.isConnected) document.body.append(banner);
  };
  const finish = () => {
    if (reloaded) return;
    reloaded = true;
    clearTimeout(timeout);
    reload();
  };
  const failed = () => {
    clearTimeout(timeout);
    updating = false;
    button.disabled = false;
    button.textContent = t('common.update.retry');
    message.textContent = t('common.update.failed');
  };
  const onControllerChange = () => {
    // First installation only claims the page; it is not an update.
    changed = true;
    if (updating) finish();
    else if (banner.isConnected) message.textContent = t('common.update.activated');
  };
  button.addEventListener('click', () => {
    if (updating) return;
    button.disabled = true;
    message.textContent = t('common.update.saving');
    void (async () => {
      try {
        await save();
        updating = true;
        message.textContent = t('common.update.updating');
        if (changed || !registration.waiting) {
          finish();
          return;
        }
        timeout = setTimeout(failed, 15_000);
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        failed();
      }
    })();
  });
  const onStateChange = () => show();
  const onUpdateFound = () => {
    installing?.removeEventListener('statechange', onStateChange);
    installing = registration.installing;
    installing?.addEventListener('statechange', onStateChange);
    show();
  };
  const check = () => {
    if (document.visibilityState !== 'visible') return;
    show();
    void registration.update().catch(() => {
      /* Offline: try again on return. */
    });
  };
  // Only changes after initial control represent upgrades of an existing page.
  let controlled = !!navigator.serviceWorker.controller;
  const controllerChange = () => {
    if (controlled) onControllerChange();
    controlled = true;
  };
  navigator.serviceWorker.addEventListener('controllerchange', controllerChange);
  registration.addEventListener('updatefound', onUpdateFound);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
  const interval = setInterval(check, 60 * 60 * 1000);
  onUpdateFound();
  return () => {
    clearTimeout(timeout);
    clearInterval(interval);
    banner.remove();
    installing?.removeEventListener('statechange', onStateChange);
    registration.removeEventListener('updatefound', onUpdateFound);
    navigator.serviceWorker.removeEventListener('controllerchange', controllerChange);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('online', check);
  };
}
