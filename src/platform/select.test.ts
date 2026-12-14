import { expect, test } from 'bun:test';
import { HivemindError } from '@/domain/errors.ts';
import { createIds } from '@/domain/ids.ts';
import { adapterNameForNewConnection, platformsFor } from '@/platform/select.ts';
import { systemRandom } from '@/ports/random.ts';
import { manualClock } from '@/testing/clock.ts';

test('a new connection is cursor only when the process has an API key', () => {
  expect(adapterNameForNewConnection(null)).toBe('simulated');
  expect(adapterNameForNewConnection('cursor-key')).toBe('cursor');
});

test('startup serves the adapter named on the connection', () => {
  const ids = createIds(manualClock(new Date('2026-11-23T00:00:00.000Z')), systemRandom);
  const connectionId = ids.connection();
  const cursor = platformsFor({ connectionId, adapterName: 'cursor', apiKey: 'cursor-key' });
  const simulated = platformsFor({ connectionId, adapterName: 'simulated', apiKey: 'cursor-key' });

  expect(cursor.require(connectionId).adapter.describe().name).toBe('cursor');
  expect(cursor.require(connectionId).connection.secret).toBe('cursor-key');
  expect(simulated.require(connectionId).adapter.describe().name).toBe('simulated');
  expect(() => platformsFor({ connectionId, adapterName: 'cursor', apiKey: null })).toThrow(
    HivemindError
  );
  expect(() => platformsFor({ connectionId, adapterName: 'devin', apiKey: null })).toThrow(
    HivemindError
  );
});
