# Documentation sync rules

> All consumer-facing doc **copy** (changelog, `llms.txt`, `README.md`,
> `docs/external/*`, and the caller-facing strings in `docs/html/*.html`) must
> follow the format in [`how-to-write-documentation.md`](./how-to-write-documentation.md):
> **no implementation details** and **ASD-STE100** (Simplified Technical English).

- **Keep the external guides in sync.** If you change the pricing engine/override
  surface (`PricingService`, the `src/models/peek/pricing.ts` models, or the
  products `currency` field), update `docs/external/pricing-api.md` — it documents
  that API for consumers and must not drift. Likewise `docs/webhooks.md` for the
  webhook surface and `llms.txt` for any change to the public entry points.
- **Keep the interactive HTML reference in sync.** `docs/html/peek.html`,
  `docs/html/cng.html`, and `docs/html/acme.html` are self-contained, interactive
  reference docs (left-nav, filter, light/dark toggle) for the top-level service
  classes and the data models each returns — `peek.html` covers the Peek domain,
  `cng.html` the CNG domain, `acme.html` the ACME domain. Whenever you add,
  remove, rename, or change a **service class**, a **public service method** (its
  name, parameters, return type, PII gating, validation, or error behavior), or a
  **data model** (any field, its type, or nullability) in the matching domain, you
  MUST update the corresponding HTML file in the same change so it never drifts
  from the code. The content lives in the `render({ … })` data object near the
  bottom of each file — edit the `services` and `models` arrays; service- and
  model-name references in signatures/types auto-link, so use the exact exported
  type names. Do not log these doc updates in `changelog.md` (they are not a
  caller-facing API change). The three files MUST stay structurally identical:
  same `<head>`, CSS, and `render()` renderer — **only** the `render({ … })` data
  object differs between them. When you change the renderer or styling, apply the
  identical change to all three. The load-bearing conventions the renderer and
  data must follow:
  - **Ordering is automatic — do not hand-order the arrays.** The renderer sorts
    at runtime: the root `*AccessService` (e.g. `PeekAccessService`) is always
    pinned first, every other service class is listed alphabetically, and every
    data model is listed alphabetically. Both the left-nav and the cards use this
    order. Just add a new entry anywhere in the array; it sorts into place.
  - **Only the root access service shows a `Constructor`.** Per-resource service
    classes are never constructed directly by callers, so document them with an
    `obtain` field naming the access-service accessor (e.g.
    `PeekAccessService.getBookingService()`), not a `ctor`. Reserve `ctor` for the
    root `*AccessService`.
  - Keep the root access-service card lean — no free-form "Behavior" `notes`
    block on it; put per-method detail on the methods themselves.
  - The access-service card lists only its `get…Service()` accessors (and genuine
    access-level methods like `verifyPeekAuthToken`) — never the deprecated
    short-form proxies. Its `example` should reach data through a service
    accessor (e.g. `peek.getProductService().getAllProducts()`), not a short-form.
  - **Model inheritance is expressed with `extends`, never by copying fields.**
    When a model type extends another (e.g. `PeekAccessServiceConfig extends
    BaseAccessServiceConfig`), give the child model an `extends: "ParentName"`
    key and list ONLY its own fields. The renderer links the parent and appends
    the parent's fields as inherited rows automatically (following the chain), so
    do not re-list inherited fields on the child. The parent must exist as its
    own model entry in the same file.
  - **No dangling type references — if a type is referenced, document it.** Every
    named type that appears in a method signature, a field/property type, an
    `extends`, or a union `def` (e.g. `AccessOptions`, `Logger`,
    `PeekAuthTokenClaims`, `ResourcePoolMode`, `NoteMode`, `AddAddonInput`) MUST
    have its own model entry in that same file, so the auto-link resolves and the
    reader can follow it. Shared config types like `AccessOptions` and `Logger`
    are referenced by CNG/ACME too, so they must be documented in `cng.html` and
    `acme.html` as well as `peek.html` — a type is not "documented" just because
    it exists in another page. Enum/union aliases use a `kind:"type"` entry with a
    `def` string (no fields). When you add a field or method whose type names a
    not-yet-documented type, add that type in the same change.
  - **Keep transport/implementation detail out of the copy.** These pages
    document the caller-facing surface — service classes, methods, and clean
    models — not how the package talks to the gateway. Do not mention GraphQL vs
    REST, "…gateway"/"transport" framing, raw HTTP verbs/endpoint paths, or the
    internal transport clients (e.g. `RestClient`). Describe behavior in terms a
    consumer cares about (what a method returns, when it throws, what defaults
    apply). The one deliberate exception is a single, low-key `GraphQLClient`
    reference in the `PeekAccessService` description; keep it deemphasized (do not
    reintroduce it into the hero subtitle or elsewhere).
