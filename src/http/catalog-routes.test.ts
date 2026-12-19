import { expect, test } from 'bun:test';
import { defaultWorkspaceId, requireGroupId } from '@/domain/ids.ts';
import { modelCatalogFreshForMs } from '@/domain/model-catalog.ts';
import { PlatformError } from '@/domain/platform.ts';
import { requirePresent } from '@/testing/assertions.ts';
import { bootHttpService, type HttpService } from '@/testing/boot.ts';
import { testModelId } from '@/testing/fixtures.ts';
import {
  bearer,
  bootstrapCreatorKey,
  createCheckoutGroup,
  expectStatus,
  sendJson,
} from '@/testing/http.ts';
import { replaceAdapter } from '@/testing/platforms.ts';

function errorCode(body: Record<string, unknown>): string {
  const error = body.error as { code?: string } | undefined;

  return error?.code ?? '';
}

async function creatorKey(ctx: HttpService): Promise<string> {
  return bootstrapCreatorKey(ctx.server, ctx.bootstrap);
}

async function operatorKey(ctx: HttpService, role: 'reader' | 'administrator'): Promise<string> {
  const created = await sendJson(
    ctx.server,
    'POST',
    '/v1/bootstrap/keys',
    { name: role, role },
    bearer(ctx.bootstrap)
  );

  expectStatus(created, 201);

  return String(created.body.secret);
}

async function plannerToken(ctx: HttpService, sessionId: string): Promise<string> {
  return requirePresent(ctx.simulated.secretFor(sessionId), 'the planner token should be injected');
}

function listing(ctx: HttpService, list: () => readonly string[]): () => number {
  let calls = 0;

  replaceAdapter(ctx, {
    ...ctx.simulated.adapter,
    listModels() {
      calls += 1;

      return Promise.resolve(list());
    },
  });

  return () => calls;
}

test('a creator key lists model ids without starting a session or spending budget', async () => {
  const ctx = await bootHttpService();
  const key = await creatorKey(ctx);
  const listed = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));
  const sessions = await ctx.db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM sessions'
  );
  const groups = await ctx.db.query<{ spend: string }>('SELECT spend FROM groups');
  const spawns = await ctx.db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM spawn_log'
  );

  expectStatus(listed, 200);
  expect(listed.body).toEqual({ model_ids: [testModelId] });
  expect(sessions.rows[0]?.count).toBe(0);
  expect(groups.rows).toEqual([]);
  expect(spawns.rows[0]?.count).toBe(0);
});

test('a reader key and an administrator key list the same model ids', async () => {
  const ctx = await bootHttpService();

  await creatorKey(ctx);

  const reader = await sendJson(
    ctx.server,
    'GET',
    '/v1/models',
    undefined,
    bearer(await operatorKey(ctx, 'reader'))
  );
  const administrator = await sendJson(
    ctx.server,
    'GET',
    '/v1/models',
    undefined,
    bearer(await operatorKey(ctx, 'administrator'))
  );

  expectStatus(reader, 200);
  expect(reader.body).toEqual({ model_ids: [testModelId] });
  expectStatus(administrator, 200);
  expect(administrator.body).toEqual({ model_ids: [testModelId] });
});

test('a live session token lists model ids and leaves group spend unchanged', async () => {
  const ctx = await bootHttpService();
  const key = await creatorKey(ctx);
  const created = await createCheckoutGroup(ctx.server, key, 'catalog-session');

  expectStatus(created, 201);

  const groupId = requireGroupId((created.body.group as { id: string }).id);
  const planner = created.body.session as { id: string };
  const before = await ctx.deps.store.group(defaultWorkspaceId, groupId);
  const listed = await sendJson(
    ctx.server,
    'GET',
    '/v1/models',
    undefined,
    bearer(await plannerToken(ctx, planner.id))
  );
  const after = await ctx.deps.store.group(defaultWorkspaceId, groupId);
  const occupancy = await ctx.deps.store.occupancy(defaultWorkspaceId, groupId);

  expectStatus(listed, 200);
  expect(listed.body).toEqual({ model_ids: [testModelId] });
  expect(after?.spend).toBe(before?.spend);
  expect(occupancy.live_sessions).toBe(1);
});

