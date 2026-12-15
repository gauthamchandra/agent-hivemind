import { expect, spyOn, test } from 'bun:test';
import { escalateSession } from '@/core/escalate.ts';
import { endSession } from '@/core/session-end.ts';
import { escalationCap } from '@/domain/background-jobs.ts';
import { HivemindError } from '@/domain/errors.ts';
import { AskNotAccepted, type HumanAsk } from '@/domain/human-channel.ts';
import { defaultWorkspaceId } from '@/domain/ids.ts';
import type { HumanChannel } from '@/ports/human-channel.ts';
import { team } from '@/testing/team.ts';
import { runAfterTest } from '@/testing/teardown.ts';

type Ctx = Awaited<ReturnType<typeof team>>;

type AskSnapshot = {
  ask: HumanAsk;
  alertPresent: boolean;
  rowExists: boolean;
  stillPending: boolean;
  storedReason: string | null;
};

const attemptIdPattern = /^hask_[0-9A-HJKMNP-TV-Z]{26}$/;

function escalate(ctx: Ctx, reason: string) {
  return escalateSession(ctx.deps, {
    workspaceId: defaultWorkspaceId,
    sessionId: ctx.planner.id,
    reason,
  });
}

function recordingChannel(
  ctx: Ctx,
  seen: AskSnapshot[],
  decide: (ask: HumanAsk) => void | Promise<void>
): HumanChannel {
  return {
    async ask(ask) {
      const alert = await ctx.deps.store.transact(tx =>
        tx.openAlertByKey('escalation', ctx.planner.id)
      );
      const pending = await ctx.db.query<{ reason: string; accepted_at: unknown }>(
        `SELECT reason, accepted_at FROM human_asks WHERE id = $1`,
        [ask.id]
      );
      const row = pending.rows[0];

      seen.push({
        ask,
        alertPresent: alert !== null && alert.id === ask.alertId,
        rowExists: row !== undefined,
        stillPending: row !== undefined && row.accepted_at == null,
        storedReason: row === undefined ? null : row.reason,
      });
      await decide(ask);
    },
  };
}

async function attempts(ctx: Ctx) {
  const result = await ctx.db.query<{ id: string; reason: string; accepted_at: unknown }>(
    `SELECT id, reason, accepted_at FROM human_asks WHERE session_id = $1 ORDER BY opened_at, id`,
    [ctx.planner.id]
  );

  return result.rows;
}

async function withChannel(decide: (ask: HumanAsk) => void | Promise<void> = () => undefined) {
  const ctx = await team();
  const seen: AskSnapshot[] = [];

  ctx.deps.humanChannel = recordingChannel(ctx, seen, decide);

  return { ctx, seen };
}

test('a live session with a channel records one pending attempt and asks once', async () => {
  const reason = 'The invoice table needs a unique key.';
  const { ctx, seen } = await withChannel();
  const alert = await escalate(ctx, reason);
  const stored = await attempts(ctx);

  expect(seen).toHaveLength(1);
  expect(seen[0]?.ask.reason).toBe(reason);
  expect(seen[0]?.ask.id).toMatch(attemptIdPattern);
  expect(seen[0]?.ask.alertId).toBe(alert.id);
  expect(seen[0]?.ask.sessionId).toBe(ctx.planner.id);
  expect(seen[0]?.ask.groupName).toBe(ctx.opened.group.name);
  expect(seen[0]?.ask.ownerPersonId).toBe(ctx.opened.group.owner_person_id);
  expect(seen[0]?.alertPresent).toBe(true);
  expect(seen[0]?.rowExists).toBe(true);
  expect(seen[0]?.stillPending).toBe(true);
  expect(stored).toHaveLength(1);
  expect(stored[0]?.id).toBe(seen[0]?.ask.id);
  expect(stored[0]?.accepted_at).not.toBeNull();
});

test('the same reason does not ask again once the attempt is accepted', async () => {
  const { ctx, seen } = await withChannel();

  await escalate(ctx, 'I am blocked on a decision.');
  await escalate(ctx, 'I am blocked on a decision.');

  expect(seen).toHaveLength(1);
});

test('the same reason asks again with the same attempt id while it is pending', async () => {
  let accept = false;
  const { ctx, seen } = await withChannel(() => {
    if (!accept) throw new Error('The send was refused.');
  });

  await expect(escalate(ctx, 'Same reason.')).rejects.toMatchObject({ code: 'unavailable' });
  accept = true;
  await escalate(ctx, 'Same reason.');

  expect(seen).toHaveLength(2);
  expect(seen[1]?.ask.id).toBe(seen[0]?.ask.id);
  expect(seen.map(snapshot => snapshot.ask.reason)).toEqual(['Same reason.', 'Same reason.']);
  expect(await attempts(ctx)).toHaveLength(1);
});

