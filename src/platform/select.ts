import { HivemindError } from '@/domain/errors.ts';
import type { ConnectionId } from '@/domain/ids.ts';
import { createCursorAdapter } from '@/platform/cursor/adapter.ts';
import { cursorCapabilities, cursorDescription } from '@/platform/cursor/map.ts';
import { createSimulatedPlatform } from '@/platform/simulated/adapter.ts';
import type { Platforms } from '@/ports/platform.ts';

/** The adapter name stored when this process creates the workspace connection. */
export function adapterNameForNewConnection(apiKey: string | null): 'cursor' | 'simulated' {
  return apiKey === null ? 'simulated' : 'cursor';
}

/**
 * Serve the one workspace connection from the adapter its row names.
 * A cursor row needs the API key. Any other name stops startup.
 */
export function platformsFor(input: {
  connectionId: ConnectionId;
  adapterName: string;
  apiKey: string | null;
  baseUrl?: string;
}): Platforms {
  const handle = handleFor(input);

  return {
    require(id) {
      if (id !== input.connectionId) {
        throw new HivemindError('not_found', 'No connection with that identifier exists.');
      }

      return handle;
    },
  };
}

function handleFor(input: {
  connectionId: ConnectionId;
  adapterName: string;
  apiKey: string | null;
  baseUrl?: string;
}) {
  if (input.adapterName === 'simulated') {
    const simulated = createSimulatedPlatform(input.connectionId, { recordSent: false });

    return { adapter: simulated.adapter, connection: simulated.connection() };
  }

  if (input.adapterName === 'cursor') {
    if (input.apiKey === null) {
      throw new HivemindError('unavailable', 'CURSOR_API_KEY is not set.');
    }

    const described = cursorDescription();

    return {
      adapter: createCursorAdapter(
        input.baseUrl === undefined ? undefined : { baseUrl: input.baseUrl }
      ),
      connection: {
        id: input.connectionId,
        capabilities: cursorCapabilities,
        secret: input.apiKey,
        settings: {},
        usageUnit: described.usageUnit,
        usageUnitDisplay: described.usageUnitDisplay,
      },
    };
  }

  throw new HivemindError(
    'unavailable',
    `The connection uses the ${input.adapterName} adapter, which this process does not run.`
  );
}
