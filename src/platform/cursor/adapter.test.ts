import { expect, test } from 'bun:test';
import { runAdapterConformance } from '@/conformance/suite.ts';
import { createIds } from '@/domain/ids.ts';
import { PlatformError } from '@/domain/platform.ts';
import { createCursorAdapter } from '@/platform/cursor/adapter.ts';
import { cursorCapabilities, cursorDescription } from '@/platform/cursor/map.ts';
import { startRecordedCursor } from '@/platform/cursor/recorded-server.ts';
import type { PlatformConnection, StartSessionInput } from '@/ports/platform.ts';
import { systemRandom } from '@/ports/random.ts';
import { manualClock } from '@/testing/clock.ts';
import { runAfterTest } from '@/testing/teardown.ts';

const credential = 'cursor-recorded-key';

test('the cursor adapter passes the eleven conformance cases', async () => {
  const harness = openHarness();
  const report = await runAdapterConformance(
    harness.adapter,
    harness.connection,
    harness.recorded.controls
  );

  expect(
    report.cases.filter(item => !item.passed).map(item => `${item.name}: ${item.detail}`)
  ).toEqual([]);
});

test('a start returns the platform agent id and does not send a session secret', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());
  const body = harness.recorded.requests().find(item => item.path === '/v1/agents')?.body;
  const encoded = JSON.stringify(body);

  expect(started.platformSessionRef.startsWith('bc-')).toBe(true);
  expect(started.platformSessionRef).not.toContain('plat_');
  expect(started.address).toBe(`https://cursor.com/agents/${started.platformSessionRef}`);
  expect(started.secretDelivered).toBe('no');
  expect(started.attributedTo).toBe('service');
  expect(encoded).not.toContain('envVars');
  expect(encoded).not.toContain('secret-value');
  expect(harness.adapter.describe()).toEqual(cursorDescription());
  expect(harness.adapter.describe().roleCeilings).toEqual({});
  expect([...cursorCapabilities]).not.toContain('secret_injection');
  expect([...cursorCapabilities]).not.toContain('message_while_working');
  expect([...cursorCapabilities]).not.toContain('wake_on_message');
});

test('a second message during an active run is busy and does not unarchive', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());

  harness.recorded.setRunStatus('RUNNING');

  const result = await harness.adapter.send(
    harness.connection,
    started.platformSessionRef,
    'A follow-up.'
  );

  expect(result).toBe('busy');
  expect(harness.recorded.requests().some(item => item.path.endsWith('/unarchive'))).toBe(false);
});

test('ending archives the agent, and a later send is gone without an unarchive', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());

  harness.recorded.setRunStatus('RUNNING');
  await harness.adapter.end(harness.connection, started.platformSessionRef);
  await harness.adapter.end(harness.connection, started.platformSessionRef);

  const paths = harness.recorded.requests().map(item => item.path);

  expect(paths.some(path => path.endsWith('/cancel'))).toBe(true);
  expect(paths.some(path => path.endsWith('/archive'))).toBe(true);
  expect(paths.some(path => path.endsWith('/unarchive'))).toBe(false);

  const restarted = createCursorAdapter({
    baseUrl: harness.recorded.url,
    log: line => harness.logs.push(line),
  });
  const before = harness.recorded.requests().length;
  const result = await restarted.send(harness.connection, started.platformSessionRef, 'Wake up.');
  const later = harness.recorded.requests().slice(before);

  expect(result).toBe('gone');
  expect(later.some(item => item.path.endsWith('/runs') && item.method === 'POST')).toBe(false);
  expect(later.some(item => item.path.endsWith('/unarchive'))).toBe(false);
});

test('usage adds input, output, and cache tokens and does not go down', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());

  harness.recorded.setTokens({
    inputTokens: 2,
    outputTokens: 3,
    cacheWriteTokens: 5,
    cacheReadTokens: 7,
  });

  const first = await harness.adapter.readUsage(harness.connection, started.platformSessionRef);

  harness.recorded.setTokens({
    inputTokens: 1,
    outputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
  });

  const second = await harness.adapter.readUsage(harness.connection, started.platformSessionRef);

  expect(first).toBe(17);
  expect(second).toBe(17);
  expect(harness.logs.some(line => line.includes('went backwards'))).toBe(true);
});

test('a repeated start whose read is refused stays unavailable', async () => {
  const harness = openHarness();

  await harness.adapter.start(harness.connection, startInput());
  harness.recorded.controls.queueError('readStatus', 'rate_limited');

  await expect(harness.adapter.start(harness.connection, startInput())).rejects.toMatchObject({
    errorClass: 'unavailable',
  });
});

