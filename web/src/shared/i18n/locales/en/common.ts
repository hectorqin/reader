import type { DomainMessages } from '../../types.ts';

export const common = {
  'common.action.save': 'Save',
  'common.action.cancel': 'Cancel',
  'common.action.confirm': 'OK',
  'common.action.close': 'Close',
  'common.action.retry': 'Retry',
  'common.action.back': 'Back',
  'common.state.loading': 'Loading…',
  'common.state.empty': 'Nothing here yet',
  'common.itemCount': { one: '{count} item', other: '{count} items' },
  'common.locale.auto': 'System',
  'common.locale.zh-CN': '简体中文',
  'common.locale.en': 'English',
} satisfies DomainMessages<'common'>;
