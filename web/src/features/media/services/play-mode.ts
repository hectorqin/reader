import type { MessageKey } from '../../../shared/i18n/index.ts';
/** How a playback queue advances once an entry ends. Shared by the engine and its controls. */
export type PlayMode = 'sequential' | 'shuffle' | 'repeat-one';
export const playModes: readonly PlayMode[] = ['sequential', 'shuffle', 'repeat-one'];
/** Message keys of the modes' names: look them up with `t()` when rendering. */
export const playModeLabels = {
  sequential: 'media.playMode.sequential',
  shuffle: 'media.playMode.shuffle',
  'repeat-one': 'media.playMode.repeatOne',
} as const satisfies Readonly<Record<PlayMode, MessageKey>>;
