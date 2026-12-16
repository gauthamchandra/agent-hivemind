import type { ServiceDeps } from '@/core/deps.ts';
import type { ConnectionId } from '@/domain/ids.ts';
import { catalogNeedsFetch, keptModelIds } from '@/domain/model-catalog.ts';
import { formatTime } from '@/domain/time.ts';
import type { Platforms } from '@/ports/platform.ts';

/**
 * Return the model ids stored for this connection.
 *
 * <p>When no catalog is stored, or the stored time is more than 12 hours before the service
 * clock, ask the adapter and replace the row. The ask runs outside the database transaction.
 * A model the platform adds while the stored catalog is still fresh is absent until that next
 * fetch. A fetch that fails leaves the stored row as it was.
 */
export async function loadModelCatalog(
  deps: ServiceDeps,
  platforms: Platforms,
  connectionId: ConnectionId
): Promise<readonly string[]> {
  const now = deps.clock.now();
  const stored = await deps.store.transact(tx => tx.modelCatalog(connectionId));

  if (stored !== null && !catalogNeedsFetch(stored, now)) return stored.modelIds;

  const handle = platforms.require(connectionId);
  const modelIds = keptModelIds(await handle.adapter.listModels(handle.connection));

  await deps.store.transact(tx =>
    tx.saveModelCatalog({
      connectionId,
      modelIds,
      fetchedAt: formatTime(deps.clock.now()),
    })
  );

  return modelIds;
}