- **`docs/html/ui.html` is the canonical UI-component reference** — the same shell
  as the platform pages (left-nav, filter, light/dark toggle) but with every
  `<ody-*>` component **rendered live**. (It supersedes the old `docs/ui.md`,
  which was removed; the authoritative per-component contract is the shipped
  `dist/ui/index.d.ts` TSDoc.) It renders the real components by loading vendored
  build artifacts from `docs/html/assets/`: `odyssey.iife.js` (a classic-script
  IIFE bundle of `src/ui`, chosen over an ESM module so it also works when the
  file is opened over `file://`), plus `odyssey.css` and `tokens.css`. Keep
  `ui.html` in sync with the components (`src/ui`) and their TSDoc, and
  **regenerate the vendored assets whenever `src/ui` changes**:

  ```bash
  npm run build   # tsup → dist/ui/index.js + dist/ui/{odyssey,tokens}.css
  node node_modules/esbuild/bin/esbuild dist/ui/index.js --bundle \
    --format=iife --global-name=OdysseyUI --outfile=docs/html/assets/odyssey.iife.js
  cp dist/ui/odyssey.css dist/ui/tokens.css docs/html/assets/
  ```

  The page catalog lives in the `render([...])` data at the bottom of `ui.html`
  (each component: tag, `use`, `demo` markup rendered live, attribute/property/
  event tables; a few need an `init` hook run after `whenOdysseyReady`). Add new
  platform/UI pages to `docs/index.html` too.
- **The changelog is split: a current `changelog.md` plus per-minor archives
  under `docs/changelogs/`.** `changelog.md` holds only the **most recent minor
  series** (every patch of it, plus any `## Unreleased`) and ends with an
  **"Older versions"** bullet list linking to the archives. Each earlier minor
  series lives in `docs/changelogs/<major>-<minor>-x.md` (e.g. `1-2-x.md`),
  newest-first, with a one-line header linking back to the main changelog. This
  keeps the main file small — day-to-day edits only ever touch it. Archiving an
  outgoing minor happens at a **minor version bump** (see `versioning.md`).
- **The HTML changelog is a generated mirror — never hand-edit it.**
  `scripts/build-changelog-html.mjs` renders `changelog.md` →
  `docs/html/changelog.html` **and** every `docs/changelogs/*.md` →
  `docs/html/changelogs/*.html` (same shell: left-nav of versions, filter,
  light/dark toggle). The main page's "Older versions" links and each archive's
  back-link are rewritten from their `.md` targets to the generated `.html` ones.
  `docs/html/changelog.html` is linked from `docs/index.html` under the UI
  Components card; the Markdown files are the single source of truth. **Whenever
  you touch `changelog.md` or any file in `docs/changelogs/`, regenerate the HTML
  in the same change** by running `node scripts/build-changelog-html.mjs`, and
  commit the Markdown and HTML together. A Vitest drift guard
  (`test/changelog-html.test.ts`) re-renders every page from its Markdown and
  fails if any committed HTML differs, so `npm test` catches a stale file —
  **before any commit, verify it is not drifted** by running the test suite (or
  `node scripts/build-changelog-html.mjs --check`, which exits non-zero on
  drift). If you change the page's styling or the Markdown renderer, do it in
  `scripts/build-changelog-html.mjs` and regenerate — not in the HTML. This is an
  internal doc build, so do not log it in `changelog.md`.
- **Keep the `scripts/gql-cli` test harness in sync with the service surface.**
  `scripts/gql-cli/cli.ts` is the developer CLI that drives the real resource
  services against the live gateway (it is outside `src/` and never bundled).
  Whenever you add, remove, rename, or change the signature of a **public service
  method**, update the harness in the same change: add/adjust its entry in the
  `REGISTRY` array (name, `group`, `desc`, `params` with the right `ParamKind`,
  the `pii` flag for PII-gated calls, and a `run` thunk), wire any new service or
  constructor option into `buildContext`, and keep its client construction
  matching how the matching `*AccessService` builds `GraphQLClient`. It must stay
  compiling (`cd scripts/gql-cli && node ../../node_modules/typescript/bin/tsc
  --noEmit -p tsconfig.json`). This is an internal tool, so do not log harness
  updates in `changelog.md`.
- **Keep `changelog.md` up to date.** `changelog.md` is the consumer-facing
  changelog — it records only changes a **caller** can observe or act on, grouped
  by version. Any change that is potentially breaking for an existing consumer — a
  changed event contract, a removed/renamed attribute or serialization format, an
  altered default, a lifecycle/behavior change, or anything that requires callers
  to update their code — MUST be recorded there under the `## Unreleased` header
  (it is renamed to a version number only if/when the user asks for a bump)
  with (a) what changed, (b) why, and (c) the concrete action the caller has to
  take. Caller-visible fixes and new capabilities may be logged too, marked with
  their tag. **Do not** log internal-only work (refactors, test changes, invisible
  cleanups). Add the entry in the same change that makes the code change; never let
  `changelog.md` drift behind the code. Day-to-day entries always go in
  `changelog.md` (the current minor); the per-minor files in `docs/changelogs/`
  are only touched at a minor bump (see the split-changelog note above and
  `versioning.md`). **Whenever you edit `changelog.md` or a `docs/changelogs/`
  file, also regenerate the HTML** (`node scripts/build-changelog-html.mjs`, which
  rewrites `docs/html/changelog.html` and `docs/html/changelogs/*.html`) and
  commit all of it — see the generated-HTML-changelog rule above.