test('a new reason updates the pending attempt, and a new reason after accept does not ask', async () => {
  let accept = false;
  const { ctx, seen } = await withChannel(() => {
    if (!accept) throw new Error('The send was refused.');
  });

  await expect(escalate(ctx, 'First reason.')).rejects.toMatchObject({ code: 'unavailable' });
  accept = true;
  await escalate(ctx, 'Second reason.');

  expect(seen.map(snapshot => snapshot.ask.reason)).toEqual(['First reason.', 'Second reason.']);
  expect(seen[1]?.ask.id).toBe(seen[0]?.ask.id);
  expect(seen[1]?.storedReason).toBe('Second reason.');
  expect((await attempts(ctx))[0]?.reason).toBe('Second reason.');

  const asked = seen.length;

  await escalate(ctx, 'Third reason.');

  expect(seen).toHaveLength(asked);
  expect((await attempts(ctx))[0]?.reason).toBe('Second reason.');
  expect(
    (await ctx.deps.store.transact(tx => tx.openAlertByKey('escalation', ctx.planner.id)))?.reason
  ).toBe('Third reason.');
});

test('an ended session records no attempt and asks nothing', async () => {
  const { ctx, seen } = await withChannel();

  await endSession(ctx.deps, ctx.platforms, {
    workspaceId: defaultWorkspaceId,
    sessionId: ctx.planner.id,
    actor: { kind: 'service' },
    reason: 'The planner is done.',
  });

  await expect(escalate(ctx, 'Too late.')).rejects.toMatchObject({ code: 'unauthenticated' });
  expect(seen).toEqual([]);
  expect(await attempts(ctx)).toEqual([]);
});

test('a session that asked to end records no attempt and asks nothing', async () => {
  const { ctx, seen } = await withChannel();

  await ctx.db.query(`UPDATE sessions SET end_requested_at = now() WHERE id = $1`, [
    ctx.planner.id,
  ]);

  await expect(escalate(ctx, 'Too late.')).rejects.toMatchObject({ code: 'session_not_active' });
  expect(seen).toEqual([]);
  expect(await attempts(ctx)).toEqual([]);
});

test('a group at its hourly cap records no attempt and asks nothing', async () => {
  const { ctx, seen } = await withChannel();
  const openedAt = ctx.deps.clock.now().toISOString();

  for (let index = 0; index < escalationCap; index += 1) {
    await ctx.db.query(
      `INSERT INTO alerts (
         id, workspace_id, group_id, rule, target_id, severity, reason, opened_at, last_seen_at
       ) VALUES ($1, $2, $3, 'escalation', $4, 'critical', 'Earlier.', $5::timestamptz,
                 $5::timestamptz)`,
      [
        `alr_${ctx.opened.group.id}_${index}`,
        defaultWorkspaceId,
        ctx.opened.group.id,
        `ses_${ctx.opened.group.id}_${index}`,
        openedAt,
      ]
    );
  }

  await expect(escalate(ctx, 'One more.')).rejects.toMatchObject({ code: 'rate_limited' });
  expect(seen).toEqual([]);
  expect(await attempts(ctx)).toEqual([]);
});

test('no channel configured records no attempt', async () => {
  const ctx = await team();
  const alert = await escalate(ctx, 'I am blocked on a decision.');
  const stored = await attempts(ctx);

  expect(stored).toEqual([]);
  expect(alert.reason).toBe('I am blocked on a decision.');
  expect(
    (await ctx.deps.store.transact(tx => tx.openAlertByKey('escalation', ctx.planner.id)))?.id
  ).toBe(alert.id);
});

test('a rejected ask leaves the alert and the pending attempt, and resolving ask accepts it', async () => {
  let accept = false;
  const { ctx, seen } = await withChannel(() => {
    if (!accept) throw new Error('The send was refused.');
  });

  await expect(escalate(ctx, 'Blocked.')).rejects.toMatchObject({ code: 'unavailable' });

  const pending = await attempts(ctx);
  const alert = await ctx.deps.store.transact(tx =>
    tx.openAlertByKey('escalation', ctx.planner.id)
  );

  expect(alert?.reason).toBe('Blocked.');
  expect(pending).toHaveLength(1);
  expect(pending[0]?.accepted_at ?? null).toBeNull();
  expect(seen[0]?.stillPending).toBe(true);

  accept = true;
  await escalate(ctx, 'Blocked.');

  const accepted = await attempts(ctx);

  expect(accepted).toHaveLength(1);
  expect(accepted[0]?.id).toBe(pending[0]?.id);
  expect(accepted[0]?.accepted_at ?? null).not.toBeNull();
});

