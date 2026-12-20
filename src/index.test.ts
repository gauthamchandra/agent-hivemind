import { expect, test } from 'bun:test';
import { networkInterfaces } from 'node:os';
import { startRecordedCursor } from '@/platform/cursor/recorded-server.ts';
import { requirePresent } from '@/testing/assertions.ts';
import { testResponseKey } from '@/testing/deps.ts';
import { createTemporaryDirectory } from '@/testing/files.ts';
import { bootstrapCreatorKey, createCheckoutGroup, expectStatus } from '@/testing/http.ts';
import { runAfterTest } from '@/testing/teardown.ts';
import { startHivemind } from './index.ts';

/**
 * Start hivemind-svc and stop it after the test, even when an assertion fails first.
 *
 * <p>Closing a PGlite database twice throws, so `stop` ignores calls after the first. That lets a
 * test stop the service itself, as the restart test must, without the teardown stopping it again.
 */
async function startHivemindAfterTest(options: Parameters<typeof startHivemind>[0]) {
  const started = await startHivemind(options);
  let alreadyStopped = false;

  async function stopOnce(): Promise<void> {
    if (alreadyStopped) return;

    alreadyStopped = true;
    await started.stop();
  }

  runAfterTest(stopOnce);

  return { ...started, stop: stopOnce };
}

test(
  'hivemind-svc answers health checks and shows the bootstrap key once',
  async () => {
    const started = await startHivemindAfterTest({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
    });
    const health = await fetch(`${started.url}/healthz`);
    const ready = await fetch(`${started.url}/readyz`);

    expect(health.status).toBe(200);
    expect(ready.status).toBe(200);
    expect(started.bootstrapSecret?.startsWith('opk_')).toBe(true);
  },
  // The first boot compiles PGlite. On CI that can take longer than Bun's 5 second default.
  { timeout: 20_000 }
);

const nonLoopbackIpv4 = findNonLoopbackIpv4();
const ipv6Loopback = findIpv6Loopback();

test('the default bind is loopback', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: {},
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(started.url).toBe(`http://127.0.0.1:${started.port}`);
  expect(health.status).toBe(200);
});

test('a blank HOST keeps the loopback bind', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: { HOST: '  ' },
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(started.url).toBe(`http://127.0.0.1:${started.port}`);
  expect(health.status).toBe(200);
});

test('HOST=0.0.0.0 advertises a loopback URL that answers /healthz', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: { HOST: '0.0.0.0' },
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(started.url).toBe(`http://127.0.0.1:${started.port}`);
  expect(health.status).toBe(200);
});

test.skipIf(ipv6Loopback === null)(
  'HOST=::1 advertises a bracketed IPv6 loopback URL',
  async () => {
    const started = await startHivemindAfterTest({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
      env: { HOST: '::1' },
    });
    const health = await fetch(`${started.url}/healthz`);

    expect(started.url).toBe(`http://[::1]:${started.port}`);
    expect(health.status).toBe(200);
  }
);

test.skipIf(nonLoopbackIpv4 === null)(
  'the default bind refuses a non-loopback address',
  async () => {
    const started = await startHivemindAfterTest({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
      env: {},
    });
    const elsewhere = requirePresent(nonLoopbackIpv4, 'this host has a non-loopback IPv4 address');

    await expect(fetch(`http://${elsewhere}:${started.port}/healthz`)).rejects.toThrow();
  }
);

test.skipIf(nonLoopbackIpv4 === null)('a blank HOST refuses a non-loopback address', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: { HOST: '  ' },
  });
  const elsewhere = requirePresent(nonLoopbackIpv4, 'this host has a non-loopback IPv4 address');

  await expect(fetch(`http://${elsewhere}:${started.port}/healthz`)).rejects.toThrow();
});

test.skipIf(nonLoopbackIpv4 === null)(
  'HOST=0.0.0.0 answers /healthz on a non-loopback address',
  async () => {
    const started = await startHivemindAfterTest({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
      env: { HOST: '0.0.0.0' },
    });
    const elsewhere = requirePresent(nonLoopbackIpv4, 'this host has a non-loopback IPv4 address');
    const health = await fetch(`http://${elsewhere}:${started.port}/healthz`);

    expect(health.status).toBe(200);
  }
);

function findNonLoopbackIpv4(): string | null {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }

  return null;
}

function findIpv6Loopback(): string | null {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv6' && address.internal) return address.address;
    }
  }

  return null;
}

test('an unset DATABASE_URL still answers /healthz on the in-process Postgres', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: {},
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(health.status).toBe(200);
  expect(started.bootstrapSecret?.startsWith('opk_')).toBe(true);
});

