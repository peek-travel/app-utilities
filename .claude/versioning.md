# Versioning

**Never bump the `version` on your own.** Do not change `version` in
`package.json` — or any file that mirrors it — as part of doing the work. The
package versions independently of the connector, and the maintainer decides when
and how far to bump.

**When you are preparing a PR, ask the user** whether they want to bump the
version and, if so, to exactly which new version. Do nothing to the version
unless they say to. If they decline, leave every version literal untouched and
keep new changelog entries under a `## Unreleased` heading.

To help the user decide, you may suggest a level based on the most significant
change in the PR (but still wait for their answer before applying it):

- **major** — a breaking change: a removed/renamed public export, a changed
  method signature or return shape, an altered default, or anything a consumer
  must update their code for (i.e. anything you'd tag `[breaking]` in
  `changelog.md`).
- **minor** — new caller-visible capability with no break: a new service,
  method, model, field, or option; a new deprecation.
- **patch** — a caller-visible fix with no new surface, or a release that only
  carries internal work (refactors, tests, docs, build).

`0.0.0` is the pre-release placeholder and cannot be re-published once a real
version ships.

Only **when the user has asked for a specific bump**: set the version once (never
mid-stream while iterating), so the branch carries exactly one bump, and move
everything that names the version together in that same commit:

- `package.json` `version`
- `package-lock.json` — the two root `version` fields (lines ~3 and ~9)
- `VERSION` in `src/version.ts` — the single, front-and-center source of truth
  for the running version. It feeds the outbound `x-peek-sdk: js-<version>`
  header and the Peek GraphQL `?sdk=js-<version>` query param (both derive
  from it via `SDK_VERSION` in `src/internal/sdk-headers.ts`, which just
  re-exports it). `test/version.test.ts` is a drift guard that fails if it does
  not equal `package.json#version`.
- `changelog.md` — rename the `## Unreleased` heading to the new version, so the
  entries ship under the version that actually contains them, and fix any
  version literal quoted in those entries.
- **Archive the outgoing minor on a minor (or major) bump.** When the new
  version starts a **new `major.minor`** (e.g. `1.3.x` → `1.4.0`, or `1.x` →
  `2.0.0`), move the *entire previous* minor series out of `changelog.md` into a
  new `docs/changelogs/<major>-<minor>-x.md` (e.g. `1-3-x.md`). The archive file
  gets a `# Changelog — <major>.<minor>.x` title and a one-line note linking back
  to `../../changelog.md`, followed by that minor's version blocks newest-first
  (each separated by `---`). Then `changelog.md` keeps only the new version (its
  `## Unreleased`/first release) and gains a new bullet at the **top** of the
  "Older versions" list linking the just-archived minor
  (`- [<major>.<minor>.x](docs/changelogs/<major>-<minor>-x.md)`). A **patch**
  bump archives nothing — the new patch just joins its minor in `changelog.md`.
  Either way, **regenerate the HTML** (`node scripts/build-changelog-html.mjs`,
  which now also emits `docs/html/changelogs/*.html`) and commit all of it
  together.
