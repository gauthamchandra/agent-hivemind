# AGENTS.md

Guidance for AI coding agents working in this repository. `CLAUDE.md` is a symlink to this
file, so Claude Code, Cursor, and any other agent that reads `AGENTS.md` get the same rules.

**Human contributors should read [CONTRIBUTING.md](CONTRIBUTING.md) instead.** It is the
single source of truth for the quality bar and the PR process. This file covers agent-specific
mechanics only and defers to CONTRIBUTING.md on everything it also describes.

Cursor reads this file natively. Cursor Bugbot does **not** — it reads only
`.cursor/BUGBOT.md`, which carries the review-time versions of these rules.

## Skill precedence

When skills or plugins disagree, resolve in this order:

1. **This file and [CONTRIBUTING.md](CONTRIBUTING.md)** — repository rules always win.
2. **[write-for-humans](.agents/skills/write-for-humans/SKILL.md)** — default for code,
   commits, PRs, ADRs, and tickets.
3. **[asd-ste100](.agents/skills/asd-ste100/SKILL.md)** — only when the task is to
   disambiguate agent-facing English (tool descriptions, error messages, inter-agent
   instructions). Do not rewrite ordinary PR prose into STE by default.
4. **Vendored pstack skills** under `.agents/skills/` (`tdd`, `typescript-best-practices`,
   `principle-type-system-discipline`, `principle-boundary-discipline`, other `principle-*`,
   `unslop`) — opt-in slash/workflows. Encode the durable principles below in this file so
   quality does not depend on invoking them.
5. **pstack Cursor plugin** (`.cursor/settings.json`) — `/poteto-mode` and the rest of the
   plugin surface. Plugin-only; not required for non-Cursor harnesses.

Opt-in workflow skills, also under `.agents/skills/`:

- **[receiving-code-review](.agents/skills/receiving-code-review/SKILL.md)** — before
  implementing review suggestions.
- **[holistic-review-resolution](.agents/skills/holistic-review-resolution/SKILL.md)** —
  when addressing review comments, findings, or a repeated review iteration.
- **[ponytail](.agents/skills/ponytail/SKILL.md)** — when a coding task should stay
  the smallest change that still finishes it.
- **[domain-driven-development](.agents/skills/domain-driven-development/SKILL.md)** — when a
  change adds or reshapes a service, port, table, route, or CLI command, or a unit starts
  doing two jobs. It sits below the YAGNI rules in this file.

## Writing

Agents writing code, commits, pull requests, ADRs, and tickets follow
[write-for-humans](.agents/skills/write-for-humans/SKILL.md). Repository rules win
when they conflict.

## Pull request size

