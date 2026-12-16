# The model catalog is cached for twelve hours

## Status

Accepted on 16 December 2026. The code lands with this decision.

## Context

A later start will name a model id. The platform is the source of those ids, and the adapter is already the only code that talks to it. Asking on every read would tie that read to a live call. A timer, a second store, or a cache outside Postgres would add a moving part this service does not have. The connection row already names the adapter ([ADR 0012](0012-the-connection-row-picks-the-platform-adapter.md)), so the core does not need the platform's name to ask for the list.

## Decision

A model catalog is the list of model ids the connection's adapter last returned, stored in `model_catalog` with the time the service stored it. `loadModelCatalog` returns that list when `fetched_at` is not more than 12 hours before the service clock. It asks the adapter's `listModels` when no row is stored, or when `fetched_at` is older than 12 hours, and replaces the row. The ask is outside the database transaction. An empty list is still a stored catalog. A model the platform adds during those 12 hours is absent until the next fetch. Session start does not read the catalog.

For example, at 09:00 the table has no row for the connection. A read stores `composer-2` with `fetched_at` 09:00. At 15:00 the platform also offers `composer-3`. A read still returns only `composer-2`. At 21:00:00.001, more than 12 hours after 09:00, a read stores both.

The Cursor adapter fetches with `GET /v1/models` and keeps each item's `id`. It does not keep aliases or parameters. The simulated adapter returns no ids.

## Consequences

A failed fetch leaves the previous row in place and the error reaches the caller, so the next read tries again. Two overlapping reads can both fetch. The write that commits last replaces the row, including when its fetch started first. Nothing refreshes the catalog on a timer. Until a caller loads it, the table stays empty. Session start still accepts a session that does not name a model.
