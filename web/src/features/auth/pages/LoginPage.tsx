import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { InstanceInfo } from '../../../api/types.ts';
import { ApiError } from '../../../api/errors.ts';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { validServerUrl } from '../../../app/runtime.ts';
import { Icon } from '../../../ui/toolkit.tsx';
import { loginThemeScope, ThemeController } from '../../../shared/theme/theme.ts';
import { useI18n, type MessageKey } from '../../../shared/i18n/index.ts';
import { LocalePicker } from '../../../ui/locale-picker.tsx';

type PlainKey = Exclude<
  Extract<MessageKey, `auth.${string}`>,
  'auth.notice.registrationOpen' | 'auth.connection.apiVersion'
>;
/**
 * A notice or error is kept as what to say, not the words, so switching the language
 * on this page rewrites the one already shown. `text` is a server's own message.
 */
type Line = { key: PlainKey } | { key: 'auth.notice.registrationOpen'; count: number } | { text: string } | null;

export function LoginPage() {
  const runtime = useRuntime();
  const { t } = useI18n();
  const say = (line: Line): string =>
    !line
      ? ''
      : 'text' in line
        ? line.text
        : line.key === 'auth.notice.registrationOpen'
          ? t(line.key, { count: line.count })
          : t(line.key);
  const [serverUrl, setServerUrl] = useState(runtime.api.baseUrl);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [registering, setRegistering] = useState(false);
  const [instance, setInstance] = useState<InstanceInfo | null>(null);
  const [probing, setProbing] = useState(false);
  const [notice, setNotice] = useState<Line>(null);
  const [error, setError] = useState<Line>(null);
  const [busy, setBusy] = useState(false);
  const probe = useRef<ReturnType<typeof setTimeout> | null>(null);
  const probeGeneration = useRef(0);
  const themeServer = validServerUrl(serverUrl) || runtime.api.baseUrl;
  useLayoutEffect(() => {
    const theme = new ThemeController(loginThemeScope(themeServer));
    return () => theme.dispose();
  }, [themeServer]);
  useEffect(() => {
    const value = serverUrl.trim();
    probeGeneration.current += 1;
    if (probe.current) clearTimeout(probe.current);
    if (!value) {
      setInstance(null);
      setNotice({ key: 'auth.notice.enterServer' });
      return;
    }
    if (!validServerUrl(value)) {
      setInstance(null);
      setNotice({ key: 'auth.notice.badServer' });
      return;
    }
    probe.current = setTimeout(() => {
      void probeServer(value);
    }, 350);
    return () => {
      if (probe.current) clearTimeout(probe.current);
    };
  }, [serverUrl]);
  const probeServer = async (value: string) => {
    const generation = ++probeGeneration.current;
    setProbing(true);
    runtime.api.setBaseUrl(value);
    try {
      const result = await runtime.api.instance();
      if (generation !== probeGeneration.current) return;
      setInstance(result);
      if (result.userCount === 0) {
        setRegistering(true);
        setNotice({ key: 'auth.notice.firstUser' });
      } else if (result.registrationOpen)
        setNotice(
          result.invitationRequired
            ? { key: 'auth.notice.inviteRequired' }
            : { key: 'auth.notice.registrationOpen', count: result.userCount },
        );
      else {
        setRegistering(false);
        setNotice({ key: 'auth.notice.registrationClosed' });
      }
    } catch (reason) {
      if (generation !== probeGeneration.current) return;
      setInstance(null);
      setNotice(
        reason instanceof ApiError && reason.isConnectivity
          ? { key: 'auth.notice.unreachable' }
          : { key: 'auth.notice.unreadable' },
      );
    } finally {
      if (generation === probeGeneration.current) setProbing(false);
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const url = validServerUrl(serverUrl);
    const name = username.trim();
    if (!url || !name || !password) {
      setError({ key: 'auth.error.incomplete' });
      return;
    }
    if (password.length < 8) {
      setError({ key: 'auth.error.passwordTooShort' });
      return;
    }
    if (registering && instance && !instance.registrationOpen) {
      setError({ key: 'auth.error.registrationClosed' });
      return;
    }
    setBusy(true);
    setError(null);
    runtime.api.setBaseUrl(url);
    try {
      if (registering)
        await runtime.api.register(name, password, displayName.trim() || undefined, inviteCode.trim() || undefined);
      else await runtime.api.login(name, password);
      await runtime.settings.setServerUrl(url);
      await runtime.authenticated();
    } catch (reason) {
      setError(
        reason instanceof ApiError
          ? reason.isConnectivity
            ? { key: 'auth.error.offline' }
            : reason.code === 'REGISTRATION_DISABLED'
              ? { key: 'auth.error.registrationDisabled' }
              : reason.code === 'INVITE_REQUIRED' || reason.code === 'INVALID_INVITE'
                ? { key: 'auth.error.invite' }
                : reason.code === 'PASSWORD_TOO_SHORT'
                  ? { key: 'auth.error.passwordTooShort' }
                  : reason.isAuthFailure
                    ? { key: 'auth.error.credentials' }
                    : { text: reason.message }
          : reason instanceof Error
            ? { text: reason.message }
            : { key: 'auth.error.failed' },
      );
    } finally {
      setBusy(false);
    }
  };
  const canRegister = !!instance?.registrationOpen;
  return (
    <div className="login-screen">
      <form className="centered-form login-card" onSubmit={submit}>
        <LocalePicker className="login-locale" label={t('auth.locale.label')} />
        <header className="login-heading">
          <div className="login-brand">reader</div>
          <p>{t('auth.tagline')}</p>
        </header>
        <details className="login-connection">
          <summary>
            {t('auth.connection.title')}
            <span>{t('auth.connection.hint')}</span>
          </summary>
          <div className="field">
            <label htmlFor="login-server">
              {t('auth.connection.server')} <em>*</em>
            </label>
            <div className="login-server-input">
              <input
                id="login-server"
                type="url"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.currentTarget.value)}
                placeholder="http://127.0.0.1:5888"
                required
              />
              {probing ? (
                <span
                  className="login-server-status is-probing"
                  role="status"
                  aria-label={t('auth.connection.probing')}
                >
                  …
                </span>
              ) : instance ? (
                <span className="login-server-status" role="img" aria-label={t('auth.connection.connected')}>
                  <Icon name="check" />
                </span>
              ) : null}
            </div>
            <div className="login-server-meta">
              <span>{instance?.name || t('auth.connection.none')}</span>
              {instance && <span>{t('auth.connection.apiVersion', { version: instance.apiVersion })}</span>}
            </div>
          </div>
        </details>
        <div className="field">
          <label htmlFor="login-username">
            {t('auth.field.username')} <em>*</em>
          </label>
          <input
            id="login-username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.currentTarget.value)}
            required
          />
        </div>
        {registering && (
          <div className="field">
            <label htmlFor="login-display-name">{t('auth.field.displayName')}</label>
            <input
              id="login-display-name"
              value={displayName}
              onChange={(event) => setDisplayName(event.currentTarget.value)}
            />
          </div>
        )}
        {registering && instance?.invitationRequired && (
          <div className="field">
            <label htmlFor="login-invite">
              {t('auth.field.invite')} <em>*</em>
            </label>
            <input
              id="login-invite"
              value={inviteCode}
              onChange={(event) => setInviteCode(event.currentTarget.value)}
              required
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="login-password">
            {t('auth.field.password')} <em>*</em>
          </label>
          <div className="login-password-input">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={registering ? 'new-password' : 'current-password'}
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              required
            />
            <button
              type="button"
              className="login-password-toggle"
              aria-label={showPassword ? t('auth.password.hide') : t('auth.password.show')}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <Icon name="eye-off" size={18} /> : <Icon name="eye" size={18} />}
            </button>
          </div>
        </div>
        {registering && <p className="login-register-hint">{t('auth.registerHint')}</p>}
        {notice && (
          <div className={'login-notice' + (instance ? '' : ' is-warning')} role="status">
            {say(notice)}
          </div>
        )}
        {error && (
          <div className="login-notice is-error" role="alert">
            {say(error)}
          </div>
        )}
        <button className="button primary login-submit" type="submit" disabled={!validServerUrl(serverUrl) || busy}>
          {busy ? t('auth.submit.busy') : registering ? t('auth.submit.register') : t('auth.submit.login')}
        </button>
        <p className="login-session-hint">{t('auth.sessionHint')}</p>
        {(canRegister || registering) && (
          <div className="login-switch">
            <span>{registering ? t('auth.switch.hasAccount') : t('auth.switch.noAccount')}</span>
            <button type="button" disabled={busy} onClick={() => setRegistering((value) => !value)}>
              {registering ? t('auth.switch.toLogin') : t('auth.switch.toRegister')}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