test('a missing cancel still archives the agent', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());

  harness.recorded.setRunStatus('RUNNING');
  harness.recorded.failNextCancel();
  await harness.adapter.end(harness.connection, started.platformSessionRef);

  const status = await harness.adapter.readStatus(harness.connection, started.platformSessionRef);

  expect(status.status).toBe('stopped');
  expect(harness.recorded.requests().some(item => item.path.endsWith('/archive'))).toBe(true);
});

test('a platform that does not answer makes find inconclusive', async () => {
  const adapter = createCursorAdapter({ baseUrl: 'http://127.0.0.1:9' });
  const found = await adapter.findByKey(connection(), 'ses_down', '2026-11-23T00:00:00.000Z');

  expect(found).toEqual({ outcome: 'inconclusive' });
});

test('an unrecognized run status is named in the log', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());

  harness.recorded.setRunStatus('QUEUED');

  const status = await harness.adapter.readStatus(harness.connection, started.platformSessionRef);

  expect(status.status).toBe('working');
  expect(harness.logs.some(line => line.includes('ACTIVE/QUEUED'))).toBe(true);
});

test('a fresh agent with a finished run is idle', async () => {
  const harness = openHarness();
  const started = await harness.adapter.start(harness.connection, startInput());
  const status = await harness.adapter.readStatus(harness.connection, started.platformSessionRef);

  expect(status.status).toBe('idle');
});

test('a failed lookup is inconclusive, not absent', async () => {
  const harness = openHarness();

  harness.recorded.controls.queueError('readStatus', 'unavailable');

  const found = await harness.adapter.findByKey(
    harness.connection,
    'ses_missing',
    '2026-11-23T00:00:00.000Z'
  );

  expect(found).toEqual({ outcome: 'inconclusive' });
});

test('an http platform address that is not loopback is refused before the key is sent', async () => {
  const adapter = createCursorAdapter({ baseUrl: 'http://example.com' });

  await expect(adapter.probe(connection())).rejects.toBeInstanceOf(PlatformError);
});

test('list models sends GET /v1/models and returns each item id', async () => {
  const harness = openHarness();
  const ids = await harness.adapter.listModels(harness.connection);
  const request = harness.recorded.requests().find(item => item.path === '/v1/models');

  expect(request).toEqual({ method: 'GET', path: '/v1/models', body: null });
  expect(ids).toEqual(['composer-2', 'claude-4.6-sonnet-thinking']);
});

test('a refused model list is an auth error and the message omits the key', async () => {
  const harness = openHarness();

  await expect(
    harness.adapter.listModels({ ...harness.connection, secret: 'wrong-key' })
  ).rejects.toMatchObject({
    errorClass: 'auth',
    message: 'The platform rejected the request.',
  });
});

test('a model list that is not items fails as unavailable', async () => {
  const harness = openHarness();

  harness.recorded.setModelItems('composer-2');

  await expect(harness.adapter.listModels(harness.connection)).rejects.toMatchObject({
    errorClass: 'unavailable',
  });
});

function openHarness() {
  const logs: string[] = [];
  const recorded = startRecordedCursor({ credential, logs });

  runAfterTest(() => recorded.stop());

  const adapter = createCursorAdapter({
    baseUrl: recorded.url,
    log: line => logs.push(line),
  });

  return { recorded, adapter, connection: connection(), logs };
}

function connection(): PlatformConnection {
  const ids = createIds(manualClock(new Date('2026-11-23T00:00:00.000Z')), systemRandom);

  return {
    id: ids.connection(),
    capabilities: cursorCapabilities,
    secret: credential,
    settings: {},
    usageUnit: 'token',
    usageUnitDisplay: 'Tokens',
  };
}

function startInput(): StartSessionInput {
  return {
    prompt: 'Plan the work. Enrollment code enr_once.',
    title: 'Checkout - Planner 1',
    idempotencyKey: 'ses_planner',
    settings: {
      model_tier: null,
      repositories: ['https://github.com/example/repo'],
      platform_settings: {},
      role_tiers: {},
    },
    secret: { name: 'HIVEMIND_TOKEN', value: 'secret-value' },
    onBehalfOf: 'owner-platform-id',
    usageCeiling: 20,
    tags: {
      workspaceId: 'ws_default',
      groupId: 'grp',
      sessionId: 'ses_planner',
      role: 'planner',
    },
  };
}
