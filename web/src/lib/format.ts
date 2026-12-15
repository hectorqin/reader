/** Display formatting shared by screens. */
import { formatDate as formatCalendarDate, getLocale, t } from '../shared/i18n/index.ts';

/**
 * A relative time for recent moments, a calendar date after a week: `2026-03-08`
 * in Chinese, the locale's medium date (`Mar 8, 2026`) otherwise.
 */
export function formatDate(ms: number): string {
  if (!ms) return '';
  const date = new Date(ms);
  const diff = Date.now() - ms;
  if (diff < 60_000) return t('common.time.justNow');
  if (diff < 3_600_000) return t('common.time.minutesAgo', { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t('common.time.hoursAgo', { count: Math.floor(diff / 3_600_000) });
  if (diff < 7 * 86_400_000) return t('common.time.daysAgo', { count: Math.floor(diff / 86_400_000) });
  if (getLocale() !== 'zh-CN') return formatCalendarDate(date, { dateStyle: 'medium' });
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
