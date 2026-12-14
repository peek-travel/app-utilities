# Project Guidelines

`@peektravel/app-utilities` is a small, dependency-light TypeScript **library**
that wraps the Peek "backoffice" GraphQL gateway. It was extracted from the
Peek Pro Autopilot connector so the connector can become a thin consumer.
Callers only ever touch `PeekAccessService`, the per-resource services it hands
out, and the clean data models — never raw GraphQL.

> **⚠️ Never bump the package version on your own.** Do not change `version` in
> `package.json` (or any file that mirrors it) as part of doing the work. When you
> are about to open a PR, **ask the user** whether they want to bump the version
> and, if so, to which new version — then apply exactly that. See
> [`.claude/versioning.md`](./.claude/versioning.md) for the mechanics.

- If anything about a request is unclear or ambiguous, ask for clarification
  before starting any work. Don't guess at intent or proceed on assumptions when
  the goal, scope, or approach is uncertain.
- Before making any changes, review `docs/internal/ARCHITECTURE.md`. After the
  code changes, update it for major changes (new resources, new triads, changed
  public surface).

## Working conventions

Detailed, load-bearing rules live under `.claude/`. Read the one that matches
your task:

- [`.claude/how-to-write-documentation.md`](./.claude/how-to-write-documentation.md)
  — format for all consumer-facing docs: **no implementation details** and
  **ASD-STE100** (Simplified Technical English). Follow it for `changelog.md`,
  `docs/changelogs/*`, `llms.txt`, `README.md`, `docs/external/*`, and the
  caller-facing copy in `docs/html/*.html`.
- [`.claude/docs-sync.md`](./.claude/docs-sync.md) — which docs to keep in sync
  with the code (external guides, the interactive HTML reference, `ui.html`, the
  split changelog, the generated HTML changelog, the `gql-cli` harness).
- [`.claude/architecture.md`](./.claude/architecture.md) — the three-file triad,
  the access-service surface, dependency-light rule, NodeNext ESM, dual build.
- [`.claude/pii.md`](./.claude/pii.md) — `fullCustomerAccess`, the PII switch.
  Read before touching bookings, reviews, waivers, or payments.
- [`.claude/coding-standards.md`](./.claude/coding-standards.md) — const strings,
  helper extraction, `Promise.all`, pure converters, service-layer validation.
- [`.claude/versioning.md`](./.claude/versioning.md) — when and how to bump.
- [`.claude/build-and-test.md`](./.claude/build-and-test.md) — npm scripts,
  sandbox quirks, the coverage gate, and the review checklist.

@.claude/how-to-write-documentation.md
@.claude/docs-sync.md
@.claude/architecture.md
@.claude/pii.md
@.claude/coding-standards.md
@.claude/versioning.md
@.claude/build-and-test.md
