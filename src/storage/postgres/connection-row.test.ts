import { expect, test } from 'bun:test';
import { openInstallation } from '@/core/installation.ts';
import { defaultWorkspaceId } from '@/domain/ids.ts';
import { formatTime } from '@/domain/time.ts';
import { createTestDeps } from '@/testing/deps.ts';
import { openMigratedDatabase } from '@/testing/pglite.ts';

test('a saved connection is read back with its adapter name', async () => {
  const db = await openMigratedDatabase();
  const deps = createTestDeps(db);

  await openInstallation(deps);

  const id = deps.ids.connection();

  await deps.store.saveConnection({
    workspaceId: defaultWorkspaceId,
    id,
    adapter: 'cursor',
    createdAt: formatTime(deps.clock.now()),
  });

  const row = await deps.store.connection(defaultWorkspaceId);

  expect(row).toEqual({ id, adapter: 'cursor' });
});
