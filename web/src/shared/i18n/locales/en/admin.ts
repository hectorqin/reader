import type { DomainMessages } from '../../types.ts';

export const admin = {
  'admin.title': 'Administration',
  'admin.media.status': 'Media service: {state}',
  'admin.media.unknown': 'status unknown',
  'admin.media.disabled': 'off',
  'admin.media.stopping': 'stopping',
  'admin.media.starting': 'starting',
  'admin.media.ready': 'ready',
  'admin.media.failed': 'failed to start; check the server log',
  'admin.media.closed': 'stopped',
} satisfies DomainMessages<'admin'>;
