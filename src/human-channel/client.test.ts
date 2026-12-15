import { expect, spyOn, test } from 'bun:test';
import { createHmac, randomBytes } from 'node:crypto';
import { webhookTimeoutMs } from '@/domain/background-jobs.ts';
import type { HumanAsk } from '@/domain/human-channel.ts';
import {
  defaultWorkspaceId,
  requireAlertId,
  requireHumanAskId,
  requirePersonId,
  requireSessionId,
} from '@/domain/ids.ts';
import { createHumanChannel, humanChannelFromEnv } from '@/human-channel/client.ts';
import { requirePresent } from '@/testing/assertions.ts';
import { runAfterTest } from '@/testing/teardown.ts';

const secret = randomBytes(16).toString('hex');
const reason = 'The invoice table needs a unique key.';
const personId = requirePersonId('per_01ARZ3NDEKTSV4RRFFQ69G5FAV');
const attemptId = requireHumanAskId('hask_01ARZ3NDEKTSV4RRFFQ69G5FAV');
const channelUrl = 'https://channel.example.com/asks/9f3a';

const ask: HumanAsk = {
  id: attemptId,
  workspaceId: defaultWorkspaceId,
  alertId: requireAlertId('alr_01ARZ3NDEKTSV4RRFFQ69G5FAV'),
  sessionId: requireSessionId('ses_01ARZ3NDEKTSV4RRFFQ69G5FAV'),
  ownerPersonId: personId,
  groupName: 'billing',
  reason,
  openedAt: '2026-12-14T15:00:00.000Z',
  acceptedAt: null,
};

type Sent = { url: string; init: RequestInit & { tls?: { serverName?: string } } };

function recordingFetch(status = 204) {
  const sent: Sent[] = [];
  const fetchOnce = async (url: string, init: Sent['init']) => {
    sent.push({ url, init });

    return new Response(null, { status });
  };

  return { sent, fetchOnce };
}

function channelFor(
  fetchOnce: ReturnType<typeof recordingFetch>['fetchOnce'],
  overrides: {
    url?: string;
    timeoutMs?: number;
    lookupHost?: (host: string) => Promise<string[]>;
  } = {}
) {
  return createHumanChannel({
    url: overrides.url ?? channelUrl,
    secret,
    fetch: fetchOnce,
    lookupHost: overrides.lookupHost ?? (async () => ['93.184.216.34']),
    ...(overrides.timeoutMs === undefined ? {} : { timeoutMs: overrides.timeoutMs }),
  });
}

function expectNoLeak(text: string, url = channelUrl) {
  expect(text).not.toContain(secret);
  expect(text).not.toContain(reason);
  expect(text).not.toContain(personId);
  expect(text).not.toContain(url);
  expect(text).not.toContain(new URL(url).hostname);
  expect(text).not.toContain(ask.groupName);
}

test('a local server receives one signed post of the ask', async () => {
  const received: { headers: Headers; text: string }[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async request => {
      received.push({ headers: request.headers, text: await request.text() });

      return new Response(null, { status: 204 });
    },
  });

  runAfterTest(() => server.stop(true));

  const url = `http://127.0.0.1:${server.port}/asks`;

  await createHumanChannel({ url, secret }).ask(ask);

  const first = requirePresent(received[0], 'the server should have received the ask');
  const timestamp = requirePresent(
    first.headers.get('hivemind-timestamp'),
    'the post should carry a timestamp'
  );
  const signature = createHmac('sha256', secret).update(`${timestamp}.${first.text}`).digest('hex');
  const body = JSON.parse(first.text) as Record<string, unknown>;

  expect(received).toHaveLength(1);
  expect(first.headers.get('hivemind-signature')).toBe(`v1=${signature}`);
  expect(first.text).not.toContain(secret);
  expect(first.headers.get('hivemind-signature')).not.toContain(secret);
  expect(body).toEqual({
    attempt_id: attemptId,
    workspace_id: defaultWorkspaceId,
    alert_id: ask.alertId,
    session_id: ask.sessionId,
    owner_person_id: personId,
    group_name: 'billing',
    reason,
    opened_at: ask.openedAt,
  });
});

