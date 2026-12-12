import { describe, expect, it } from '@jest/globals';
import { parseOpenPath } from '../deepLink';

const UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('parseOpenPath — where a notification tap lands', () => {
  it('opens the chat a chat alert is about', () => {
    expect(parseOpenPath(`contact?id=${UUID}`)).toEqual({ pathname: '/contact', params: { id: UUID } });
  });

  it('opens each notice on its own page', () => {
    for (const page of ['tasks', 'digest', 'alerts', 'health', 'ai', 'login', 'setup', 'call-log', 'followup', 'pending']) {
      expect(parseOpenPath(page)).toEqual({ pathname: `/${page}` });
    }
    expect(parseOpenPath('/tasks')).toEqual({ pathname: '/tasks' });
  });

  it('opens the inbox on a known view only', () => {
    expect(parseOpenPath('inbox?view=waiting')).toEqual({ pathname: '/inbox', params: { view: 'waiting' } });
    expect(parseOpenPath('inbox?view=urgent')).toEqual({ pathname: '/inbox', params: { view: 'urgent' } });
    expect(parseOpenPath('inbox?view=nope')).toBeNull();
  });

  it('rejects unknown or hostile paths so the caller can go home safely', () => {
    for (const bad of ['', ' ', null, undefined, 'no-such-page', '../settings', 'sumonva://tasks',
      'https://example.com', 'contact?id=short', 'contact', 'tasks?x=1', 'inbox?view=waiting&x=1',
      '//tasks', 'TASKS', 'contact?id=' + UUID + '&info=1']) {
      expect(parseOpenPath(bad as string)).toBeNull();
    }
  });
});
