# An escalation asks the person who opened the group

## Status

Accepted on 14 December 2026. The code lands with this decision. It adds a way to ask a person and changes nothing that [ADR 0007](0007-a-job-lock-keeps-each-background-job-to-one-process.md) or [ADR 0008](0008-a-notification-is-one-signed-delivery-for-one-alert.md) decided. The escalation alert is still written under the session's own locks, the usage poll still keeps it open until the session ends, and a configured webhook still delivers that alert on the reminder clock.

## Context

`hivemind escalate` opens one `escalation` alert for a live or released session. The reason is capped at 1,024 bytes, and this service's own tokens are redacted from it. A group opens at most ten of these in an hour. That cap is a debounce for new alerts, so a rogue agent cannot keep opening them and buzzing the person's phone. Ten an hour still lets a session change its reason. A pending ask sits outside that cap: the same reason sends again. With a webhook configured, the usage poll sends that alert once and then every four hours for seven days. With no webhook, the alert row is the inbox.

That path can tell a person that a session is stuck. It cannot carry a person's answer back. The webhook delivery is the wrong record for an ask: ADR 0008 gives a delivery a reminder interval and an expiry, and an ask does not share that life.

A person usually has one phone number or one email address, so many agents share that one channel. Minting an address for each agent is out of scope. Five agents that need help, in a group of fifty, still reach that one address. A later reply lands in one shared inbox. An agent may read that inbox itself, or a future mailman may dispatch it. That dispatch can deliver a reply to the wrong agent. This change does not read the inbox, does not add the mailman, and does not route a reply. It does not clear the alert because a person wrote something.

## Decision

A human channel is the port the service calls to ask a person. It has one method, `ask`. `ask` resolves only after the outside system has accepted the send. The service does not import a channel SDK and does not name a channel product. The program that talks to the person lives in another repository.

When a channel is configured, one escalation runs in this order:

1. The service redacts its own tokens from the reason. It refuses the call if the session cannot escalate. A new alert is refused once the group has opened ten escalations in the hour. A session that already has an alert can still update the reason or retry a pending ask.
2. In the transaction it already holds, it opens or updates the `escalation` alert and writes one `human_asks` row. The row is pending: `opened_at` is set and `accepted_at` is null. A new reason while that row is pending updates it. The same reason leaves the row as it is.
3. The transaction commits. The service does not call anyone inside it.
4. The service calls `ask`.
5. If `ask` resolves, and the row is still pending with the reason that was sent, the service sets `accepted_at`. If `ask` rejects, or the reason no longer matches, the row stays pending.
6. The same reason, while the row is pending, calls `ask` again with the same attempt id. A new reason calls `ask` only when that update changed a row. After `accepted_at` is set, a later escalate does not call `ask`.

```mermaid
sequenceDiagram
  participant Session
  participant Service
  participant Channel
  Session->>Service: escalate
  Service->>Service: commit the alert and the pending ask
  Service->>Channel: ask
  alt the send is accepted and the reason is unchanged
    Channel-->>Service: resolve
    Service->>Service: set accepted_at
  else the send is rejected, or the reason changed
    Channel-->>Service: reject, or the reason no longer matches
    Service->>Service: leave the ask pending
  end
```

There is no silence timer, and the row has no `unanswered_at`. An alert has one attempt.

With no channel configured, the service writes no attempt. Escalate opens or updates the alert and nothing else, which is the behavior ADR 0007 describes. The webhook in ADR 0008 is unchanged, and a deployment can run the webhook, the human channel, both, or neither.

The service finds the person who opened the group, and the ask names that person. This change does not assign a conversation id. The service does not route a reply to an agent and does not clear the escalation alert.

A log line or an error from this path carries the attempt id and an error code. It does not carry the channel address, a secret, the reason, or reply text.

For example, a live implementer on the group "billing" escalates because the invoice table needs a unique key. The service inserts the escalation alert and attempt `hask_01HZ6K2Q8N7P4R3S5T7VWXYZ12`, pending, then commits, then calls `ask` with that attempt, the alert, the session, the group name, the person who opened the group, and the reason. The outside system accepts the send, and the service sets `accepted_at` because the row is still pending with that reason. If the send is refused, that same attempt stays pending, and the same reason calls `ask` again with it. The service does not route a later sentence back to the agent, and the alert stays open until the session ends.

## Consequences

A pending retry of the same reason can send the ask twice. The outside system does not read `human_asks`, so it cannot drop the second send. That is the cost of keeping the attempt in this service's database and the send outside it.

An accepted attempt is not asked again. A session that is still stuck after the person has been asked still has the alert, and the webhook if one is configured.

A failed ask is `unavailable`. The log and the error name the attempt id and that code. They do not repeat the reason the session wrote.
