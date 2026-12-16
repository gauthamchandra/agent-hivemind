import { expect, test } from 'bun:test';
import { modelIdsFrom } from '@/platform/cursor/models.ts';

test('model ids come from items, once each, and aliases are not ids', () => {
  expect(
    modelIdsFrom({
      items: [
        { id: 'composer-2', aliases: ['composer'], displayName: 'Composer 2' },
        { id: 'composer-2' },
        { id: '' },
        { displayName: 'missing' },
        'not-an-item',
        { id: 'claude-4.6-sonnet-thinking' },
      ],
    })
  ).toEqual(['composer-2', 'claude-4.6-sonnet-thinking']);
});

test('a body without an items array is not a catalog, and an empty array is', () => {
  expect(modelIdsFrom(null)).toBeNull();
  expect(modelIdsFrom({})).toBeNull();
  expect(modelIdsFrom({ items: 'composer-2' })).toBeNull();
  expect(modelIdsFrom({ items: [] })).toEqual([]);
});
