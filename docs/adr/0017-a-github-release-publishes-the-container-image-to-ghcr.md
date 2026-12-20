# A GitHub Release publishes the container image to GHCR

## Status

Accepted on 20 December 2026. The code lands with this decision. It builds on [ADR 0016](0016-a-hosted-process-runs-in-a-container-on-postgres-and-listens-on-all-interfaces.md) and changes nothing that ADR decided: a hosted process is still the repository Dockerfile image.

## Context

[ADR 0016](0016-a-hosted-process-runs-in-a-container-on-postgres-and-listens-on-all-interfaces.md) decided that a hosted process is a container image built from the repository `Dockerfile`. A host can run that image only after a registry holds it. Today the release workflow tags `vX.Y.Z` and opens a GitHub Release. It does not build or push a container.

GitHub Container Registry (`ghcr.io`) is the registry this repository can publish to with the workflow token. A first package there starts private. A host that pulls a public image needs no registry secret.

## Decision

When release-please creates a GitHub Release, the same workflow run publishes `ghcr.io/gauthamchandra/agent-hivemind`, tagged with that release version and without the git `v` prefix. The publish job logs in with `GITHUB_TOKEN` and `packages: write`. It does not deploy, and it does not call a host.

The publish runs in this order:

1. A push to `main` runs release-please.
2. When that run creates a GitHub Release, the publish job checks out the new tag.
3. The job builds the repository `Dockerfile` and pushes the version tag to GHCR.

```mermaid
sequenceDiagram
  participant Main
  participant ReleasePlease
  participant PublishJob
  participant GHCR
  Main->>ReleasePlease: push
  ReleasePlease->>PublishJob: GitHub Release created
  PublishJob->>PublishJob: checkout the release tag
  PublishJob->>GHCR: push ghcr.io/gauthamchandra/agent-hivemind:X.Y.Z
```

For example, merging `chore: release 0.2.0` tags `v0.2.0`, opens that GitHub Release, and pushes `ghcr.io/gauthamchandra/agent-hivemind:0.2.0`. Opening or updating the release pull request does not publish an image.

## Consequences

The first publish creates a private GHCR package. The owner sets that package public once, so a host can pull the version tag with no registry secret.

A skipped publish job does not fail the release run. The job therefore depends on the release-please job, and it runs only when that job reports that a release was created.

This decision does not add a deploy, a host config file, or a `latest` tag. Tag `v0.1.0` already exists and has no image until a later release.
