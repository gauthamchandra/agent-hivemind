# A hosted process runs in a container on Postgres and listens on all interfaces

## Status

Accepted on 19 December 2026. The code has not landed yet. This decision builds on [ADR 0001](0001-forward-only-sql-migrations.md) and [ADR 0012](0012-the-connection-row-picks-the-platform-adapter.md) and changes nothing those records decided: migrations stay forward-only plain SQL, and the connection row still picks the platform adapter.

## Context

A host needs an image it can run, a record that survives a restart, a Cursor key on a new database, and a listen address the host can reach. Today the service has no container image, startup always opens the in-process Postgres, and the HTTP server binds loopback only. A process that listens on `127.0.0.1` inside a container is unreachable from the host. An in-process record on the container filesystem disappears when that filesystem is reset.

[ADR 0001](0001-forward-only-sql-migrations.md) already says a deployed installation applies the same migration scripts to PostgreSQL. The server driver exists and is tested. Startup does not call it. [ADR 0012](0012-the-connection-row-picks-the-platform-adapter.md) already says a new database with `CURSOR_API_KEY` saves `cursor`, and without the key it saves `simulated`. A saved `simulated` row stays simulated when a key is added later.

The service currently reads no database URL. `HIVEMIND_POSTGRES_URL` is a CI test variable. Hosts commonly inject `DATABASE_URL`.

## Decision

A hosted process is a container image built from the repository `Dockerfile`. The image exposes the service port and sets `HOST=0.0.0.0` so the host can reach it. The process binds `HOST`. Unset or blank `HOST` keeps `127.0.0.1`.

When `DATABASE_URL` is set to a non-blank connection string, startup opens that Postgres server, applies the migrations from ADR 0001, and does not start the in-process Postgres. When `DATABASE_URL` is unset or blank, startup keeps the in-process Postgres, including `HIVEMIND_DATA`. The service does not read `HIVEMIND_POSTGRES_URL`. A test run does not read `DATABASE_URL`.

Cursor enablement stays on `CURSOR_API_KEY` only. A blank key is unset. ADR 0012 still picks the adapter.

A hosted start of an empty database with `DATABASE_URL` set runs in this order:

1. Start the process with `HIVEMIND_RESPONSE_KEY` and `DATABASE_URL`. `CURSOR_API_KEY` is optional and still follows ADR 0012.
2. Startup migrates that Postgres server.
3. On the first start of that empty database, startup saves the connection from ADR 0012.
4. The HTTP server binds `HOST`, which the image sets to `0.0.0.0`, on the exposed port.

```mermaid
sequenceDiagram
  participant Host
  participant Process
  participant Postgres
  Host->>Process: start with HIVEMIND_RESPONSE_KEY and DATABASE_URL
  Process->>Postgres: migrate
  Process->>Postgres: save the connection row on first start
  Process->>Host: listen on HOST 0.0.0.0
```

For example, a container starts with `DATABASE_URL` pointing at a Postgres server, `CURSOR_API_KEY` set, `PORT` `8080`, and `HOST` `0.0.0.0`. On the first start of that empty database, it migrates that server, saves a `cursor` connection, and answers `/healthz` on `0.0.0.0:8080`. The same image started with `DATABASE_URL` unset would open the in-process Postgres instead. A local `bun run start` with `HOST` unset or blank still listens on `127.0.0.1`.

## Consequences

Local tests stay on the in-process Postgres. A test run does not read `DATABASE_URL`, because a shell that exports it for another project would otherwise point the suite at an unrelated server and apply forward-only migrations to it. `HIVEMIND_POSTGRES_URL` remains the CI test variable.

A container that still bound loopback would be unreachable from the host. The image therefore sets the hosted bind. A local run keeps loopback so the local process is not reachable from the network.

The first start of an empty Postgres database writes the connection row. Without `CURSOR_API_KEY` that row is `simulated`. Adding the key later does not switch that row, because ADR 0012 still holds.

This decision does not add a deploy, a host config file, or a second platform adapter.
