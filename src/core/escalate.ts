import { severityOf } from '@/core/alert-severity.ts';
import type { ServiceDeps } from '@/core/deps.ts';
import {
  refuseInactiveSession,
  requireBoundedText,
  requireRoot,
  requireTask,
} from '@/core/record-checks.ts';
import { lockOwned } from '@/core/session-lock.ts';
import type { AlertRecord } from '@/domain/background-jobs.ts';
import { escalationCap, escalationWindowMs } from '@/domain/background-jobs.ts';
import { HivemindError } from '@/domain/errors.ts';
import { AskNotAccepted, type HumanAsk } from '@/domain/human-channel.ts';
import type { GroupId, SessionId, WorkspaceId } from '@/domain/ids.ts';
import { redactCredentials } from '@/domain/message.ts';
import type { SessionRecord } from '@/domain/model.ts';
import { formatTime } from '@/domain/time.ts';
import { requireAllowed } from '@/policy/policy.ts';
import type { UnitOfWork } from '@/ports/storage.ts';

const reasonLimitBytes = 1024;

/**
 * Open an alert that asks a person to look at this session, or update the reason of the one it
 * already has.
 *
 * <p>An escalation is the one alert that a request writes instead of the usage poll, so it is
 * written under the session's own locks, not under a job lock. The poll only keeps it open and
 * clears it. A session that sends the same reason again leaves the alert as it is, and a group
 * opens at most {@link escalationCap} escalations an hour, so a group whose sessions all escalate
 * cannot flood the alerts.
 *
 * <p>When a human channel is configured, the same transaction records one pending attempt and
 * {@code ask} runs after commit. {@code ask} resolving sets {@code acceptedAt} only when the row
 * is still pending and the reason is still the one that was sent. A rejection leaves the attempt
 * pending: the same reason retries that attempt, and a new reason updates the row. A reason update
 * that changes no row does not ask. After the attempt is accepted, a later call does not ask. With
 * no channel, no attempt is recorded.
 *
 * <p>The reason is capped in bytes, and only this service's own tokens are redacted from it.
 */
export async function escalateSession(
  deps: ServiceDeps,
  input: { workspaceId: WorkspaceId; sessionId: SessionId; reason: string }
): Promise<AlertRecord> {
  const reason = redactCredentials(requireBoundedText(input.reason, 'reason', reasonLimitBytes));

  const recorded = await deps.store.transact(async tx => {
    const session = await lockOwned(tx, input.workspaceId, input.sessionId);

    refuseSessionThatCannotEscalate(session);
    await requireAllowedToEscalate(tx, session);

    const now = deps.clock.now();
    const existing = await tx.openAlertByKey('escalation', session.id);
    const alert =
      existing === null
        ? await openWithinTheCap(deps, tx, session, reason, now)
        : await updateReason(tx, existing, reason, now);
    const ask = await askToSend(deps, tx, session, alert, reason, now);

    return { alert, ask };
  });

  if (recorded.ask !== null) await sendAsk(deps, recorded.ask);

  return recorded.alert;
}

function refuseSessionThatCannotEscalate(session: SessionRecord): void {
  refuseInactiveSession(session, {
    lives: ['starting', 'ended', 'start_failed'],
    message: 'This session cannot escalate.',
  });
}

async function requireAllowedToEscalate(tx: UnitOfWork, session: SessionRecord): Promise<void> {
  const task = await requireTask(tx, session.workspace_id, session.task_id, session.group_id);
  const root = await requireRoot(tx, session.workspace_id, session.group_id);

  requireAllowed({
    role: session.role,
    action: 'escalate',
    released: session.life === 'released',
    taskKind: task.parent_id === null ? 'root' : 'child',
    taskState: task.state,
    relation: 'own',
    rootState: root.state,
    targetRole: session.role,
    targetStartedByCaller: false,
    targetTaskClosed: false,
  });
}

