# Changelog

Consumer-facing changelog for `@peektravel/app-utilities`. It records only
changes a **caller** can observe or needs to act on — new capabilities, behavior
changes, and breaking changes — grouped by version, newest first. Internal
refactors, test-only changes, and invisible cleanups are intentionally omitted.

Each entry states **what** changed, **why**, and — when relevant — the **caller
action** required. Entries tagged `[breaking]` change observable behavior an
existing consumer could depend on; `[fix]` corrects broken behavior with no
action needed; `[additive]` only adds capability.

---

## 1.4.0

### `BookingService.create` accepts a `resellerId` `[additive]`

- **What:** `CreateBookingInput` gains an optional `resellerId?: string | null`.
  When set, it is validated against `getResellerService().getAllChannels()` (an
  unknown id throws before anything is created) and then sent as `channelId` on
  the booking's `createQuoteV2` quote. The order minted from that quote inherits
  the channel snapshot, so the created booking reads back with a matching
  `Booking.resellerId`. Pass a channel id (`chn_…`) or an agent id (`chnag_…`).
  Omitting it sends no channel, so existing callers are unaffected.
- **Why:** callers need to attribute a booking to a reseller channel/agent at
  creation time without dropping to raw GraphQL.
- **Caller action:** none to keep current behavior. To attach a reseller, pass
  `resellerId`. It **cannot** be combined with `parentOrderId` — attaching to an
  existing order takes the amendment path, which would drop the channel, so
  `create` throws instead.

### `Agent` now carries an `id` `[additive]`

- **What:** the `Agent` model (reseller channel agents from
  `ResellerService.getAllChannels()`) gains an `id: string` field (the
  `chnag_…` identifier), now selected and mapped.
- **Why:** callers need the agent id to pass an agent-level `resellerId` to
  `BookingService.create`.
- **Caller action:** none.

### `ResourcePool` gains a `legacyId` `[additive]`

- **What:** the `ResourcePool` model (from `ResourcePoolService.getAll()`) gains
  `legacyId: string | null` — an alternative identifier for the pool, or `null`.
- **Why:** lets a caller reference a pool by its alternative id (e.g. when
  assigning a guide).
- **Caller action:** none.

### Guide assignment resolves guides by legacy id and matches names loosely `[fix]`

- **What:** `TimeslotService.assignGuide` (and the deprecated
  `assignTimeslotGuide` proxy) now resolves a guide whether the supplied
  identifier is the pool id, the pool's alternative `legacyId`, or the backing
  account-user id, and matches **by name case-insensitively and trimmed**.
  Previously only the pool id / account-user id matched and names had to be an
  exact, case-sensitive match, so a guide referenced by its `legacyId` or by a
  slightly different-cased name returned `"Guide not found"`.
- **Why:** callers reference a guide pool by either id, and guide pools are
  named inconsistently ("Guide 1" vs "guide 1"); both legitimately failed.
- **Caller action:** none — more identifiers now resolve.

### New `StandaloneAddOnSalesService` for `SoldItem` (`SI-…`) sales `[additive]`

- **What:** a new resource service, reached via
  `PeekAccessService.getStandaloneAddOnSalesService()`, with a single read:
  `searchByTimeRange({ start, end })` → `StandaloneAddOnSale[]`. It surfaces the
  Peek `SoldItem` sale type (display id `SI-…`) — standalone retail/POS sales,
  booking add-on item sales, and charges — which `BookingService` never returns.
  Results are matched by **purchase date** and fully paginated. The model mirrors
  `Booking` where the concepts align (`itemSnapshot`/`optionQuantities` for
  `activitySnapshot`/`ticketQuantities`, same `value`/`balance`/`order`/
  `resellerId`) and adds `forBookingId`: `null` for a standalone sale, the parent
  `B-…` for an add-on. Primary-guest fields are PII, populated only under
  `fullCustomerAccess`. New exported types: `StandaloneAddOnSalesService`,
  `StandaloneAddOnTimeRangeSearch`, `StandaloneAddOnSale`, `SoldItemSnapshot`,
  `SoldItemOptionQuantity`, `SoldItemOrder`.
- **Why:** revenue reconciliation against the full Peek sales export missed
  every `SI-…` sale, because those are not `Booking`s and had no read path.
- **Caller action:** none — purely additive. Use the new service to read
  standalone/add-on sales; partition on `forBookingId` if you need them split.

### Booking reads accept `includeAddons` to embed add-ons `[additive]`

- **What:** `BookingReadOptions` gains `includeAddons?: boolean` (default
  `false`), honored by `getById`, `searchByTimeRange`, and `searchByTimeslot`.
  When `true`, each returned `Booking` carries its purchased add-ons/additional
  charges in a new `Booking.addons?: BookingAddon[]` — the same grouped shape
  `listAddons` returns. When omitted/false the add-on selection is not requested
  and the result is byte-for-byte unchanged. No GraphQL API change — it toggles
  which existing fields the SDK selects.
