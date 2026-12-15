import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MediaPageFrame } from '../../media/components/MediaPageFrame.tsx';
import { MediaThemeSettings } from '../../media/components/theme-settings.tsx';
import { MediaBrowseSettings } from '../../media/components/settings.tsx';
import { PlaybackSettings } from '../../media/components/playback-settings.tsx';
import { useRuntime } from '../../../app/providers/runtime-context.tsx';
import { useSettingsStore } from '../../../shared/stores/settings.store.ts';
import { ShelfSettingsFields } from '../../../ui/shelf-settings.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { playerPath } from '../../media/stores/playback.store.ts';
import '../styles/mine.css';
import { useMediaEnabled } from '../../../shared/stores/features.ts';
import { useI18n } from '../../../shared/i18n/index.ts';
import { LocalePicker } from '../../../ui/locale-picker.tsx';

/** 界面语言: the first thing on the appearance tab, per device like the rest of it. */
function LanguageSettings() {
  const { t, tParts, locale, preference } = useI18n();
  return (
    <section className="language-settings" aria-labelledby="settings-language-title">
      <div className="theme-settings-card">
        <div className="theme-settings-row">
          <span id="settings-language-title">{t('settings.language.title')}</span>
          <LocalePicker className="theme-chips" label={t('settings.language.title')} />
        </div>
      </div>
      <p className="settings-note">
        {preference === 'auto'
          ? tParts('settings.language.autoResolved', { language: <strong>{t(`common.locale.${locale}`)}</strong> })
          : t('settings.language.note')}
      </p>
    </section>
  );
}

export const SETTINGS_SECTIONS = [{ id: 'theme' }, { id: 'shelf' }, { id: 'browse' }, { id: 'playback' }] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];

function isSection(value: string | null | undefined): value is SettingsSection {
  return SETTINGS_SECTIONS.some((section) => section.id === value);
}

/**
 * 偏好设置 (/me/settings): every personal preference in one place — how the app looks,
 * the shelf, media browsing, playback — so none of them is a sheet in one place and
 * a page in another. The four kinds are tabs: one panel shows at a time, chosen by
 * `?section=` (外观与主题 when absent), which is also how old links (/me/theme,
 * /me/browse, …) land. Switching replaces the entry, so back still leaves for 我的.
 * Every control applies the moment it changes; there is no save button.
 *
 * The shelf's gear still opens the 书架 fields in a sheet: a shortcut to this tab,
 * not a second setting.
 */
export function SettingsPage() {
  const { t } = useI18n();
  const media = useMediaEnabled();
  const sections = SETTINGS_SECTIONS.filter((section) => media || section.id === 'theme' || section.id === 'shelf');
  const runtime = useRuntime();
  const navigate = useNavigate();
  const settings = useSettingsStore((state) => state.settings);
  const scope = runtime.mediaApi.preferenceScope();
  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const active: SettingsSection =
    isSection(requested) && sections.some((section) => section.id === requested) ? requested : 'theme';
  const select = (id: SettingsSection, focus = false) => {
    setParams(id === 'theme' ? {} : { section: id }, { replace: true });
    if (focus) document.getElementById(`settings-tab-${id}`)?.focus();
  };
  const patch = (value: Parameters<typeof runtime.updateSettings>[0]) => {
    void runtime.updateSettings(value);
  };

  return (
    <MediaPageFrame
      className="media-secondary-page settings-page"
      title={t('nav.title.settings')}
      backTo="/me"
      backLabel={t('settings.backToMe')}
    >
      <div className="settings-body">
        <div className="settings-tabs" role="tablist" aria-label={t('settings.tabs')}>
          {sections.map((section, index) => (
            <button
              type="button"
              role="tab"
              key={section.id}
              id={`settings-tab-${section.id}`}
              aria-selected={active === section.id}
              aria-controls="settings-panel"
              tabIndex={active === section.id ? 0 : -1}
              onClick={() => select(section.id)}
              onKeyDown={(event) => {
                // Arrow keys move between tabs, one tab stop for the row (WAI-ARIA tabs).
                const last = sections.length - 1;
                const target =
                  event.key === 'ArrowRight'
                    ? index === last
                      ? 0
                      : index + 1
                    : event.key === 'ArrowLeft'
                      ? index === 0
                        ? last
                        : index - 1
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? last
                          : -1;
                if (target < 0) return;
                event.preventDefault();
                select(sections[target]!.id, true);
              }}
            >
              {t(`settings.section.${section.id}`)}
            </button>
          ))}
        </div>

        <section
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={`settings-tab-${active}`}
          className={
            'settings-section' +
            (active === 'shelf'
              ? ' shelf-settings'
              : active === 'browse' || active === 'playback'
                ? ' media-settings'
                : '')
          }
        >
          {active === 'theme' && (
            <>
              <LanguageSettings />
              <MediaThemeSettings scope={scope} onReaderSettings={patch} />
            </>
          )}
          {active === 'shelf' && (
            <>
              <ShelfSettingsFields settings={settings} onPatch={patch} />
              <Link className="settings-link" to="/me/opds" state={{ returnTo: '/me/settings?section=shelf' }}>
                <span>
                  <strong>{t('settings.opds.title')}</strong>
                  <small>{t('settings.opds.hint')}</small>
                </span>
                <Icon name="chevron-right" size={16} />
              </Link>
            </>
          )}
          {active === 'browse' && (
            <>
              <p className="settings-note">{t('settings.browse.note')}</p>
              <MediaBrowseSettings scope={scope} />
            </>
          )}
          {active === 'playback' && (
            <PlaybackSettings
              scope={scope}
              player={runtime.player}
              onPlayback={() => navigate(playerPath(runtime.playback.snapshot()))}
            />
          )}
        </section>
      </div>
    </MediaPageFrame>
  );
}

/**
 * Old addresses of the preference panels: /me/theme, /me/browse, /me/playback (and
 * /me/shelf), and the older media settings home /media/:channel/settings[/:panel].
 * Each lands on its section of 偏好设置; 账号与连接 kept its own page.
 */
export function LegacySettingsRedirect() {
  const { panel } = useParams();
  if (panel === undefined) return <Navigate to="/me/settings" replace />;
  if (panel === 'account') return <Navigate to="/me/account" replace />;
  return <Navigate to={isSection(panel) ? `/me/settings?section=${panel}` : '/me'} replace />;
}
