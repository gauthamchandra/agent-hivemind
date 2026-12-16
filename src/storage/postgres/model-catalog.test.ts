import { expect, test } from 'bun:test';
import { formatTime } from '@/domain/time.ts';
import { bootWithConnection } from '@/testing/boot.ts';

test('a catalog replaces the previous ids and keeps an empty list', async () => {
  const service = await bootWithConnection();
  const fetchedAt = formatTime(service.deps.clock.now());

  expect(await service.deps.store.transact(tx => tx.modelCatalog(service.connectionId))).toBeNull();

  await service.deps.store.transact(tx =>
    tx.saveModelCatalog({
      connectionId: service.connectionId,
      modelIds: ['composer-2', 'claude-4.6-sonnet-thinking'],
      fetchedAt,
    })
  );

  service.deps.clock.advance(1_000);
  const later = formatTime(service.deps.clock.now());

  await service.deps.store.transact(tx =>
    tx.saveModelCatalog({
      connectionId: service.connectionId,
      modelIds: [],
      fetchedAt: later,
    })
  );

  expect(await service.deps.store.transact(tx => tx.modelCatalog(service.connectionId))).toEqual({
    modelIds: [],
    fetchedAt: later,
  });
});
