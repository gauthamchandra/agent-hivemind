import { parseTime } from '@/domain/time.ts';

/** How long a stored catalog is used before the next read fetches again. */
export const modelCatalogFreshForMs = 12 * 60 * 60 * 1000;

/** The model ids last fetched for one connection, and when the service stored them. */
export type ModelCatalog = {
  modelIds: readonly string[];
  fetchedAt: string;
};

/**
 * Report whether the catalog must be fetched again.
 *
 * <p>A missing catalog must be fetched. A stored catalog must be fetched when {@code fetchedAt}
 * is more than 12 hours before {@code now}.
 */
export function catalogNeedsFetch(catalog: ModelCatalog | null, now: Date): boolean {
  if (catalog === null) return true;

  return now.getTime() - parseTime(catalog.fetchedAt).getTime() > modelCatalogFreshForMs;
}

/** Drop blank ids and keep the first copy of each remaining id. */
export function keptModelIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];

  for (const id of ids) {
    if (id.length === 0 || seen.has(id)) continue;

    seen.add(id);
    kept.push(id);
  }

  return kept;
}