test('a blank DATABASE_URL still uses the in-process Postgres', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: { DATABASE_URL: '  ' },
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(health.status).toBe(200);
  expect(started.bootstrapSecret?.startsWith('opk_')).toBe(true);
});

test('startHivemind does not open DATABASE_URL from the process environment', async () => {
  const previous = process.env.DATABASE_URL;

  process.env.DATABASE_URL = 'postgres://127.0.0.1:1/hivemind-must-not-open';
  runAfterTest(() => {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  });

  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(health.status).toBe(200);
  expect(started.bootstrapSecret?.startsWith('opk_')).toBe(true);
});

test('HIVEMIND_POSTGRES_URL does not select the Postgres store', async () => {
  const started = await startHivemindAfterTest({
    port: 0,
    dataDir: null,
    responseKey: testResponseKey,
    env: { HIVEMIND_POSTGRES_URL: 'postgres://127.0.0.1:1/hivemind-must-not-open' },
  });
  const health = await fetch(`${started.url}/healthz`);

  expect(health.status).toBe(200);
  expect(started.bootstrapSecret?.startsWith('opk_')).toBe(true);
});

test('a restarted process keeps the connection that existing groups use', async () => {
  const directory = await createTemporaryDirectory();
  const recorded = startRecordedCursor({ credential: 'cursor-test-key', logs: [] });
  runAfterTest(() => recorded.stop());
  const first = await startHivemindAfterTest({
    port: 0,
    dataDir: directory,
    responseKey: testResponseKey,
    cursorApiKey: 'cursor-test-key',
    cursorBaseUrl: recorded.url,
  });
  const creatorKey = await bootstrapCreatorKey(
    first,
    requirePresent(first.bootstrapSecret, 'the first start should print a bootstrap key')
  );
  const created = await createCheckoutGroup(first, creatorKey, 'restart-group', {
    model_id: 'composer-2',
  });
  const createdBody = created.body as { group: { connection_id: string } };

  expectStatus(created, 201);
  await first.stop();

  const second = await startHivemindAfterTest({
    port: 0,
    dataDir: directory,
    responseKey: testResponseKey,
    cursorApiKey: 'cursor-test-key',
    cursorBaseUrl: recorded.url,
  });
  const again = await createCheckoutGroup(second, creatorKey, 'restart-group-2', {
    name: 'Payments',
    goal: 'Record the second group after a restart.',
    budget: '80',
    instructions: 'Plan the payments work.',
    model_id: 'composer-2',
  });
  const againBody = again.body as { group: { connection_id: string } };

  expectStatus(again, 201);
  expect(againBody.group.connection_id).toBe(createdBody.group.connection_id);
});

test('a human channel address that is not public stops startup and the error does not repeat it', async () => {
  const url = 'https://10.9.8.7/asks';
  const channelSecret = 'channel-secret-not-in-the-error';
  let started: { stop: () => Promise<void> } | undefined;

  try {
    started = await startHivemind({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
      env: {
        HIVEMIND_HUMAN_CHANNEL_URL: url,
        HIVEMIND_HUMAN_CHANNEL_SECRET: channelSecret,
      },
    });
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('HIVEMIND_HUMAN_CHANNEL_URL is not a public network.');
    expect(String(error)).not.toContain('10.9.8.7');
    expect(String(error)).not.toContain(channelSecret);
    expect(String(error)).not.toContain(url);

    return;
  } finally {
    await started?.stop();
  }

  expect(started).toBeUndefined();
});

test('a cursor connection does not start again without its key', async () => {
  const directory = await createTemporaryDirectory();
  const first = await startHivemindAfterTest({
    port: 0,
    dataDir: directory,
    responseKey: testResponseKey,
    cursorApiKey: 'cursor-test-key',
    cursorBaseUrl: 'http://127.0.0.1:9',
  });

  await first.stop();

  await expect(
    startHivemind({ port: 0, dataDir: directory, responseKey: testResponseKey })
  ).rejects.toThrow('CURSOR_API_KEY is not set.');
});

test('a simulated connection stays simulated when a key is added later', async () => {
  const directory = await createTemporaryDirectory();
  const first = await startHivemindAfterTest({
    port: 0,
    dataDir: directory,
    responseKey: testResponseKey,
  });
  const creatorKey = await bootstrapCreatorKey(
    first,
    requirePresent(first.bootstrapSecret, 'the first start should print a bootstrap key')
  );

  await first.stop();

  const second = await startHivemindAfterTest({
    port: 0,
    dataDir: directory,
    responseKey: testResponseKey,
    cursorApiKey: 'cursor-test-key',
  });
  const opened = await createCheckoutGroup(second, creatorKey, 'stay-simulated');

  expectStatus(opened, 422);
  expect((opened.body.error as { code?: string }).code).toBe('validation_failed');
});
