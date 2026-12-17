import { Icon } from '../../../ui/icon.tsx';
import { useRef } from 'react';
import { notify } from '../../../ui/notifications.ts';
import {
  appThemes,
  paperIds,
  readerPapers,
  resolveAppTheme,
  resolveReadingTheme,
  saveThemePreference,
  themes,
  type AppThemeId,
  type ReaderPaper,
  type ThemeId,
  type ThemeMode,
  type ThemePreference,
} from '../../../shared/theme/theme.ts';
import { useThemeState } from '../../../shared/theme/use-theme.ts';
import { useSettingsStore } from '../../../shared/stores/settings.store.ts';
import type { AppSettings } from '../../../store/settings.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** Both halves of a theme, light on the left and dark on the right, in its own colours. */
function ThemePreview({ id }: { id: ThemeId }) {
  return (
    <span className="theme-preview" aria-hidden="true">
      {(['light', 'dark'] as const).map((mode) => {
        const t = themes[id][mode];
        return (
          <span key={mode} style={{ background: t.bg }}>
            <i className="theme-preview-title" style={{ background: t.ink }} />
            <span className="theme-preview-chips">
              <i style={{ background: t.brand }} />
              <i style={{ background: t.brandSoft }} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

function ThemeCard({
  id,
  label,
  note,
  pressed,
  onClick,
}: {
  id: ThemeId;
  label: string;
  note: string;
  pressed: boolean;
  onClick(): void;
}) {
  return (
    <button type="button" className="theme-card" aria-label={label} aria-pressed={pressed} onClick={onClick}>
      <ThemePreview id={id} />
      <span className="theme-card-label">
        <strong>{label}</strong>
        {pressed && <Icon name="check" size={18} />}
      </span>
      <small>{note}</small>
    </button>
  );
}

function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
  labelPrefix = '',
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange(value: T): void;
  labelPrefix?: string;
}) {
  return (
    <div className="theme-chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          aria-label={labelPrefix ? labelPrefix + ' ' + option.label : undefined}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * 外观与主题 (V3.1): the app theme (暖陶, 雾蓝, 青绿), its light/dark mode or the
 * follow-system pair, and the reading theme (跟随应用 or the reading-only 黑白灰).
 */
/**
 * The reading paper: the page's own colours, a per-device reader setting (the same
 * one as the reader's 外观 sheet), shown here so the whole look is set in one place.
 */
function ReadingPapers({
  themeId,
  settings,
  onChange,
}: {
  themeId: ThemeId;
  settings: Pick<AppSettings, 'paper' | 'paperFollowsDark'>;
  onChange(patch: Partial<AppSettings>): void;
}) {
  const { t } = useI18n();
  const themed = themes[themeId].light;
  const options: Array<{ value: ReaderPaper; label: string; bg: string; ink: string }> = [
    { value: 'theme', label: t('media.theme.followTheme'), bg: themed.bg, ink: themed.ink },
    ...paperIds.map((id) => ({
      value: id,
      label: readerPapers[id].name,
      bg: readerPapers[id].bg,
      ink: readerPapers[id].ink,
    })),
  ];
  const lightPaper = settings.paper !== 'theme' && !readerPapers[settings.paper].dark;
  return (
    <>
      <div className="theme-papers" role="group" aria-label={t('media.theme.readingPaper')}>
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            aria-label={option.label}
            aria-pressed={settings.paper === option.value}
            onClick={() => onChange({ paper: option.value })}
          >
            <span aria-hidden="true" style={{ background: option.bg, color: option.ink }}>
              Aa
            </span>
            {option.label}
          </button>
        ))}
      </div>
      {lightPaper && (
        <div className="theme-settings-card theme-paper-follow">
          <button
            type="button"
            className="theme-follow"
            aria-label={t('media.theme.paperFollowDark')}
            aria-pressed={settings.paperFollowsDark}
            onClick={() => onChange({ paperFollowsDark: !settings.paperFollowsDark })}
          >
            <span className="theme-follow-text">
              <strong>{t('media.theme.paperFollowDark')}</strong>
              <small>{t('media.theme.paperFollowDarkHint')}</small>
            </span>
            <span className="theme-switch" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}

export function MediaThemeSettings({
  scope,
  onReaderSettings,
}: {
  scope: string;
  onReaderSettings?: (patch: Partial<AppSettings>) => void;
}) {
  const { t } = useI18n();
  // Computed on render so theme names (which read the live locale) update on a language switch.
  const themeOptions = appThemes.map((theme) => ({ value: theme.id as AppThemeId, label: theme.name }));
  const modeOptions: readonly { value: ThemeMode; label: string }[] = [
    { value: 'light', label: t('common.theme.light') },
    { value: 'dark', label: t('common.theme.dark') },
  ];
  const { preference, systemDark } = useThemeState(scope);
  const paper = useSettingsStore((state) => state.settings.paper);
  const paperFollowsDark = useSettingsStore((state) => state.settings.paperFollowsDark);
  // One notice for the panel: a run of taps updates it in place instead of stacking (ui.md §3.6).
  const notice = useRef(Symbol('theme-notice'));
  const report = (message: string, kind: 'success' | 'error') => notify(message, { kind }, notice.current);
  const following = preference.mode === 'system';
  const resolved = resolveAppTheme(preference, systemDark);
  function save(patch: Partial<ThemePreference>) {
    try {
      saveThemePreference(scope, patch);
      report(t('media.theme.saved'), 'success');
    } catch (cause) {
      report(cause instanceof Error ? cause.message : t('media.theme.saveFailed'), 'error');
    }
  }
  // Leaving follow-system keeps what is on screen now, so the switch never makes the page jump.
  const toggleFollow = () => save(following ? { mode: resolved.mode, theme: resolved.theme } : { mode: 'system' });
  const chooseTheme = (id: AppThemeId) =>
    save(following ? { theme: id, system: { light: id, dark: id } } : { theme: id });
  const themePressed = (id: AppThemeId) =>
    following ? preference.system.light === id && preference.system.dark === id : preference.theme === id;
  return (
    <section className="theme-settings">
      <div className="theme-settings-card">
        <button
          type="button"
          className="theme-follow"
          aria-label={t('common.theme.system')}
          aria-pressed={following}
          onClick={toggleFollow}
        >
          <span className="theme-follow-icon" aria-hidden="true">
            <Icon name="appearance" size={20} />
          </span>
          <span className="theme-follow-text">
            <strong>{t('common.theme.system')}</strong>
            <small>{t('media.theme.followSystemHint')}</small>
          </span>
          <span className="theme-switch" aria-hidden="true" />
        </button>
        {following ? (
          <>
            <div className="theme-settings-row">
              <span>{t('media.theme.lightUse')}</span>
              <Chips
                label={t('media.theme.lightThemeAria')}
                labelPrefix={t('media.theme.lightUse')}
                options={themeOptions}
                value={preference.system.light}
                onChange={(light) => save({ system: { ...preference.system, light } })}
              />
            </div>
            <div className="theme-settings-row">
              <span>{t('media.theme.darkUse')}</span>
              <Chips
                label={t('media.theme.darkThemeAria')}
                labelPrefix={t('media.theme.darkUse')}
                options={themeOptions}
                value={preference.system.dark}
                onChange={(dark) => save({ system: { ...preference.system, dark } })}
              />
            </div>
          </>
        ) : (
          <div className="theme-settings-row">
            <span>{t('media.theme.appearanceMode')}</span>
            <Chips
              label={t('media.theme.appearanceMode')}
              options={modeOptions}
              value={resolved.mode}
              onChange={(mode) => save({ mode })}
            />
          </div>
        )}
      </div>

      <h2>{t('media.theme.appTheme')}</h2>
      <div className="theme-grid" role="group" aria-label={t('media.theme.appTheme')}>
        {appThemes.map((theme) => (
          <ThemeCard
            key={theme.id}
            id={theme.id}
            label={theme.name}
            note={t('media.theme.lightAndDark')}
            pressed={themePressed(theme.id)}
            onClick={() => chooseTheme(theme.id)}
          />
        ))}
      </div>

      <h2>{t('media.theme.readingTheme')}</h2>
      <div className="theme-grid" role="group" aria-label={t('media.theme.readingTheme')}>
        <ThemeCard
          id={resolved.theme}
          label={t('media.theme.followApp')}
          note={t('media.theme.matchApp', { theme: themes[resolved.theme].name })}
          pressed={preference.reading === 'app'}
          onClick={() => save({ reading: 'app' })}
        />
        <ThemeCard
          id="gray"
          label={themes.gray.name}
          note={t('media.theme.readingOnlyNote')}
          pressed={preference.reading === 'gray'}
          onClick={() => save({ reading: 'gray' })}
        />
      </div>
      <p className="theme-settings-note">{t('media.theme.readingThemeNote')}</p>

      {onReaderSettings && (
        <>
          <h2>{t('media.theme.readingPaper')}</h2>
          <ReadingPapers
            themeId={resolveReadingTheme(preference, systemDark).theme}
            settings={{ paper, paperFollowsDark }}
            onChange={(patch) => {
              onReaderSettings(patch);
              report(t('media.theme.saved'), 'success');
            }}
          />
          <p className="theme-settings-note">{t('media.theme.paperNote')}</p>
        </>
      )}
    </section>
  );
}