test('a released session token still lists model ids', async () => {
  const ctx = await bootHttpService();
  const key = await creatorKey(ctx);
  const created = await createCheckoutGroup(ctx.server, key, 'catalog-released');

  expectStatus(created, 201);

  const planner = created.body.session as { id: string };
  const token = await plannerToken(ctx, planner.id);
  const released = await sendJson(
    ctx.server,
    'POST',
    '/v1/session/release',
    {},
    {
      ...bearer(token),
      'idempotency-key': 'catalog-release',
    }
  );
  const listed = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(token));

  expectStatus(released, 200);
  expectStatus(listed, 200);
  expect(listed.body).toEqual({ model_ids: [testModelId] });
});

test('missing credentials, a bootstrap key, and an ended session are unauthenticated', async () => {
  const ctx = await bootHttpService();
  const missing = await sendJson(ctx.server, 'GET', '/v1/models');
  const bootstrap = await sendJson(
    ctx.server,
    'GET',
    '/v1/models',
    undefined,
    bearer(ctx.bootstrap)
  );
  const key = await creatorKey(ctx);
  const created = await createCheckoutGroup(ctx.server, key, 'catalog-ended');

  expectStatus(created, 201);

  const planner = created.body.session as { id: string };
  const token = await plannerToken(ctx, planner.id);
  const ended = await sendJson(
    ctx.server,
    'POST',
    '/v1/session/end',
    { reason: 'The catalog read should refuse an ended session.' },
    bearer(token)
  );
  const refused = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(token));

  expectStatus(missing, 401);
  expect(errorCode(missing.body)).toBe('unauthenticated');
  expectStatus(bootstrap, 401);
  expect(errorCode(bootstrap.body)).toBe('unauthenticated');
  expectStatus(ended, 200);
  expectStatus(refused, 401);
  expect(errorCode(refused.body)).toBe('unauthenticated');
});

test('GET /v1/session keeps its current fields and has no model_ids', async () => {
  const ctx = await bootHttpService();
  const key = await creatorKey(ctx);
  const created = await createCheckoutGroup(ctx.server, key, 'catalog-whoami');

  expectStatus(created, 201);

  const planner = created.body.session as { id: string };
  const who = await sendJson(
    ctx.server,
    'GET',
    '/v1/session',
    undefined,
    bearer(await plannerToken(ctx, planner.id))
  );

  expectStatus(who, 200);
  expect(Object.keys(who.body).sort()).toEqual([
    'attempt',
    'group_id',
    'group_name',
    'id',
    'life',
    'parent_session_id',
    'role',
    'task_id',
    'title',
  ]);
  expect(who.body).not.toHaveProperty('model_ids');
});

test('a missing or stale catalog row fetches, and a fresh row does not', async () => {
  const ctx = await bootHttpService();
  const key = await creatorKey(ctx);
  let offered = [testModelId];
  const calls = listing(ctx, () => offered);

  const first = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));

  expectStatus(first, 200);
  expect(first.body).toEqual({ model_ids: [testModelId] });
  expect(calls()).toBe(1);

  offered = [testModelId, 'model-2'];
  const fresh = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));

  expectStatus(fresh, 200);
  expect(fresh.body).toEqual({ model_ids: [testModelId] });
  expect(calls()).toBe(1);

  ctx.deps.clock.advance(modelCatalogFreshForMs + 1);

  const stale = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));

  expectStatus(stale, 200);
  expect(stale.body).toEqual({ model_ids: [testModelId, 'model-2'] });
  expect(calls()).toBe(2);
});

test('a catalog auth failure is platform_auth_failed', async () => {
  const ctx = await bootHttpService();

  replaceAdapter(ctx, {
    ...ctx.simulated.adapter,
    listModels: () =>
      Promise.reject(new PlatformError('auth', 'The platform refused the credential.')),
  });

  const key = await creatorKey(ctx);
  const refused = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));

  expectStatus(refused, 502);
  expect(errorCode(refused.body)).toBe('platform_auth_failed');
});

test.each([
  ['unavailable', 502, 'platform_unavailable'],
  ['rate_limited', 503, 'platform_rate_limited'],
  ['quota', 409, 'platform_quota'],
  ['invalid', 422, 'validation_failed'],
  ['not_found', 422, 'validation_failed'],
] as const)('catalog failure %s returns HTTP %i with %s', async (errorClass, status, code) => {
  const ctx = await bootHttpService();
  const platformMessage = 'Adapter diagnostic for this test.';

  replaceAdapter(ctx, {
    ...ctx.simulated.adapter,
    listModels: () => Promise.reject(new PlatformError(errorClass, platformMessage)),
  });

  const key = await creatorKey(ctx);
  const refused = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));

  expectStatus(refused, status);
  expect(errorCode(refused.body)).toBe(code);
  expect(JSON.stringify(refused.body)).not.toContain(platformMessage);
});
