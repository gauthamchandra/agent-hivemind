# Versions and releases

A push to `main` runs [`.github/workflows/release.yml`](../.github/workflows/release.yml). The
workflow mints a token for the shared releaser app, the GitHub App Kinglet already uses, and
passes that token to release-please. The owner renames that app, and both repositories
mint a token from that one app. Renaming keeps the same app id and private key. The workflow
names the app through the secrets `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY`.

When the commits since the last release include a version bump, release-please opens one pull
request titled `chore: release X.Y.Z`. Later pushes to `main` update that pull request until
it is merged. A merge whose commits are only documentation, chores, refactors, or tests does
not open a new release pull request on its own.

The pull request sets the version in `package.json` and `.release-please-manifest.json`, and
writes the notes in `CHANGELOG.md`. A `feat:` commit bumps the minor version. A `fix:` commit
bumps the patch version. A `feat!:` commit or a `BREAKING CHANGE:` footer bumps the major
version. Documentation, chores, refactors, and tests stay out of the changelog.

Merging that pull request is what publishes the release. release-please tags `vX.Y.Z` and
opens a GitHub Release whose notes are the new changelog section. The same workflow run then
builds the repository `Dockerfile` and pushes
`ghcr.io/gauthamchandra/agent-hivemind:X.Y.Z`. That run also compiles the `hivemind` command
for five targets and uploads those files to the GitHub Release. The git tag is the versioned
artifact a self-hoster checks out. The image tag is that same version, without the `v` prefix.

```bash
git fetch origin tag v0.1.0
git checkout v0.1.0
```

`CHANGELOG.md` at that tag is the same text as the GitHub Release.

The first publish creates the GHCR package. GitHub starts that package private. The owner
sets it public once, the same way Kinglet's package is public, so a host can pull
`ghcr.io/gauthamchandra/agent-hivemind:X.Y.Z` with no registry secret.

A hosted Fly.io deploy keeps its current configuration and its current trigger. This
workflow does not call it.

## CLI download catalog

`GET /hivemind-cli/catalog` is a public list of the compiled `hivemind` binaries and their
hashes. It needs no credential. It does not read User-Agent, and it does not redirect. The
caller already knows its operating system and CPU, picks the matching entry, and downloads
that file. This service does not serve the bytes.

Each entry names `os` (`darwin`, `windows`, or `linux`), `arch` (`x64` or `arm64`), the
asset `name`, a GitHub versioned-download `url`, and the SHA-256 `sha256` of that asset.
The `url` and the `sha256` come from the same GitHub Release payload, so a first-install
hash check still matches after a newer release while this service reuses that payload.
The five assets are:

| Target      | Asset name                 |
| ----------- | -------------------------- |
| macOS x64   | `hivemind-darwin-x64`      |
| macOS arm64 | `hivemind-darwin-arm64`    |
| Windows x64 | `hivemind-windows-x64.exe` |
| Linux x64   | `hivemind-linux-x64`       |
| Linux arm64 | `hivemind-linux-arm64`     |

Linux builds are the glibc targets. There is no Windows arm64 binary and no musl binary.
`v0.1.0` has none of these assets. Until a later release uploads them, the catalog returns
`{ "binaries": [] }`.

The hash is GitHub's SHA-256 `digest` on each uploaded asset, returned as hex without the
`sha256:` prefix. The catalog copies that digest and GitHub's `browser_download_url` from
the latest GitHub Release, because the container image of a release is built before those
files are uploaded. The service reuses that GitHub read for five minutes, so a public
catalog stays inside GitHub's unauthenticated read limit. Concurrent callers share one
in-flight read. A GitHub read that fails makes the catalog unavailable.

A **minimum supported client version** is the oldest `hivemind` release the running service
still accepts. It lives in the code. The first value is `0.1.0`. The `hivemind` command sends
the release it is running in the `hivemind-client-version` header on every request, including
`GET` and enroll.

