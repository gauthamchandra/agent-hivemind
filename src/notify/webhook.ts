import { HivemindError } from '@/domain/errors.ts';
import { checkWebhookTarget, refusePlainHttpThroughProxy } from '@/notify/address.ts';
import { postSigned, type SignedPostOptions } from '@/notify/signed-post.ts';
import type { Notification, Notifier } from '@/ports/notifier.ts';

export { webhookSignature } from '@/notify/signed-post.ts';

export type WebhookOptions = {
  url: string;
  secret: string;
  timeoutMs?: number;
  fetch?: SignedPostOptions['fetch'];
  lookupHost?: SignedPostOptions['lookupHost'];
  /** For tests only: a certificate to trust in addition to the system's, so a test server can answer over https. */
  trustedCertificate?: string;
  /** For tests only: replaces the check that an address is public, so a test server on loopback can answer over https. */
  checkAddresses?: SignedPostOptions['checkAddresses'];
};

/**
 * Make a notifier that sends each notification as one signed POST.
 *
 * <p>The body is a flat object whose every value is a string, because a Slack Workflow webhook
 * trigger takes only flat key-value pairs. The whole delivery, from the name lookup to the headers
 * of the response, is cut off after {@code timeoutMs}, so a host that never answers cannot hold the
 * run that sends it. A redirect is refused.
 *
 * <p>The request connects to an address that was checked and verifies the certificate against the
 * original host name. On https the Host header carries that name without the port, because Bun
 * checks the certificate against the Host header and the port would make every name fail.
 * Keeping the port and checking the name afterwards with {@code checkServerIdentity} does not
 * work either: Bun then sends the request before it rejects a certificate for another name. A
 * failure names an error code or a status, never the address, the host, or the body.
 */
export function createWebhookNotifier(options: WebhookOptions): Notifier {
  return {
    deliver(notification) {
      return postSigned(
        signedOptions(options, notification),
        JSON.stringify(bodyOf(notification)),
        notification.sentAt
      );
    },
  };
}

/**
 * Read the webhook from the environment. No address means no notifier. An address needs a secret,
 * and an address that can never be safe stops the service at startup. The address is never put in
 * a message, because a Slack workflow address is a secret.
 */
export function webhookNotifierFromEnv(env: Record<string, string | undefined>): Notifier | null {
  const url = env.HIVEMIND_WEBHOOK_URL;

  if (url === undefined || url === '') return null;

  const secret = env.HIVEMIND_WEBHOOK_SECRET;

  if (secret === undefined || secret === '') {
    throw new HivemindError('unavailable', 'HIVEMIND_WEBHOOK_SECRET is not set.');
  }

  if (!URL.canParse(url)) {
    throw new HivemindError('unavailable', 'HIVEMIND_WEBHOOK_URL is not a valid address.');
  }

  try {
    checkWebhookTarget(new URL(url));
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'The webhook address is not valid.';

    throw new HivemindError(
      'unavailable',
      reason.replace('The webhook address', 'HIVEMIND_WEBHOOK_URL')
    );
  }

  refusePlainHttpThroughProxy(new URL(url), env, 'HIVEMIND_WEBHOOK_URL');

  return createWebhookNotifier({ url, secret });
}

function signedOptions(options: WebhookOptions, notification: Notification): SignedPostOptions {
  return {
    url: options.url,
    secret: options.secret,
    subject: 'webhook',
    payload: 'notification',
    extraHeaders: { 'hivemind-delivery': notification.deliveryId },
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.lookupHost === undefined ? {} : { lookupHost: options.lookupHost }),
    ...(options.trustedCertificate === undefined
      ? {}
      : { trustedCertificate: options.trustedCertificate }),
    ...(options.checkAddresses === undefined ? {} : { checkAddresses: options.checkAddresses }),
  };
}

function bodyOf(notification: Notification): Record<string, string> {
  return {
    delivery_id: notification.deliveryId,
    sent_at: notification.sentAt,
    reminder: notification.reminder ? 'true' : 'false',
    workspace_id: notification.workspaceId,
    group_id: notification.groupId ?? '',
    group_name: notification.groupName ?? '',
    alert_id: notification.alertId,
    target_id: notification.targetId,
    rule: notification.rule,
    severity: notification.severity,
    summary: notification.summary,
    action: notification.action,
    task_title: notification.taskTitle ?? '',
    session_role: notification.sessionRole ?? '',
    session_address: notification.sessionAddress ?? '',
    open_for: notification.openFor,
    reason: notification.reason ?? '',
  };
}
