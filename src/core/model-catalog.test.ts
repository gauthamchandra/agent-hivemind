import { expect, test } from 'bun:test';
import { loadModelCatalog } from '@/core/model-catalog.ts';
import { modelCatalogFreshForMs } from '@/domain/model-catalog.ts';
import { PlatformError } from '@/domain/platform.ts';
import { formatTime } from '@/domain/time.ts';
import type { PlatformAdapter } from '@/ports/platform.ts';
import { bootWithConnection, type Service } from '@/testing/boot.ts';
import { replaceAdapter } from '@/testing/platforms.ts';

test('an empty catalog is fetched and then kept until it is older than twelve hours', async () => {
  const service = await bootWithConnection();
  let offered = ['composer-2'];
  const calls = listing(service, () => offered);

  expect(await loadModelCatalog(service.deps, service.platforms, service.connectionId)).toEqual([
    'composer-2',
  ]);
  expect(await storedIds(service)).toEqual(['composer-2']);
  expect(await storedFetchedAt(service)).toBe(formatTime(service.deps.clock.now()));

  offered = ['composer-2', 'composer-3'];
  service.deps.clock.advance(modelCatalogFreshForMs);

  expect(await loadModelCatalog(service.deps, service.platforms, service.connectionId)).toEqual([
    'composer-2',
  ]);
  expect(calls()).toBe(1);

  service.deps.clock.advance(1);

  expect(await loadModelCatalog(service.deps, service.platforms, service.connectionId)).toEqual([
    'composer-2',
    'composer-3',
  ]);
  expect(calls()).toBe(2);
  expect(await storedIds(service)).toEqual(['composer-2', 'composer-3']);
});

test('an empty fetch is stored, so the next read does not fetch again', async () => {
  const service = await bootWithConnection();
  const calls = listing(service, () => []);

  expect(await loadModelCatalog(service.deps, service.platforms, service.connectionId)).toEqual([]);
  expect(await loadModelCatalog(service.deps, service.platforms, service.connectionId)).toEqual([]);
  expect(calls()).toBe(1);
  expect(await storedIds(service)).toEqual([]);
});

test('a failed fetch leaves the stored catalog in place', async () => {
  const service = await bootWithConnection();
  let fail = false;
  const calls = listing(service, () => {
    if (fail) throw new PlatformError('unavailable', 'The platform did not answer.');

    return ['composer-2'];
  });

  await loadModelCatalog(service.deps, service.platforms, service.connectionId);
  fail = true;
  service.deps.clock.advance(modelCatalogFreshForMs + 1);

  await expect(
    loadModelCatalog(service.deps, service.platforms, service.connectionId)
  ).rejects.toBeInstanceOf(PlatformError);
  expect(calls()).toBe(2);
  expect(await storedIds(service)).toEqual(['composer-2']);
});

function listing(service: Service, list: () => readonly string[]): () => number {
  let calls = 0;
  const adapter: PlatformAdapter = {
    ...service.simulated.adapter,
    listModels() {
      calls += 1;

      return Promise.resolve(list());
    },
  };

  replaceAdapter(service, adapter);

  return () => calls;
}

async function storedIds(service: Service): Promise<readonly string[]> {
  const catalog = await service.deps.store.transact(tx => tx.modelCatalog(service.connectionId));

  return catalog?.modelIds ?? [];
}

async function storedFetchedAt(service: Service): Promise<string | null> {
  const catalog = await service.deps.store.transact(tx => tx.modelCatalog(service.connectionId));

  return catalog?.fetchedAt ?? null;
}