A session route the `hivemind` command calls, including `POST /v1/session/enroll` and
`GET /v1/models`, refuses a missing, unreadable, or older version with HTTP 400 and
`error.code` `unsupported_client`. `details.minimum` is the minimum version. `details.catalog`
is `/hivemind-cli/catalog`. The message names the minimum, `GET /hivemind-cli/catalog`, and
the SHA-256 hash check. `GET /healthz`, `GET /readyz`, `GET /hivemind-cli/catalog`, bootstrap,
`POST /v1/groups`, and group mail stay open without that header.

First install checks that hash. An upgrade after `unsupported_client` checks that hash on first
install and on that later update.

1. Read `GET /hivemind-cli/catalog`.
2. Pick the entry whose `os` and `arch` match this machine.
3. Download `url`.
4. Hash those bytes with SHA-256.
5. Compare that value to `sha256`. A mismatch stops first install and that upgrade.
6. On macOS and Linux, mark the file executable before running it.

```mermaid
sequenceDiagram
  participant C as Caller
  participant S as hivemind-svc
  participant G as GitHub Release
  C->>S: GET /hivemind-cli/catalog
  S->>G: read the latest release assets, download URLs, and digests
  G-->>S: names, versioned urls, and sha256 digests
  S-->>C: binaries with url and sha256
  C->>C: pick os and arch
  C->>G: download url
  G-->>C: the file for that release
  C->>C: SHA-256 the bytes
  alt the hash does not match
    C->>C: stop
  else the hash matches
    C->>C: keep the binary
  end
```

## Upgrade or pin hivemind

A session that receives `unsupported_client` upgrades from the catalog, or pins a release or a
commit, then retries.

Auto-upgrade:

1. Read `GET /hivemind-cli/catalog`.
2. Pick the entry whose `os` and `arch` match this machine.
3. Download `url`.
4. Hash those bytes with SHA-256 and compare that value to `sha256`. A mismatch stops.
5. Replace the installed binary, mark it executable on macOS and Linux, and retry the command.

Pin a specific release:

1. Download `https://github.com/gauthamchandra/agent-hivemind/releases/download/vX.Y.Z/<asset>`.
2. Read that release's asset digest, or the hash published with that release.
3. Check the hash the same way. The public catalog lists only the latest release, so a pin
   cannot use the catalog hash for an older tag.

Pin a specific commit:

1. There is no compiled binary for an arbitrary commit. Check out that commit and run
   `bun run hivemind`, or compile `src/cli/main.ts`.
2. If a file is downloaded for that pin, hash it and compare it to a hash obtained with the
   pin. A mismatch stops.

Until a release after the catalog job uploads the five assets, the catalog returns
`{ "binaries": [] }`. Auto-upgrade cannot download a binary before that release.

```mermaid
sequenceDiagram
  participant A as Session
  participant S as hivemind-svc
  participant G as GitHub Release
  A->>S: hivemind request with hivemind-client-version
  alt version is supported
    S-->>A: the route response
  else version is missing, unreadable, or below the minimum
    S-->>A: 400 unsupported_client
    A->>S: GET /hivemind-cli/catalog
    S-->>A: binaries with url and sha256
    A->>G: download url, or a pinned release asset
    G-->>A: the file
    A->>A: SHA-256 the bytes and compare
    A->>S: retry with the upgraded or pinned client
  end
```

## Before the first run

Install that same GitHub App on this repository, then set the Actions secrets `RELEASE_APP_ID`
and `RELEASE_APP_PRIVATE_KEY` to the app's id and private key. Kinglet's release workflow
already uses those two secrets for this app. Until the secrets are set, the token step fails
and no release pull request opens.

## Example

`package.json` is `0.0.1`. On 22 November 2026, `main` at `8afb4c5` has feature commits and no
breaking change, so the first release pull request is `chore: release 0.1.0`. Its changelog
lists those features, including "Hold one lock while pending migrations run". Merging that
pull request tags `v0.1.0`. A self-hoster checks out `v0.1.0` and reads `CHANGELOG.md`.
A later release, after this publish job is on `main`, also pushes
`ghcr.io/gauthamchandra/agent-hivemind` tagged with that release version. A later release,
after the CLI publish job is on `main`, also uploads the five `hivemind` binaries, and
`GET /hivemind-cli/catalog` then lists them.
