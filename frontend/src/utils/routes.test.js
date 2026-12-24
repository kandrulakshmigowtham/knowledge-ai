import { describe, it, expect } from 'vitest';
import { parseRoute, paths } from './routes.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('parseRoute', () => {
  it.each([
    ['', { name: 'dashboard' }],
    ['#', { name: 'dashboard' }],
    ['#/', { name: 'dashboard' }],
    ['#/add', { name: 'add' }],
    ['#/library', { name: 'library' }],
    ['#/assistant', { name: 'assistant' }],
    ['#/assistant/', { name: 'assistant' }],
    ['#/library/', { name: 'library' }],
    [`#/library/${ID}`, { name: 'item', id: ID }],
  ])('maps %j to a screen', (hash, expected) => {
    expect(parseRoute(hash)).toEqual(expected);
  });

  it.each(['#/nope', '#/library/not-an-id', '#/library/../add', `#/library/${ID}/extra`, '#/add/more', '#/assistant/x'])(
    'treats %j as not found',
    (hash) => {
      expect(parseRoute(hash).name).toBe('notFound');
    }
  );

  it('builds addresses that parse back to the same screen', () => {
    expect(parseRoute(paths.dashboard)).toEqual({ name: 'dashboard' });
    expect(parseRoute(paths.add)).toEqual({ name: 'add' });
    expect(parseRoute(paths.library)).toEqual({ name: 'library' });
    expect(parseRoute(paths.assistant)).toEqual({ name: 'assistant' });
    expect(parseRoute(paths.item(ID))).toEqual({ name: 'item', id: ID });
  });
});