The limit is in [CONTRIBUTING.md](CONTRIBUTING.md#pull-requests).

## Pull request follow-through

After you open a pull request, stay with it until it is merged or closed. Do this
without waiting to be asked.

- Subscribe to that PR and to CI on its head branch. On GitHub that is
  `subscribe_github_pr` (scope `pr`) and `subscribe_github_ci`. Do not poll.
- When a review comment, Bugbot finding, or CI failure arrives, re-read the thread,
  fix what is valid, push to the same branch, and reply on the thread. If the comment
  is wrong, reply with the evidence and leave the code as it is.
- Re-subscribe when a subscription expires and the PR is still open.
- Do not merge, enable auto-merge, or resolve a review thread unless the human
  asked for that.

## agent-hivemind

A Bun + TypeScript service that coordinates AI coding agents. Product code lives under
`src/`: the record of groups, tasks, and sessions, the HTTP service, and the `hivemind`
client. [README.md](README.md) says what it is for and how to run it. Read
[docs/architecture.md](docs/architecture.md) before you move code between layers, and
[docs/state-machines.md](docs/state-machines.md) before you change a transition, a policy
rule, or a session's life.

## Commands

### Development

- `bun run dev` — start the service with watch mode
- `bun run start` — run the service once
- `bun run hivemind` — client for a running service

### Testing

- `bun test` — unit tests (`bun:test` only)
- `bun test --watch` — watch mode
- `bun run test:coverage` — coverage report (off by default)

### Code quality

- `bun run lint` — `tsc --noEmit` + Biome check
- `bun run lint:fix` — typecheck + Biome with writes
- `bun run format` — Biome format write
- `bun run format:check` — Biome format check

## Planning

For non-trivial work, do not start implementation until the caller has seen a short plan
and answered any questions it raised. The plan should state what will change, what will
not (known gaps and YAGNI cuts), which tests come first, and open design questions.

For a change that adds a service, port, table, route, or command, the plan also names the
domain term, the layer each new unit lives in, and the one reason each unit changes. See
[domain-driven-development](.agents/skills/domain-driven-development/SKILL.md).

A change that meets the ADR bar in [CONTRIBUTING.md](CONTRIBUTING.md#architecture-decisions)
is non-trivial by definition. The plan names the ADR: one it will add, or an accepted one that
already covers the change. Write a new ADR before the code that depends on it, in the same pull
request.

Docs, CI, lint/format config, and other infrastructure can skip this gate. An ADR is a doc, so
writing one skips the gate. The change it records does not. If the caller already answered the
design questions, do not re-ask — proceed.

## Migrations

Migrations are forward only and zero-downtime. Do not add a down migration, and do not call rollback in production. Correct a released change with a new forward migration. Add a constraint `NOT VALID` in one
migration and validate it in a later one, never in the same file.

Build an index on a table that already exists with `CREATE INDEX CONCURRENTLY`, in its own file named
`NNN_name.no-transaction.sql`, and put `DROP INDEX CONCURRENTLY IF EXISTS` for the same index before it.
Never use a plain `CREATE INDEX` on an existing table. An index on a table the same migration creates
stays in the normal file. The runner runs a `.no-transaction.sql` file one statement per call, split at
the `--> statement-breakpoint` lines, and `migrate.test.ts` checks the file's shape.

The decisions are recorded in [docs/adr/0001-forward-only-sql-migrations.md](docs/adr/0001-forward-only-sql-migrations.md)
and [docs/adr/0009-a-migration-that-cannot-run-in-a-transaction-lives-in-its-own-file.md](docs/adr/0009-a-migration-that-cannot-run-in-a-transaction-lives-in-its-own-file.md).

## Bun runtime

This project uses Bun as the primary runtime. Prefer:

- `bun <file>` over `node` / `ts-node`
- `bun test` over Jest / Vitest
- `bun build` over webpack / esbuild
- `bun install` over npm / pnpm / yarn
- `bun run <script>` over `npm run`
- `bunx` over `npx`
- Bun loads `.env` automatically — do not add `dotenv`

Prefer Bun and Web APIs (`Bun.serve`, `Bun.file`, `bun:sqlite`, built-in `WebSocket`) over
Node-shaped substitutes when they fit.

### TypeScript types

- Prefer `ReturnType<typeof setInterval>` / `ReturnType<typeof setTimeout>` over `NodeJS.Timeout`
- Prefer standard Web API types and `Bun.*` over `NodeJS.*`
- Prefer `unknown` over `any`
- Avoid non-null assertions (`!`); use narrowing or optional chaining

## Testing

**Pure Bun testing only.**

```ts
import { test, expect, mock, spyOn } from 'bun:test';
```

- Use `mock()` / `spyOn()` — never import `jest` from `bun:test`
- Co-locate tests as `*.test.ts` next to source
- Reset with `mockFunction.mockReset()`
- Every test needs at least one meaningful `expect()`
- Never use `expect(true).toBe(false)` as an unreachable sentinel — use `rejects`
- Never wrap assertions in `if` blocks (conditional asserts silently pass)
- Prefer exact matches and specific matchers over vague `toBeDefined()` when the value is known

### Shared test helpers

The rules are in [CONTRIBUTING.md](CONTRIBUTING.md). The mechanics:

- Open a database with `openMigratedDatabase()` from `@/testing/pglite.ts`. The first call in
  a file restores a migrated snapshot in about 100ms. Later calls in that file reuse the same
  instance. Teardown restores the migrated schema and clears the previous test's rows. Use
  `openEmptyDatabase()` only when the test needs no tables: the first call in a file costs
  about 650ms. Biome rejects `new PGlite(`.
- Check `src/testing/` before writing setup code. When a second test file needs the same
  boot, HTTP call, fixture, or polling loop, add it there.
- A preload hook (`src/testing/setup.ts`) runs teardown after each test. Register cleanup
  with `runAfterTest()` instead of closing or stopping at the end of the test, which a
  failed assertion skips.
- Do not use `test.concurrent`. PGlite is WASM on one thread, so it gives no speedup
  (measured), and the shared teardown assumes one test runs at a time.

### Concurrency

PGlite runs one transaction at a time, so `bun test` cannot show a race or a deadlock.

- Take locks in the order in [docs/architecture.md](docs/architecture.md#places-and-locks). The
  store throws when a transaction breaks it. A new store method that takes a row lock must be
  wrapped in `inLockOrder` (`src/storage/postgres/lock-order.ts`).
- A new `FOR UPDATE` path, or code that allocates the next number with `MAX(…) + 1`, needs a test
  with two connections in a `*.postgres.test.ts` file. CI runs those against a PostgreSQL
  server. A PGlite test that hides a row to imitate a race does not count.

### Test-driven development

For non-trivial, non-infrastructure changes, write the tests first, confirm they fail for
the right reason, then implement until they pass. Skip TDD for docs, CI, and lint/format
config.

Prove the change against the real artifact (run the code, read the value, inspect the
diff) — not a proxy or "it compiles."

## YAGNI / over-building

Stop at the first rung that holds. Be lazy about the solution, never about tests or
required structure.

Do not:

- Add something with no caller and no stated gap
- Reimplement a helper or pattern that already lives in this repo
- Hand-roll what Bun, the Web APIs, or an already-installed dependency already do
- Introduce an unrequested abstraction (single-implementation interfaces, factories for
  one product, wrappers around one-liners)
- Grow the diff by adding layers "for later"

Subtract dead code and redundant scaffolding before adding new structure.

## Prose budget

The diff already shows _what_ changed. Leave only what a maintainer cannot infer: why,
trade-offs, and known limits.

- PR free prose — at most about **three paragraphs**
- Commit body optional; if present, add why / trade-off / how verified — not a file list
- Review comments: the finding, or silence

## Commit sign-off

The sign-off line is in
[CONTRIBUTING.md](CONTRIBUTING.md#developer-certificate-of-origin-dco). Ask the human
who requested the work, and get an explicit sign-off before putting their name on the
commit. Do not assume it.

## Path aliases

- `@/*` — `src/*`

Relative imports within a module are fine. Prefer `@/` when crossing package roots under
`src/`.

## ADRs

An ADR records a significant architectural decision. It does not record a tunable setting, a small behavior change, or a release or packaging step. Publishing the release image, the public CLI download catalog, and refusing a client below the minimum version need no ADR. When it is unclear whether a change needs an ADR, do not write one. What counts as significant is in [CONTRIBUTING.md](CONTRIBUTING.md#architecture-decisions).

An ADR uses Michael Nygard's sections: title, status, context, decision, consequences. Include one concrete example in the decision. Do not add other headings.

When a doc explains a process of several steps, write the steps as a numbered list and include one mermaid diagram of that sequence. In an ADR the list and the diagram stay in the Decision section, and they do not get their own headings.

Name a later ADR only when it supersedes this one. That link sits on the old ADR. An ADR that only builds on an earlier one does not point forward. `src/docs/adr-links.test.ts` enforces this.

## Guidelines

- When a file starts doing every job in its area, split it on the boundaries it already has
- Dispatch an enum with several values with a switch, not a chain of equality checks
- Do not grow a function in application code past 100 lines, or a TypeScript file of application code past 300 lines. Tests are outside both caps
- Sign off every commit under the human who requested the work (see [CONTRIBUTING.md](CONTRIBUTING.md#developer-certificate-of-origin-dco))
- Prefer `bunx` over `npx`
- When moving code, do not leave diff-narration comments
- Avoid empty interfaces — use `Record<never, never>` or a concrete union
- Prefer padding blank lines between key statements for readability
- Use `substring()` instead of deprecated `substr()`
- Type-only imports: `import type { Foo } from './foo'`
- Prefer static imports over dynamic `await import()` unless there is a genuine need
- For numeric presence checks, use `value != null` (not truthiness — `0` is valid)
- Resolve "flag over parsed value over default" in the CLI parse layer, once. The command that consumes the value never re-implements the precedence
- A CLI command calls a named client method (`sendMessage`, `listInbox`). Route paths live only in the client
- Do not coin a status word unless the doc defines it and the code uses it. Two words for one thing become one
- Name a timestamp column `<field>_at` or `<field>_until`, and give every new table a `COMMENT ON TABLE`. `src/storage/postgres/schema-conventions.test.ts` enforces both
