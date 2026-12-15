import type { HumanAsk } from '@/domain/human-channel.ts';

/**
 * The way one escalation reaches a person.
 *
 * <p>{@code ask} resolves only after the outside system has accepted the send. A rejection leaves
 * the attempt pending.
 */
export interface HumanChannel {
  ask(ask: HumanAsk): Promise<void>;
}