test.each([
  ['https://10.0.0.1/asks', 'not_public'],
  ['https://127.0.0.1/asks', 'not_public'],
  ['https://localhost/asks', 'not_public'],
  ['https://169.254.169.254/latest', 'not_public'],
  ['http://192.168.1.20/asks', 'https_required'],
  ['https://[fe80::1]/asks', 'not_public'],
])('%s is refused before any request (%s)', async (url, code) => {
  let requested = false;
  let lookedUp = false;
  const failure = await createHumanChannel({
    url,
    secret,
    lookupHost: async () => {
      lookedUp = true;

      return ['93.184.216.34'];
    },
    fetch: async () => {
      requested = true;

      return new Response(null, { status: 204 });
    },
  })
    .ask(ask)
    .catch(error => error);

  expect(failure).toBeInstanceOf(Error);
  expect((failure as Error).message).toBe(`Human ask ${attemptId} was not accepted (${code}).`);
  expectNoLeak((failure as Error).message, url);
  expect(requested).toBe(false);
  expect(lookedUp).toBe(false);
});

test('a name that resolves to a private address sends nothing', async () => {
  const { sent, fetchOnce } = recordingFetch();
  const failure = await channelFor(fetchOnce, { lookupHost: async () => ['10.0.0.5'] })
    .ask(ask)
    .catch(error => error);

  expect((failure as Error).message).toBe(`Human ask ${attemptId} was not accepted (not_public).`);
  expectNoLeak((failure as Error).message);
  expect(sent).toHaveLength(0);
});

test('a 200 response accepts the ask', async () => {
  const { sent, fetchOnce } = recordingFetch(200);

  await channelFor(fetchOnce).ask(ask);

  expect(sent).toHaveLength(1);
});

test('a response that is not a success names the attempt and the status', async () => {
  const { fetchOnce } = recordingFetch(500);
  const failure = await channelFor(fetchOnce)
    .ask(ask)
    .catch(error => error);

  expect((failure as Error).message).toBe(`Human ask ${attemptId} was not accepted (HTTP_500).`);
  expectNoLeak((failure as Error).message);
});

test('a redirect is refused and not followed', async () => {
  let followed = 0;
  const target = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => {
      followed += 1;

      return new Response('moved here');
    },
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () =>
      new Response(null, {
        status: 302,
        headers: { location: `http://127.0.0.1:${target.port}/elsewhere` },
      }),
  });

  runAfterTest(() => {
    server.stop(true);
    target.stop(true);
  });

  const failure = await createHumanChannel({
    url: `http://127.0.0.1:${server.port}/asks`,
    secret,
  })
    .ask(ask)
    .catch(error => error);

  expect((failure as Error).message).toBe(`Human ask ${attemptId} was not accepted (redirect).`);
  expect(followed).toBe(0);
});

test('a request that fails names an error code and not the address, the secret, or the ask', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
  const errorLog = spyOn(console, 'error').mockImplementation(() => undefined);
  const log = spyOn(console, 'log').mockImplementation(() => undefined);

  try {
    const failure = await channelFor(async url => {
      throw Object.assign(new Error(`could not connect to ${url} as ${personId}: ${reason}`), {
        code: 'ConnectionRefused',
      });
    })
      .ask(ask)
      .catch(error => error);
    const text = `${(failure as Error).message}\n${warn.mock.calls.flat().join('\n')}\n${errorLog.mock.calls.flat().join('\n')}\n${log.mock.calls.flat().join('\n')}`;

    expect((failure as Error).message).toBe(
      `Human ask ${attemptId} was not accepted (ConnectionRefused).`
    );
    expectNoLeak(text);
  } finally {
    warn.mockRestore();
    errorLog.mockRestore();
    log.mockRestore();
  }
});

