<!--
Thanks for contributing. Please skim CONTRIBUTING.md before filling this in.
-->

## What does this change?

<!-- One or two sentences. What behaviour is different after this PR? -->

## Why?

<!-- The "why", not the "what" — the diff already shows what changed. -->

Closes #

---

## Testing

- [ ] Tests added or updated, co-located as `*.test.ts` when behaviour changed
- [ ] `bun test` passes
- [ ] `bun run lint` is clean — **zero errors and zero warnings**
- [ ] Error paths tested when relevant, not just happy paths
- [ ] No conditional assertions, no `expect(true).toBe(false)` sentinels, every test has a meaningful `expect()`

**How did you verify this?**

<!-- Commands run, output checked — whatever you actually did. -->

---

## Contribution declarations

- [ ] **All commits are signed off under my identity.** Humans use `git commit -s`. Cloud agents keep their own git identity so GitHub can verify the signature, and put me on `Co-authored-by` and `Signed-off-by`. By signing off I certify the [DCO](https://developercertificate.org/) — I have the right to submit this under AGPL-3.0-only — **and that I have read and stand behind every line of it.**

- [ ] **ADR.** This change meets no bar in [Architecture decisions](https://github.com/gauthamchandra/agent-hivemind/blob/main/CONTRIBUTING.md#architecture-decisions), or it adds an ADR under `docs/adr/`, or an accepted ADR already covers it and this description names that ADR. A tunable setting, a small behavior change, or a release or packaging step needs no ADR, including publishing the release image, the public CLI download catalog, and refusing a client below the minimum version. When the bar is unclear, do not add one.

- [ ] **AI disclosure.** Tick this box if an AI tool wrote or substantially shaped any part of this change (implementation, tests, or this description).
