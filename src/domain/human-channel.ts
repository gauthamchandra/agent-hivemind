import type { AlertId, HumanAskId, PersonId, SessionId, WorkspaceId } from '@/domain/ids.ts';

const loggedFailureCode = /^[A-Za-z0-9_]{1,64}$/;

/**
 * One attempt to ask the person who opened a group about an escalation.
 *
 * <p>The attempt is pending while {@code acceptedAt} is null. {@code ownerPersonId} is the person
 * who opened the group. The service does not route a reply and does not clear the alert.
 */
export type HumanAsk = {
  id: HumanAskId;
  workspaceId: WorkspaceId;
  alertId: AlertId;
  sessionId: SessionId;
  ownerPersonId: PersonId;
  groupName: string;
  reason: string;
  openedAt: string;
  acceptedAt: string | null;
};

/**
 * The channel did not accept an ask.
 *
 * <p>The code is safe to log. A code that is not that shape becomes {@code unknown}, so an address,
 * a secret, the reason, or a person's id cannot be stored on the error.
 */
export class AskNotAccepted extends Error {
  readonly failureCode: string;

  constructor(attemptId: HumanAskId, failureCode: string) {
    const code = loggedFailureCode.test(failureCode) ? failureCode : 'unknown';

    super(`Human ask ${attemptId} was not accepted (${code}).`);
    this.name = 'AskNotAccepted';
    this.failureCode = code;
  }
}
