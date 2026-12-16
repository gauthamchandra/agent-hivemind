# The next read fetches the model catalog when its stored row is missing or stale

## Status

Accepted on 16 December 2026. The code lands with this decision. It adds to [ADR 0012](0012-the-connection-row-picks-the-platform-adapter.md) and changes nothing that ADR decided: the connection row still names the adapter, and the core still does not branch on the platform's name.

## Context

A later start will name a model id. The platform is the source of those ids, and the adapter is already the only code that talks to the platform. Asking on every read would tie that read to a live call. A timer, a second store, or a cache outside the database would add a moving part this service does not have. The connection row already names the adapter, so the core does not need the platform's name to ask for the list.

How long a stored row stays fresh is a setting. Changing that duration does not change where the list lives or what fetches it.

## Decision

A model catalog is the list of model ids the connection's adapter last returned. The service stores that list in `model_catalog`, one row per connection, with `fetched_at` set from the service clock when the row is written.

A read loads the catalog in this order. The read and the write are separate transactions, and the ask sits between them:

1. Read the stored row.
2. When the row is present and still fresh, return its ids. The read does not call the platform.
3. When no row is stored, or the row is stale, ask the adapter's `listModels`. The ask runs outside the database transaction.
4. Replace the row with the ids the adapter returned and the time of this write, then return those ids.

```mermaid
sequenceDiagram
  participant Reader
  participant Service
  participant Database
  participant Adapter
  Reader->>Service: load the catalog
  Service->>Database: read model_catalog
  alt the row is present and still fresh
    Database-->>Service: stored ids
    Service-->>Reader: stored ids
  else no row, or the row is stale
    Service->>Adapter: listModels
    Adapter-->>Service: ids
    Service->>Database: replace the row
    Service-->>Reader: fetched ids
  end
```

An empty list is a stored catalog, so a later read does not fetch again while the row is fresh. Nothing fetches the catalog on a timer.

For example, a read finds no row for the connection and stores `composer-2`. While that row is still fresh, a read returns only `composer-2`, even though the platform now also offers `composer-3`. Once the row is stale, a read asks the adapter and stores both.

## Consequences

A failed fetch leaves the previous row in place, and the error reaches the caller, so the next read tries again. When no row was stored, the table stays empty and the caller gets the error.

Two overlapping reads can both fetch. The write that commits last replaces the row, including when its fetch started first.

Until a caller loads the catalog, the table stays empty. Session start does not read the catalog.