test('the ask is cut off at 10 seconds', async () => {
  const delays: number[] = [];
  const original = globalThis.setTimeout;
  const spy = spyOn(globalThis, 'setTimeout');

  spy.mockImplementation(((handler: Parameters<typeof setTimeout>[0], delay?: number) => {
    delays.push(Number(delay));

    return original(handler, delay === webhookTimeoutMs ? 30 : delay);
  }) as typeof setTimeout);

  try {
    let signal: AbortSignal | null | undefined;
    const started = Date.now();
    const failure = await createHumanChannel({
      url: channelUrl,
      secret,
      lookupHost: async () => ['93.184.216.34'],
      fetch: (_url, init) => {
        signal = init.signal;

        return new Promise<Response>(() => undefined);
      },
    })
      .ask(ask)
      .catch(error => error);

    expect((failure as Error).message).toBe(`Human ask ${attemptId} was not accepted (timeout).`);
    expectNoLeak((failure as Error).message);
    expect(delays).toContain(webhookTimeoutMs);
    expect(webhookTimeoutMs).toBe(10_000);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(signal?.aborted).toBe(true);
  } finally {
    spy.mockRestore();
  }
});

test('no channel address leaves the channel off', () => {
  expect(humanChannelFromEnv({})).toBeNull();
  expect(humanChannelFromEnv({ HIVEMIND_HUMAN_CHANNEL_URL: '' })).toBeNull();
  expect(
    humanChannelFromEnv({ HIVEMIND_HUMAN_CHANNEL_SECRET: secret, HIVEMIND_HUMAN_CHANNEL_URL: '' })
  ).toBeNull();
});

test('a channel address without a secret is refused and the message does not repeat the address', () => {
  const failure = (() => {
    try {
      humanChannelFromEnv({ HIVEMIND_HUMAN_CHANNEL_URL: channelUrl });
    } catch (error) {
      return error;
    }

    return null;
  })();

  expect((failure as Error | null)?.message).toBe('HIVEMIND_HUMAN_CHANNEL_SECRET is not set.');
  expectNoLeak(String(failure));
});

test.each([
  ['https://10.0.0.1/asks', 'HIVEMIND_HUMAN_CHANNEL_URL is not a public network.'],
  ['https://127.0.0.1/asks', 'HIVEMIND_HUMAN_CHANNEL_URL is not a public network.'],
  ['https://169.254.1.1/asks', 'HIVEMIND_HUMAN_CHANNEL_URL is not a public network.'],
  ['http://192.168.0.5/asks', 'HIVEMIND_HUMAN_CHANNEL_URL must use https.'],
  ['not a url', 'HIVEMIND_HUMAN_CHANNEL_URL is not a valid address.'],
])('the channel address %s stops startup without repeating it', (url, message) => {
  const failure = (() => {
    try {
      humanChannelFromEnv({
        HIVEMIND_HUMAN_CHANNEL_URL: url,
        HIVEMIND_HUMAN_CHANNEL_SECRET: secret,
      });
    } catch (error) {
      return error;
    }

    return null;
  })();

  expect((failure as Error | null)?.message).toBe(message);
  expectNoLeak(String(failure), url.startsWith('http') ? url : channelUrl);
});

test('an http channel address is refused while HTTP_PROXY is set, and the message does not repeat it', () => {
  const url = 'http://127.0.0.1:8788/asks';
  const failure = (() => {
    try {
      humanChannelFromEnv({
        HIVEMIND_HUMAN_CHANNEL_URL: url,
        HIVEMIND_HUMAN_CHANNEL_SECRET: secret,
        HTTP_PROXY: 'http://proxy.example:8080',
      });
    } catch (error) {
      return error;
    }

    return null;
  })();

  expect((failure as Error | null)?.message).toBe(
    'HIVEMIND_HUMAN_CHANNEL_URL cannot be an http address while HTTP_PROXY is set, because the request would go through the proxy unencrypted. Use https, or add the host to NO_PROXY.'
  );
  expectNoLeak(String(failure), url);
});
