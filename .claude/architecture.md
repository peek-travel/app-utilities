# Architecture conventions

Preserve the structure described in `docs/internal/ARCHITECTURE.md`. Before making
any changes, review it. Once you've made the code changes, update it to reflect
major changes (new resources, new triads, changed public surface). The
load-bearing rules:

- **Three-file triad per resource** under `src/internal/<resource>/`:
  - `*-queries.ts` — raw GraphQL strings, matching response interfaces, and
    small variable-builder/normalizer helpers. **Internal only — never
    re-exported from `src/index.ts`.**
  - `*-converter.ts` — **pure, I/O-free** functions mapping raw GraphQL nodes →
    clean models. No network, no logging, no `Date.now()`.
  - `*-service.ts` — the public class with the business logic; calls the shared
    `GraphQLClient`, then runs the converter.
- A resource may split into more than one triad when it carries a distinct
  sub-domain (e.g. `bookings` has `booking-*` plus `addon-*`).
- **An access service exposes only its resource-service accessors.** The root
  `*AccessService` (`PeekAccessService` / `CngAccessService` / `AcmeAccessService`)
  should hand out the per-resource service classes via its `get…Service()`
  accessors (plus genuine access-level concerns like `verifyPeekAuthToken`), and
  nothing else. Do **not** add new top-level "short-form" proxy methods that
  delegate straight to a resource-service method (e.g. `getAllActivities()` →
  `getProductService().getAllActivities()`) — callers should reach those through
  the service accessor. The existing short-forms are retained for
  backwards-compatibility but are marked `@deprecated`; keep them deprecated,
  don't add more, and don't promote them in examples or docs.
  `PeekAccessService` + config, the resource service classes and the
  option/result types callers need, the data-model **types**, `Logger` /
  `noopLogger`, and the typed error classes. Query strings and raw response
  node interfaces (e.g. the add-on `SalesAddonItemNode`) stay internal — add a
  model to `index.ts` only if a consumer genuinely needs it. The add-on
  `AddonItem`/`AddonItemOption` detail models were promoted from internal to
  exported for exactly that reason (`BookingService.getAddonItems`).
- **Stay dependency-light.** `jsonwebtoken` is the only runtime dependency.
  Prefer Node built-ins (`node:crypto` `randomUUID`, native `fetch`) over adding
  a package; flag it for the user before introducing a new runtime dependency.
- **NodeNext ESM**: relative imports must carry explicit `.js` extensions.
- The dual **ESM + CJS** build (`tsup`) plus `publint` + `attw` must stay green —
  the connector consumes this from a CommonJS Firebase Functions runtime.
