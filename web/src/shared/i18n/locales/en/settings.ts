import type { DomainMessages } from '../../types.ts';

export const settings = {
  'settings.title': 'Preferences',
  'settings.language.title': 'Language',
  'settings.language.autoResolved': 'Following the system, currently {language}',
  'settings.language.note': 'Saved on this device only; applies before sign-in too',
} satisfies DomainMessages<'settings'>;
