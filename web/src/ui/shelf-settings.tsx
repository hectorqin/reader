/**
 * The shelf's own settings.
 *
 * On the shelf, a sheet rather than a route (a shortcut to the 书架 section of
 * 我的 › 偏好设置, which shows the same fields); and a separate file rather than more rows in the
 * reader's panel — because the two answer different questions. The reader panel
 * is about the *page*: type size, line height, the engine that reads it aloud.
 * This one is about the *grid*: how many covers fit, what each cover shows, and
 * what order they are in.
 *
 * Keeping them apart is not tidiness. A reader who wants bigger covers should not
 * have to open a panel full of typography settings to find it, and the reader's
 * panel is already four sections long.
 *
 * The panel is a component now, drawn from the settings object it is handed. The
 * previous version built it once in the constructor and then mutated it in place
 * (it had to, to avoid replacing the button under the reader's finger) — which
 * meant the control that was *not* pressed never learned that its value had
 * changed somewhere else. Here every control is rendered from `settings`, so a
 * patch from anywhere redraws all of them, and pressing a button no longer
 * replaces it under the finger because React diffs the text of the node that is
 * already there.
 */

import type { AppSettings } from '../store/settings.ts';
import { t, useI18n } from '../shared/i18n/index.ts';
import { Button, SectionTitle, Segmented, SwitchRow } from './toolkit.tsx';
import { Sheet } from './sheet.tsx';
import type { JSX } from 'react';

/** Read through getters, so each use is worded in the current language. */
export const DENSITY_LABELS: Readonly<Record<AppSettings['shelfDensity'], string>> = {
  get compact() {
    return t('shelf.density.compact');
  },
  get cozy() {
    return t('shelf.density.standard');
  },
  get comfortable() {
    return t('shelf.density.comfortable');
  },
};

/**
 * The sort choices, shared with the shelf's own toolbar.
 *
 * Exported rather than duplicated because the two *are* one list: the sheet picks
 * the default and the chips pick this session's, and a value that exists in one
 * and not the other is a setting the reader can store but never select. The order
 * is the shelf's, so the two controls read the same way round.
 */
export const SHELF_SORTS: ReadonlyArray<{ readonly value: AppSettings['shelfSort']; readonly label: string }> = (
  ['recent', 'added', 'title', 'author'] as const
).map((value) => ({
  value,
  // A getter, so a switch of language re-words the list without rebuilding it.
  get label() {
    return t(`shelf.sort.${value}`);
  },
}));

export interface ShelfSettingsOptions {
  settings: AppSettings;
  onPatch(patch: Partial<AppSettings>): void;
  onClose(): void;
  onOpenExternalReader(): void;
}

/**
 * The shelf's controls themselves, without a container: the shelf's gear opens them
 * in a sheet, and 我的 › 偏好设置 shows them as its 书架 section. One component, so
 * the two can never offer different choices.
 */
export function ShelfSettingsFields({
  settings,
  onPatch,
}: Pick<ShelfSettingsOptions, 'settings' | 'onPatch'>): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <SectionTitle>{t('shelf.settings.coverSize')}</SectionTitle>
      <Segmented
        label={t('shelf.settings.coverSize')}
        options={[
          { value: 'compact', label: DENSITY_LABELS.compact },
          { value: 'cozy', label: DENSITY_LABELS.cozy },
          { value: 'comfortable', label: DENSITY_LABELS.comfortable },
        ]}
        value={settings.shelfDensity}
        onChange={(value) => onPatch({ shelfDensity: value })}
      />

      <SectionTitle>{t('shelf.settings.display')}</SectionTitle>
      <SwitchRow
        label={t('shelf.settings.showAuthor')}
        hint={t('shelf.settings.showAuthorHint')}
        checked={settings.shelfShowAuthor}
        onChange={(checked) => onPatch({ shelfShowAuthor: checked })}
      />
      <SwitchRow
        label={t('shelf.settings.showProgress')}
        hint={t('shelf.settings.showProgressHint')}
        checked={settings.shelfShowProgress}
        onChange={(checked) => onPatch({ shelfShowProgress: checked })}
      />

      <SectionTitle>{t('shelf.settings.defaultSort')}</SectionTitle>
      <div className="notice">{t('shelf.settings.sortNote')}</div>
      <Segmented
        label={t('shelf.settings.defaultSort')}
        options={SHELF_SORTS.map(({ value, label }) => ({ value, label }))}
        value={settings.shelfSort}
        onChange={(value) => onPatch({ shelfSort: value })}
      />
    </>
  );
}

export function ShelfSettingsSheet({
  settings,
  onPatch,
  onClose,
  onOpenExternalReader,
}: ShelfSettingsOptions): JSX.Element {
  const { t } = useI18n();
  return (
    <Sheet className="shelf-settings" title={t('shelf.settings.title')} onClose={onClose}>
      <ShelfSettingsFields settings={settings} onPatch={onPatch} />
      <SectionTitle>{t('shelf.settings.externalReader')}</SectionTitle>
      <div className="notice">{t('settings.opds.hint')}</div>
      <Button onClick={onOpenExternalReader}>{t('settings.opds.title')}</Button>
    </Sheet>
  );
}