test('a resolved ask stays pending when the reason changes while the send is in flight', async () => {
  const { ctx, seen } = await withChannel(async ask => {
    await ctx.db.query('UPDATE human_asks SET reason = $2 WHERE id = $1', [
      ask.id,
      'A newer reason.',
    ]);
  });

  await escalate(ctx, 'The reason that was sent.');

  const stored = await attempts(ctx);

  expect(seen).toHaveLength(1);
  expect(stored).toHaveLength(1);
  expect(stored[0]?.reason).toBe('A newer reason.');
  expect(stored[0]?.accepted_at ?? null).toBeNull();
});

test('a new reason is not asked when the pending update changes no row', async () => {
  const { ctx, seen } = await withChannel();

  await escalate(ctx, 'First reason.');
  expect(seen).toHaveLength(1);

  const store = ctx.deps.store;
  const transact = store.transact.bind(store);

  store.transact = work =>
    transact(async tx =>
      work({
        ...tx,
        humanAskForAlert: async alertId => {
          const ask = await tx.humanAskForAlert(alertId);

          if (ask === null) return null;

          return { ...ask, acceptedAt: null, reason: 'First reason.' };
        },
        updateHumanAskReason: async () => false,
      })
    );

  await escalate(ctx, 'Second reason.');

  const stored = await attempts(ctx);

  expect(seen).toHaveLength(1);
  expect(stored[0]?.reason).toBe('First reason.');
  expect(stored[0]?.accepted_at ?? null).not.toBeNull();
});

test('a reason update changes no row once the attempt is accepted', async () => {
  const { ctx, seen } = await withChannel();

  await escalate(ctx, 'First reason.');

  const id = seen[0]?.ask.id;

  expect(id).toMatch(attemptIdPattern);

  if (id === undefined) throw new Error('expected an attempt');

  const changed = await ctx.deps.store.transact(tx =>
    tx.updateHumanAskReason(id, 'Second reason.')
  );

  expect(changed).toBe(false);
  expect((await attempts(ctx))[0]?.reason).toBe('First reason.');
});

test('a failed ask reports an id and an error code without the reason, reply, address, or secret', async () => {
  const reason = 'The invoice table needs a unique key';
  const reply = 'Use invoice_number, unique, not null';
  const address = 'https://people.example/ask';
  const secret = 'super-secret-value';
  const leaked = [reason, reply, address, secret];
  const ctx = await team();
  const warned = spyOn(console, 'warn').mockImplementation(() => undefined);

  runAfterTest(() => warned.mockRestore());
  ctx.deps.humanChannel = {
    async ask() {
      throw new Error(`POST ${address} failed for ${reason}: ${reply} (${secret})`);
    },
  };

  const error = await escalate(ctx, reason).then(
    () => {
      throw new Error('The ask should have failed.');
    },
    (caught: unknown) => caught
  );

  expect(error).toBeInstanceOf(HivemindError);

  if (!(error instanceof HivemindError)) throw new Error('expected a HivemindError');

  const stored = await attempts(ctx);
  const attemptId = stored[0]?.id;

  expect(attemptId).toMatch(attemptIdPattern);

  if (attemptId === undefined) throw new Error('expected an attempt id');

  const rendered = `${error.message}\n${error.stack ?? ''}\n${JSON.stringify(error.details)}`;
  const logged = warned.mock.calls
    .flat()
    .map(part => String(part))
    .join('\n');

  expect(error.code).toBe('unavailable');
  expect(error.cause).toBeUndefined();
  expect(error.details).toEqual({ attempt_id: attemptId });
  expect(rendered).toContain(attemptId);
  expect(logged).toContain(attemptId);
  expect(logged).toContain('unavailable');

  for (const secretText of leaked) {
    expect(rendered).not.toContain(secretText);
    expect(logged).not.toContain(secretText);
  }
});

test('a failed ask logs the channel error code with the attempt id', async () => {
  const reason = 'The invoice table needs a unique key';
  const address = 'https://people.example/ask';
  const secret = 'super-secret-value';
  const ctx = await team();
  const warned = spyOn(console, 'warn').mockImplementation(() => undefined);
  let personId = '';

  runAfterTest(() => warned.mockRestore());
  ctx.deps.humanChannel = {
    async ask(ask) {
      personId = ask.ownerPersonId;

      throw new AskNotAccepted(ask.id, 'timeout');
    },
  };

  const error = await escalate(ctx, reason).then(
    () => {
      throw new Error('The ask should have failed.');
    },
    (caught: unknown) => caught
  );
  const stored = await attempts(ctx);
  const attemptId = stored[0]?.id;
  const logged = warned.mock.calls
    .flat()
    .map(part => String(part))
    .join('\n');

  expect(attemptId).toMatch(attemptIdPattern);
  expect(error).toBeInstanceOf(HivemindError);
  expect((error as HivemindError).code).toBe('unavailable');
  expect(logged).toContain(`Human ask ${attemptId} was not accepted (timeout).`);
  expect(logged).not.toContain(address);
  expect(logged).not.toContain(secret);
  expect(logged).not.toContain(reason);
  expect(logged).not.toContain(personId);
});
