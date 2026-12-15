import type { AlertId, HumanAskId, PersonId, SessionId, WorkspaceId } from '@/domain/ids.ts';

/**
 * One attempt to ask the person who opened a group about an escalation.
 *
 * <p>The attempt is pending while {@code acceptedAt} is null. {@code ownerPersonId} is that
 * person. Several agents that name the same person share one conversation. The service does not
 * route a reply and does not clear the alert.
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
