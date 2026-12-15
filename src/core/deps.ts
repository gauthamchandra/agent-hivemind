import type { IdFactory, PersonId, SessionId } from '@/domain/ids.ts';
import type { SessionRole } from '@/domain/model.ts';
import type { Clock } from '@/ports/clock.ts';
import type { HumanChannel } from '@/ports/human-channel.ts';
import type { RandomSource } from '@/ports/random.ts';
import type { Store } from '@/ports/storage.ts';

export type ServiceDeps = {
  store: Store;
  clock: Clock;
  random: RandomSource;
  ids: IdFactory;
  /** Encrypts replayed responses. It comes from configuration and is not stored. */
  responseKey: string;
  /** How long a closed group is kept. Startup resolves this once. */
  closedGroupRetentionMs: number;
  /** Asks a person about an escalation. Absent means escalate only opens the alert. */
  humanChannel?: HumanChannel;
};

export type ReportActor =
  | { kind: 'session'; sessionId: SessionId; role?: SessionRole; live?: boolean }
  | { kind: 'person'; personId: PersonId }
  | { kind: 'service' };
