# The connection row picks the platform adapter

## Status

Accepted on 14 December 2026. The code lands with this decision.

## Context

Startup used to build one simulated platform and ignore the adapter name it had saved on the connection. That was enough while the simulated adapter was the only implementation. A second adapter cannot share that shortcut. A restart that followed a newly set API key would attach a different platform to sessions the row already counts, and those sessions would keep the wrong platform reference.

The platform port already hides the vendor. The core still branches on capabilities, not on a platform name. What startup lacked was a way to read the name it had written.

## Decision

`connection` returns the saved adapter name with the connection id. Startup builds that adapter. A new database with `CURSOR_API_KEY` set saves `cursor` and talks to the Cursor Cloud Agents API. Without the key it saves `simulated`, which is what the tests and a local run use. A later start keeps the saved name. `cursor` with no key refuses to listen. `simulated` stays simulated even if a key is now present. Any other name refuses to listen.

For example, a process starts with `CURSOR_API_KEY` and saves a cursor connection. It stops. The next start has no key. The process does not listen, because serving that row from the simulated adapter would hand the existing sessions a different kind of platform reference.

The Cursor adapter reports `idempotent_start` and `usage_reading`. It does not report secret injection, a per-session ceiling, message-while-working, or wake-on-message. Archive ends an agent, so there is no pause a later message can reverse, and the reaper must not record one. The create call cannot combine a client-supplied agent id with a session secret, and create-run has no steer field, so an active run is busy. Role ceilings are empty: this phase was not given a token ceiling, and the adapter does not invent one. Usage is the sum of input, output, and cache tokens. End cancels an active run and archives the agent. The adapter never unarchives.

## Consequences

An existing data directory stays on the simulated adapter until a new directory is created with the key set. The key is the process environment, not a secret stored in the database.

Tests call the adapter against recorded responses. They do not call a live Cursor account. A live run can still disagree with those recordings if the API changes.

The core does not gain a branch on the name `cursor`. A platform that needs one is a change to the port, not a condition in the core.
