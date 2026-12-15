import { useI18n, type LocalePreference } from '../shared/i18n/index.ts';

const CHOICES: readonly LocalePreference[] = ['auto', 'zh-CN', 'en'];

/**
 * 跟随系统 / 简体中文 / English: the interface language for this device, applied the
 * moment it is chosen. Language names stay in their own language in every dictionary.
 */
export function LocalePicker({ className, label }: { className: string; label: string }) {
  const { t, preference, setPreference } = useI18n();
  return (
    <div className={className} role="group" aria-label={label}>
      {CHOICES.map((choice) => (
        <button
          type="button"
          key={choice}
          lang={choice === 'auto' ? undefined : choice}
          aria-pressed={preference === choice}
          onClick={() => void setPreference(choice)}
        >
          {t(`common.locale.${choice}`)}
        </button>
      ))}
    </div>
  );
}
