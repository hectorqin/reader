import type { MessageKey, MessageValue } from '../../types.ts';
import { admin } from './admin.ts';
import { auth } from './auth.ts';
import { common } from './common.ts';
import { errors } from './errors.ts';
import { home } from './home.ts';
import { library } from './library.ts';
import { media } from './media.ts';
import { mediaAdmin } from './media-admin.ts';
import { nav } from './nav.ts';
import { notes } from './notes.ts';
import { reader } from './reader.ts';
import { settings } from './settings.ts';
import { shelf } from './shelf.ts';
import { sources } from './sources.ts';
import { stats } from './stats.ts';

/**
 * The English dictionary: loaded on demand as its own chunk (store.ts), and checked
 * here to cover exactly the keys of the zh-CN base.
 */
export const en = {
  ...common,
  ...nav,
  ...auth,
  ...home,
  ...shelf,
  ...library,
  ...reader,
  ...notes,
  ...stats,
  ...sources,
  ...media,
  ...mediaAdmin,
  ...settings,
  ...admin,
  ...errors,
} satisfies Record<MessageKey, MessageValue>;
