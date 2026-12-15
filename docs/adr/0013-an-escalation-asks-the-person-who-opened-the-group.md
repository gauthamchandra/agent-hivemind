# An escalation asks the person who opened the group

## Status

Accepted on 14 December 2026. The code lands with this decision. It adds a way to ask a person and changes nothing that [ADR 0007](0007-a-job-lock-keeps-each-background-job-to-one-process.md) or [ADR 0008](0008-a-notification-is-one-signed-delivery-for-one-alert.md) decided. The escalation alert is still written under the session's own locks, the usage poll still keeps it open until the session ends, and a configured webhook still delivers that alert on the reminder clock.

## Context

`hivemind escalate` opens one `escalation` alert for a live or released session. The reason is capped at 1,024 bytes, and this service's own tokens are redacted from it. A group opens at most ten of these in an hour. With a webhook configured, the usage poll sends that alert once and then every four hours for seven days. With no webhook, the alert row is the inbox.

That path can tell a person that a session is stuck. It cannot carry a person's answer back. The webhook delivery is the wrong record for an ask: ADR 0008 gives a delivery a reminder interval and an expiry, and an ask does not share that life. The service does not route a reply to an agent, and it does not clear the alert because a person wrote something.

## Decision

A human channel is the port the service calls to ask a person. It has one method, `ask`. `ask` resolves only after the outside system has accepted the send. The service does not import a channel SDK and does not name a channel product. The program that talks to the person lives in another repository.

`escalateSession` writes the alert and, when a channel is configured, one row in `human_asks`, in the transaction it already holds. The row is pending: `opened_at` is set and `accepted_at` is null. The service calls `ask` only after that transaction commits. When `ask` resolves, the service sets `accepted_at` only if the row is still pending and its reason is still the reason that was sent. When `ask` rejects, the row stays pending. A later escalate with the same reason calls `ask` again with the same attempt id. A new reason while the row is pending updates that row, and `ask` is called only when that update changes a row. After `accepted_at` is set, a later escalate does not call `ask`, whether the reason is the same or new. There is no silence timer, and the row has no `unanswered_at`. An alert has one attempt.

With no channel configured, the service writes no attempt. Escalate opens or updates the alert and nothing else, which is the behavior ADR 0007 describes. The webhook in ADR 0008 is unchanged, and a deployment can run the webhook, the human channel, both, or neither.

The service finds the person who opened the group, and the ask names that person. This change does not assign a conversation id. The service does not route a reply to an agent and does not clear the escalation alert.

A log line or an error from this path carries the attempt id and an error code. It does not carry the channel address, a secret, the reason, or reply text.

For example, a live implementer on the group "billing" escalates because the invoice table needs a unique key. The service inserts the escalation alert and attempt `hask_01HZ6K2Q8N7P4R3S5T7VWXYZ12`, pending, then commits, then calls `ask` with that attempt, the alert, the session, the group name, the person who opened the group, and the reason. The outside system accepts the send, and the service sets `accepted_at` because the row is still pending with that reason. If the send is refused, that same attempt stays pending, and the same reason calls `ask` again with it. The service does not route a later sentence back to the agent, and the alert stays open until the session ends.

## Consequences

A pending retry of the same reason can send the ask twice. The outside system does not read `human_asks`, so it cannot drop the second send. That is the cost of keeping the attempt in this service's database and the send outside it.

An accepted attempt is not asked again. A session that is still stuck after the person has been asked still has the alert, and the webhook if one is configured.

A failed ask is `unavailable`. The log and the error name the attempt id and that code. They do not repeat the reason the session wrote.
