import { expect, test } from 'bun:test';
import {
  catalogNeedsFetch,
  keptModelIds,
  type ModelCatalog,
  modelCatalogFreshForMs,
} from '@/domain/model-catalog.ts';

const fetchedAt = '2026-11-16T00:00:00.000Z';

const catalog: ModelCatalog = {
  modelIds: ['composer-2'],
  fetchedAt,
};

test('a missing catalog needs a fetch, and a catalog twelve hours old does not', () => {
  const fetched = new Date(fetchedAt);

  expect(catalogNeedsFetch(null, fetched)).toBe(true);
  expect(catalogNeedsFetch(catalog, fetched)).toBe(false);
  expect(catalogNeedsFetch(catalog, new Date(fetched.getTime() + modelCatalogFreshForMs))).toBe(
    false
  );
  expect(catalogNeedsFetch(catalog, new Date(fetched.getTime() + modelCatalogFreshForMs + 1))).toBe(
    true
  );
});

test('a blank id is dropped and a repeated id is kept once, in first-seen order', () => {
  expect(keptModelIds(['composer-2', '', 'composer-2', 'claude-4.6-sonnet-thinking'])).toEqual([
    'composer-2',
    'claude-4.6-sonnet-thinking',
  ]);
});
