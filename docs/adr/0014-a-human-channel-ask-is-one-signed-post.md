# A human-channel ask is one signed post

## Status

Accepted on 14 December 2026. The code lands with this decision. It builds on [ADR 0013](0013-an-escalation-asks-the-person-who-opened-the-group.md) and [ADR 0008](0008-a-notification-is-one-signed-delivery-for-one-alert.md). It does not supersede either. The attempt is still recorded and accepted as ADR 0013 decides, and a webhook delivery is still the signed notification ADR 0008 decides.

## Context

ADR 0013 adds a human channel with one method, `ask`. `ask` runs after the alert transaction commits, and it resolves only after the outside system has accepted the send. The program that talks to the person lives in another repository. ADR 0013 does not say how this service reaches that program.

The webhook is the wrong call. ADR 0008 gives it a flat body for a Slack Workflow trigger, a reminder clock, and a row in `alert_deliveries`. An ask is one attempt, not a reminder. A deployment can run the webhook, the human channel, both, or neither, so the ask cannot borrow the webhook's address or its secret.

The address is typed by an operator. The same facts ADR 0008 records apply here: the address can be a secret, and the service must not become a way to reach a private network. The body names the person who opened the group and repeats the reason the session wrote. A log that copies the address, the secret, or that body would publish them.

## Decision

`HIVEMIND_HUMAN_CHANNEL_URL` is the ask address. Unset or empty, there is no channel. Escalate writes the alert and no attempt, which is the behavior ADR 0013 describes when no channel is configured. A set address requires `HIVEMIND_HUMAN_CHANNEL_SECRET`. A missing secret stops startup. The secret is not `HIVEMIND_WEBHOOK_SECRET`. Each direction can be on alone, and rotating one does not rotate the other.

After the alert transaction commits, the client POSTs one JSON object. The keys are `attempt_id`, `workspace_id`, `alert_id`, `session_id`, `owner_person_id`, `group_name`, `reason`, and `opened_at`. Every value is a string. The signature is the webhook's construction: HMAC-SHA256 over `timestamp.body`, in `hivemind-timestamp` and `hivemind-signature` (`v1=` plus the hex). The timestamp is the time of the send.

The address check is the one ADR 0008 states, called again before the request. https is required, except http to a loopback host, and that http address is refused while `HTTP_PROXY` would send it in the clear. A private, loopback, or link-local target is refused, including an address a name resolves to. The client connects to an address that passed the check and does not follow a redirect. A URL that can never be safe stops startup. The call is cut off after 10 seconds, the same limit as a webhook delivery.

A response from 200 to 299 resolves `ask`, and 204 is the acceptance this contract uses. Any other status, a redirect, a failed connection, or a timeout rejects. The attempt stays pending, as ADR 0013 decides. The service does not route a reply, does not assign a conversation id, and does not clear the escalation alert.

A log line carries the attempt id and the channel's error code, such as a timeout, an HTTP status, or a refused address. A failure that does not carry that code is logged as unavailable, so the log does not copy an address, a secret, the body, the reason, or the person's id. The caller still receives unavailable and the attempt id.

For example, a live implementer on the group "billing" escalates because the invoice table needs a unique key. The service commits the alert and attempt `hask_01HZ6K2Q8N7P4R3S5T7VWXYZ12`, then POSTs that ask to the configured URL with `hivemind-signature` over the timestamp and the raw body. The receiver returns 204, and the service sets `accepted_at`. If the URL is `https://10.0.0.1/asks`, startup stops. The error says the address is not a public network, and it does not include `10.0.0.1` or the secret. No request is sent.

## Consequences

A pending retry can POST the same attempt twice. The receiver does not read `human_asks`, so it cannot drop the second POST. That is the cost ADR 0013 already records.

The person id and the reason are in the body the receiver gets. They are not in the service log. A receiver that stores the body should treat it as an internal channel, as ADR 0008 says of the webhook reason.

The webhook still sends the escalation alert on its own clock when `HIVEMIND_WEBHOOK_URL` is set. This POST does not replace that delivery.

On https the Host header carries the host name without the port, for the same Bun certificate check ADR 0008 records.

No reply route is added. Nothing in this service imports or deploys the program that talks to the person.
