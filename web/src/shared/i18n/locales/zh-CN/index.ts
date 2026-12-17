import type { MessageValue } from '../../types.ts';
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
 * The base dictionary: bundled into the entry so the default (Chinese) first paint
 * needs no extra request, and the single source of every key and placeholder type.
 */
export const zhCN = {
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
} satisfies Record<string, MessageValue>;

export type ZhMessages = typeof zhCN;