- **Why:** callers reconciling revenue or rendering a booking need its add-ons
  inline without a second `listAddons` round-trip per booking.
- **Caller action:** none to keep current behavior. Pass `includeAddons: true`
  to get `Booking.addons`. **Do not** add `addons[]` amounts on top of
  `valueAmount`/`valueDisplay` — add-ons are already included in the booking
  total; `addons` is a breakdown for visibility, not additive.

### New `InvalidInputError` for client-input violations `[additive]`

- **What:** a new exported error class, `InvalidInputError extends Error`, with a
  stable machine-readable `code` (e.g. `"DATE_RANGE_TOO_LARGE"`,
  `"INVALID_CURRENCY"`) and an optional `field`. The SDK's input-convention
  checks now throw it (instead of a plain `Error`) **before any network call**,
  so a consumer can `instanceof InvalidInputError` / branch on `.code` and map to
  HTTP **400** rather than a generic 500. `BookingService` also exposes pure
  validators — `validateCreateInput`, `validateMakePaymentInput`,
  `validateRefundInput` — that throw `InvalidInputError`; the mutating methods
  call them internally, so a dry-run consumer can pre-flight the same checks
  without executing.
- **Why:** plain `Error`s map to 500, so consumers could not delegate their 400
  input checks to the SDK.
- **Caller action:** none to keep working (`InvalidInputError` is an `Error`).
  To map to 400, catch `InvalidInputError` and read `.code`/`.field`.

### Stricter, typed time-range validation `[breaking]`

- **What:** `BookingService.searchByTimeRange` and
  `StandaloneAddOnSalesService.searchByTimeRange` share one guard that now, before
  any request: rejects an unparseable or impossible date (`INVALID_DATE`, e.g.
  `2026-02-30`); requires the **start day to be strictly before the end day**
  (`INVALID_DATE_RANGE`); caps the span at **28 days** (`DATE_RANGE_TOO_LARGE`);
  and normalizes each bound to canonical `YYYY-MM-DDTHH:mm:ss` (milliseconds
  dropped, timezone offsets converted to UTC) before it is sent. `BookingService`
  additionally rejects an unknown `searchBy` (`INVALID_SEARCH_BY`). All throw
  `InvalidInputError`. Previously any range/date was passed straight to the
  gateway.
- **Why:** an unbounded or malformed range pulls slow/incorrect results; one
  shared, validated, normalized contract keeps both search surfaces consistent.
- **Caller action:** keep ranges to ≤28 days with `start` day before `end` day
  and valid dates; a same-day range is no longer accepted (use the next day as
  `end`). Pass only `"purchaseDate"`/`"activityDate"` for `searchBy`.

### `TimeslotService.getForDay` validates `date` and `filter` `[breaking]`

- **What:** `getForDay` now throws `InvalidInputError` when `date` (after
  collapsing an ISO datetime to its day) is not `YYYY-MM-DD` (`INVALID_DATE`) or
  when `filter` is not `"all"`/`"withBookings"`/`"withoutBookings"`
  (`INVALID_FILTER`). Previously a malformed date/filter was passed through.
- **Why:** fail fast with a 400-mappable error instead of an opaque gateway error.
- **Caller action:** pass a `YYYY-MM-DD` (or ISO datetime) date and a valid
  filter; both were already the documented contract.

### Booking `create` and membership purchase validate contact fields as `InvalidInputError` `[breaking]`

- **What:** `BookingService.create` now validates the primary guest's `email`
  (`INVALID_EMAIL`), `phone` (`INVALID_PHONE`), and `country` (`INVALID_COUNTRY`,
  a 2-letter code) when provided — previously unvalidated and passed to the
  gateway. `MembershipService.purchase`'s existing email/phone/country checks now
  throw `InvalidInputError` (per-field, fail-fast) instead of a combined plain
  `Error`.
- **Why:** consistent, 400-mappable validation of customer contact fields across
  booking and membership creation.
- **Caller action:** none for valid input. If you parsed `MembershipService`'s
  combined error message, switch to catching `InvalidInputError` and reading
  `.field`/`.code` (one error at a time now).

---

## Older versions

Changelogs for earlier minor series are archived under [`docs/changelogs/`](docs/changelogs/), newest first:

- [1.3.x](docs/changelogs/1-3-x.md)
- [1.2.x](docs/changelogs/1-2-x.md)
- [1.1.x](docs/changelogs/1-1-x.md)
- [1.0.x](docs/changelogs/1-0-x.md)
- [0.9.x](docs/changelogs/0-9-x.md)
- [0.8.x](docs/changelogs/0-8-x.md)
- [0.7.x](docs/changelogs/0-7-x.md)
- [0.6.x](docs/changelogs/0-6-x.md)
