import { expect, test } from 'bun:test';
import { requirePresent } from '@/testing/assertions.ts';
import { bootHttpService, type HttpService } from '@/testing/boot.ts';
import { checkoutGroup } from '@/testing/fixtures.ts';
import { bearer, bootstrapCreatorKey, createCheckoutGroup, expectStatus } from '@/testing/http.ts';
import { enrollmentCodeIn, promptMentioning } from '@/testing/platforms.ts';

const header = 'hivemind-client-version';
const minimum = '0.1.0';
const catalog = '/hivemind-cli/catalog';

function errorOf(body: Record<string, unknown>): {
  code: string;
  message: string;
  details: Record<string, unknown>;
} {
  const error = body.error as
    | { code?: string; message?: string; details?: Record<string, unknown> }
    | undefined;

  return {
    code: error?.code ?? '',
    message: error?.message ?? '',
    details: error?.details ?? {},
  };
}

async function raw(
  server: { url: string },
  method: string,
  path: string,
  headers?: Record<string, string>,
  body?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${server.url}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? null : JSON.stringify(body),
  });

  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function plannerSession(ctx: HttpService): Promise<{ token: string; sessionId: string }> {
  const key = await bootstrapCreatorKey(ctx.server, ctx.bootstrap);
  const created = await createCheckoutGroup(ctx.server, key, 'client-version');

  expectStatus(created, 201);

  const sessionId = String((created.body.session as { id: string }).id);
  const token = requirePresent(
    ctx.simulated.secretFor(sessionId),
    'the planner token should be injected'
  );

  return { token, sessionId };
}

function expectUnsupported(response: { status: number; body: Record<string, unknown> }): void {
  const error = errorOf(response.body);

  expect(response.status).toBe(400);
  expect(error.code).toBe('unsupported_client');
  expect(error.details).toEqual({ minimum, catalog });
  expect(error.message).toContain(minimum);
  expect(error.message).toContain('GET /hivemind-cli/catalog');
  expect(error.message).toContain('SHA-256');
}

test('a session request at the minimum client version succeeds', async () => {
  const ctx = await bootHttpService();
  const { token } = await plannerSession(ctx);
  const who = await raw(ctx.server, 'GET', '/v1/session', {
    ...bearer(token),
    [header]: minimum,
  });

  expect(who.status).toBe(200);
  expect(who.body.role).toBe('planner');
});

test('a session request below the minimum client version is refused', async () => {
  const ctx = await bootHttpService();
  const { token } = await plannerSession(ctx);
  const refused = await raw(ctx.server, 'GET', '/v1/session', {
    ...bearer(token),
    [header]: '0.0.9',
  });

  expectUnsupported(refused);
});

test('a missing client version on a session route is the same refusal', async () => {
  const ctx = await bootHttpService();
  const { token } = await plannerSession(ctx);
  const refused = await raw(ctx.server, 'GET', '/v1/session', bearer(token));

  expectUnsupported(refused);
});

test('an unreadable client version on a session route is the same refusal', async () => {
  const ctx = await bootHttpService();
  const { token } = await plannerSession(ctx);
  const refused = await raw(ctx.server, 'GET', '/v1/session', {
    ...bearer(token),
    [header]: 'not-a-version',
  });

  expectUnsupported(refused);
});

test('enroll without a readable client version is refused', async () => {
  const ctx = await bootHttpService({ secretInjection: false });
  const key = await bootstrapCreatorKey(ctx.server, ctx.bootstrap);
  const created = await createCheckoutGroup(ctx.server, key, 'client-version-enroll');

  expectStatus(created, 201);

  const sessionId = String((created.body.session as { id: string }).id);
  const code = enrollmentCodeIn(promptMentioning(ctx.simulated, sessionId));
  const refused = await raw(
    ctx.server,
    'POST',
    '/v1/session/enroll',
    { 'idempotency-key': `enroll-${sessionId}` },
    { session_id: sessionId, code }
  );

  expectUnsupported(refused);
});

test('GET /v1/models without a readable client version is refused', async () => {
  const ctx = await bootHttpService();
  const key = await bootstrapCreatorKey(ctx.server, ctx.bootstrap);
  const refused = await raw(ctx.server, 'GET', '/v1/models', bearer(key));

  expectUnsupported(refused);
});

test('health, readiness, and the CLI catalog stay open without a client version', async () => {
  const ctx = await bootHttpService({
    readLatestCliRelease: () => Promise.resolve([]),
  });
  const health = await fetch(`${ctx.server.url}/healthz`);
  const ready = await fetch(`${ctx.server.url}/readyz`);
  const catalogued = await raw(ctx.server, 'GET', catalog);

  expect(health.status).toBe(200);
  expect(ready.status).toBe(200);
  expect(catalogued.status).toBe(200);
  expect(catalogued.body).toEqual({ binaries: [] });
});

test('operator curl routes stay open without a client version', async () => {
  const ctx = await bootHttpService();
  const administrator = await raw(
    ctx.server,
    'POST',
    '/v1/bootstrap/administrator',
    bearer(ctx.bootstrap),
    { display_name: 'Ada' }
  );
  const key = await raw(ctx.server, 'POST', '/v1/bootstrap/keys', bearer(ctx.bootstrap), {
    name: 'creator',
    role: 'creator',
  });
  const created = await raw(
    ctx.server,
    'POST',
    '/v1/groups',
    { ...bearer(String(key.body.secret)), 'idempotency-key': 'open-operator' },
    checkoutGroup
  );
  const groupId = String((created.body.group as { id: string }).id);
  const mail = await raw(
    ctx.server,
    'GET',
    `/v1/groups/${groupId}/messages`,
    bearer(String(key.body.secret))
  );

  expect(administrator.status).toBe(201);
  expect(key.status).toBe(201);
  expect(created.status).toBe(201);
  expect(mail.status).toBe(200);
});
