import { HivemindError } from '@/domain/errors.ts';
import type { HumanAsk } from '@/domain/human-channel.ts';
import { formatTime } from '@/domain/time.ts';
import { checkWebhookTarget, refusePlainHttpThroughProxy } from '@/notify/address.ts';
import { failureCode, postSigned, type SignedPostOptions } from '@/notify/signed-post.ts';
import type { HumanChannel } from '@/ports/human-channel.ts';

export type HumanChannelOptions = {
  url: string;
  secret: string;
  timeoutMs?: number;
  fetch?: SignedPostOptions['fetch'];
  lookupHost?: SignedPostOptions['lookupHost'];
  /** For tests only: a certificate to trust in addition to the system's. */
  trustedCertificate?: string;
  /** For tests only: replaces the check that an address is public. */
  checkAddresses?: SignedPostOptions['checkAddresses'];
};

/**
 * The HTTP client for one human channel.
 *
 * <p>{@code ask} POSTs the attempt after the alert transaction has committed. It resolves only
 * when the receiver answers 200 to 299. The address is checked again before the request, and the
 * call is cut off after 10 seconds. A rejection leaves the attempt pending. The thrown error
 * names the attempt id and an error code. It does not name the address, the secret, the body, or
 * the person.
 */
export function createHumanChannel(options: HumanChannelOptions): HumanChannel {
  return {
    async ask(ask) {
      try {
        await postSigned(
          signedOptions(options),
          JSON.stringify(bodyOf(ask)),
          formatTime(new Date())
        );
      } catch (error) {
        throw new Error(`Human ask ${ask.id} was not accepted (${failureCode(error)}).`);
      }
    },
  };
}

/**
 * Read the human channel from the environment. No address means no channel, and escalate only
 * writes the alert. An address needs its own secret, and an address the webhook would refuse
 * stops startup. The message names the variable and does not repeat the address.
 */
export function humanChannelFromEnv(env: Record<string, string | undefined>): HumanChannel | null {
  const url = env.HIVEMIND_HUMAN_CHANNEL_URL;

  if (url === undefined || url === '') return null;

  const channelSecret = env.HIVEMIND_HUMAN_CHANNEL_SECRET;

  if (channelSecret === undefined || channelSecret === '') {
    throw new HivemindError('unavailable', 'HIVEMIND_HUMAN_CHANNEL_SECRET is not set.');
  }

  if (!URL.canParse(url)) {
    throw new HivemindError('unavailable', 'HIVEMIND_HUMAN_CHANNEL_URL is not a valid address.');
  }

  const target = new URL(url);

  try {
    checkWebhookTarget(target);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'The webhook address is not valid.';

    throw new HivemindError(
      'unavailable',
      reason.replace('The webhook address', 'HIVEMIND_HUMAN_CHANNEL_URL')
    );
  }

  refusePlainHttpThroughProxy(target, env, 'HIVEMIND_HUMAN_CHANNEL_URL');

  return createHumanChannel({ url, secret: channelSecret });
}

function signedOptions(options: HumanChannelOptions): SignedPostOptions {
  return {
    url: options.url,
    secret: options.secret,
    subject: 'human channel',
    payload: 'ask',
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.lookupHost === undefined ? {} : { lookupHost: options.lookupHost }),
    ...(options.trustedCertificate === undefined
      ? {}
      : { trustedCertificate: options.trustedCertificate }),
    ...(options.checkAddresses === undefined ? {} : { checkAddresses: options.checkAddresses }),
  };
}

function bodyOf(ask: HumanAsk): Record<string, string> {
  return {
    attempt_id: ask.id,
    workspace_id: ask.workspaceId,
    alert_id: ask.alertId,
    session_id: ask.sessionId,
    owner_person_id: ask.ownerPersonId,
    group_name: ask.groupName,
    reason: ask.reason,
    opened_at: ask.openedAt,
  };
}