async function openWithinTheCap(
  deps: ServiceDeps,
  tx: UnitOfWork,
  session: SessionRecord,
  reason: string,
  now: Date
): Promise<AlertRecord> {
  await refuseWhenGroupOpenedItsEscalations(tx, session.group_id, now);

  return openEscalation(deps, tx, session, reason, now);
}

/**
 * Record the attempt this escalation should send, or nothing when no channel is configured or the
 * attempt is already accepted.
 */
async function askToSend(
  deps: ServiceDeps,
  tx: UnitOfWork,
  session: SessionRecord,
  alert: AlertRecord,
  reason: string,
  now: Date
): Promise<HumanAsk | null> {
  if (deps.humanChannel === undefined) return null;

  const existing = await tx.humanAskForAlert(alert.id);

  if (existing !== null && existing.acceptedAt !== null) return null;

  if (existing !== null) {
    if (existing.reason !== reason) {
      const updated = await tx.updateHumanAskReason(existing.id, reason);

      if (!updated) return null;
    }

    return { ...existing, reason };
  }

  const group = await tx.lockGroup(session.workspace_id, session.group_id);

  if (group === null) {
    throw new HivemindError('not_found', 'No group with that identifier is in this workspace.');
  }

  const ask: HumanAsk = {
    id: deps.ids.humanAsk(),
    workspaceId: session.workspace_id,
    alertId: alert.id,
    sessionId: session.id,
    ownerPersonId: group.owner_person_id,
    groupName: group.name,
    reason,
    openedAt: formatTime(now),
    acceptedAt: null,
  };

  await tx.insertHumanAsk(ask);

  return ask;
}

/**
 * Hand the attempt to the channel. Resolving marks it accepted when the row is still pending and
 * the reason is still the one that was sent. A rejection leaves it pending.
 */
async function sendAsk(deps: ServiceDeps, ask: HumanAsk): Promise<void> {
  const channel = deps.humanChannel;

  if (channel === undefined) return;

  try {
    await channel.ask(ask);
  } catch (error) {
    // A channel error can carry the reason, an address, or a secret. Log only a safe code.
    const code = error instanceof AskNotAccepted ? error.failureCode : 'unavailable';

    console.warn(`Human ask ${ask.id} was not accepted (${code}).`);

    throw new HivemindError('unavailable', 'The ask was not accepted.', { attempt_id: ask.id });
  }

  await deps.store.transact(tx =>
    tx.acceptHumanAsk(ask.id, ask.reason, formatTime(deps.clock.now()))
  );
}

async function updateReason(
  tx: UnitOfWork,
  existing: AlertRecord,
  reason: string,
  now: Date
): Promise<AlertRecord> {
  if (existing.reason === reason) return existing;

  const lastSeenAt = formatTime(now);

  await tx.updateAlertReason(existing.id, reason, lastSeenAt);

  return { ...existing, reason, lastSeenAt };
}

async function refuseWhenGroupOpenedItsEscalations(
  tx: UnitOfWork,
  groupId: GroupId,
  now: Date
): Promise<void> {
  const opened = await tx.countEscalations(
    groupId,
    formatTime(new Date(now.getTime() - escalationWindowMs))
  );

  if (opened < escalationCap) return;

  console.warn(
    `Group ${groupId} opened its ${escalationCap} escalations for the hour, so another one is refused`
  );

  throw new HivemindError('rate_limited', 'This group has opened its escalations for the hour.');
}

async function openEscalation(
  deps: ServiceDeps,
  tx: UnitOfWork,
  session: SessionRecord,
  reason: string,
  now: Date
): Promise<AlertRecord> {
  const openedAt = formatTime(now);
  const alert: AlertRecord = {
    id: deps.ids.alert(),
    workspaceId: session.workspace_id,
    groupId: session.group_id,
    rule: 'escalation',
    targetId: session.id,
    severity: severityOf('escalation'),
    reason,
    openedAt,
    lastSeenAt: openedAt,
    clearedAt: null,
    notifiedAt: null,
  };

  await tx.insertAlert(alert);

  return alert;
}
