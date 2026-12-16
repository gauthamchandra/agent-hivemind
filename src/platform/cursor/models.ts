import { keptModelIds } from '@/domain/model-catalog.ts';
import { PlatformError } from '@/domain/platform.ts';
import { failure } from '@/platform/cursor/reply.ts';
import { type Client, call } from '@/platform/cursor/transport.ts';
import type { PlatformConnection } from '@/ports/platform.ts';

/** Fetch the account's model ids. Each item's {@code id} is kept. Aliases and parameters are not. */
export async function listCursorModels(
  client: Client,
  connection: PlatformConnection
): Promise<readonly string[]> {
  const reply = await call(client, connection, 'GET', '/v1/models', 'other');

  if (reply.status < 200 || reply.status >= 300) throw failure(reply);

  const modelIds = modelIdsFrom(reply.body);

  if (modelIds === null) {
    throw new PlatformError('unavailable', 'The platform did not return its models.');
  }

  return modelIds;
}

/**
 * Read model ids from a {@code GET /v1/models} body.
 *
 * <p>Returns null when {@code items} is missing or not an array. An empty array is a catalog.
 */
export function modelIdsFrom(body: unknown): string[] | null {
  const record = asRecord(body);

  if (record === null || !Array.isArray(record.items)) return null;

  const ids: string[] = [];

  for (const item of record.items) {
    const model = asRecord(item);

    if (model === null || typeof model.id !== 'string') continue;

    ids.push(model.id);
  }

  return keptModelIds(ids);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;

  return value as Record<string, unknown>;
}
