# Changelog

Consumer-facing changelog for `@peektravel/app-utilities`. It records only the
changes a **caller** can observe or must act on: new capabilities, behavior
changes, and breaking changes. Entries are grouped by version, newest first. It
omits internal refactors, test-only changes, and invisible cleanups.

Each entry states **what** changed, **why**, and the **caller action** when one
applies. A `[breaking]` entry changes behavior an existing consumer can depend
on. A `[fix]` entry corrects broken behavior and needs no action. An
`[additive]` entry only adds capability.

---

## 1.4.1

### `StandaloneAddOnSalesService.searchByTimeRange` now works `[fix]`

- **What:** every call to `searchByTimeRange` failed with `PeekGraphQLError`.
  The read now returns the standalone sales for the range. The
  `StandaloneAddOnSale` model loses the `purchasedAtUtc` field. A standalone sale
  carries no UTC purchase time, so the field never held a value.
- **Why:** the read requested a field that does not exist on a standalone sale.
  The gateway rejected the request before it returned any data.
- **Caller action:** for the local purchase time, use `purchasedAt`. To get UTC,
  convert `purchasedAt` in your code. Remove any use of `purchasedAtUtc` on a
  `StandaloneAddOnSale`.

### `BookingService.searchByTimeRange` no longer returns empty bookings `[fix]`

- **What:** a purchase-date search returned some empty booking objects together
  with the real bookings. Each empty object had an empty `bookingId` and
  `displayId`. The search now returns only real bookings.
- **Why:** a purchase-date search returns every sale type in the range, which
  includes standalone sales. A standalone sale is not a booking, so it became an
  empty booking object.
- **Caller action:** none. You can remove any code that filters out empty
  bookings.

### `PeekGraphQLError.message` names the first GraphQL error `[fix]`

- **What:** the message was always `GraphQL request failed`. It now adds the
  first GraphQL error message, for example `GraphQL request failed: Field "x" is
  not defined by type "Y"`. The raw errors stay on `.graphqlErrors`.
- **Why:** the generic message hid the cause and made a failure hard to find.
- **Caller action:** none. If your code matches the exact old message text,
  update that match.

### `BookingService.getAddonItems` returns detailed add-on items `[additive]`

- **What:** `BookingService` gains the `getAddonItems(bookingId)` method. The
  method returns an `AddonItem[]`. Each `AddonItem` gives the detailed add-on
  data for one booking item. It keeps the item refid, the option refids, the
  reservation statuses, and every option. A canceled option stays in the list.
  The `listAddons` method still returns the clean, grouped add-ons. The package
  now exports the `AddonItem` and `AddonItemOption` types.
- **Why:** a caller needs the detailed add-on data that `listAddons` removes.
- **Caller action:** none for the current behavior. To read the detailed items,
  call `getAddonItems`. The method does not need `fullCustomerAccess`. The method
  throws for no booking or for more than one booking, the same as `listAddons`.

---

## 1.4.0

### `BookingService.create` accepts a `resellerId` `[additive]`

- **What:** `CreateBookingInput` gains an optional `resellerId?: string | null`.
  It attaches the booking to a reseller channel (`chn_…`) or agent (`chnag_…`).
  Resolve the id with `getResellerService().getAllChannels()`. The SDK validates
  the id first. An unknown id throws before the SDK creates the booking. The
  created booking reads back with a matching `Booking.resellerId`. Omit the field
  to create a direct booking. This does not affect existing callers.
- **Why:** callers must attribute a booking to a reseller channel or agent at
  creation time.
- **Caller action:** none to keep the current behavior. To attach a reseller,
  pass `resellerId`. You **cannot** combine it with `parentOrderId`. That
  combination throws.

### `Agent` now carries an `id` `[additive]`

- **What:** the `Agent` model gains an `id: string` field, the `chnag_…`
  identifier. `ResellerService.getAllChannels()` returns these agents.
- **Why:** callers need the agent id to pass an agent-level `resellerId` to
  `BookingService.create`.
- **Caller action:** none.

### `ResourcePool` gains a `legacyId` `[additive]`

- **What:** the `ResourcePool` model gains `legacyId: string | null`, an
  alternative identifier for the pool, or `null`. `ResourcePoolService.getAll()`
  returns it.
- **Why:** a caller can reference a pool by its alternative id, for example when
  it assigns a guide.
- **Caller action:** none.

### Guide assignment resolves guides by legacy id and matches names loosely `[fix]`

- **What:** `TimeslotService.assignGuide` and the deprecated `assignTimeslotGuide`
  proxy now resolve a guide by four identifiers: the pool id, the pool's
  alternative `legacyId`, the backing account-user id, or the name. Name matching
  ignores case and surrounding spaces. Before, only the pool id and the
  account-user id matched, and the name had to match exactly. A guide that a
  caller referenced by `legacyId` or by a different-case name returned
  `"Guide not found"`.
- **Why:** callers reference a guide pool by either id, and pool names are
  inconsistent (for example "Guide 1" and "guide 1"). Both cases failed.
- **Caller action:** none. More identifiers now resolve.

### New `StandaloneAddOnSalesService` for standalone and add-on (`SI-…`) sales `[additive]`

- **What:** a new resource service, reached with
  `PeekAccessService.getStandaloneAddOnSalesService()`. It has one read:
  `searchByTimeRange({ start, end })` returns `StandaloneAddOnSale[]`. It returns
  standalone retail/POS sales, booking add-on item sales, and charges (display id
  `SI-…`). These sales are not `Booking`s, so `BookingService` never returns
  them. It matches by **purchase date** and returns every page. The model mirrors
  `Booking` where the concepts align. It uses `itemSnapshot`/`optionQuantities`
  in place of `activitySnapshot`/`ticketQuantities`, and keeps the same
  `value`/`balance`/`order`/`resellerId`. It adds `forBookingId`: `null` for a
  standalone sale, or the parent `B-…` for an add-on. The SDK populates the
  primary-guest fields only under `fullCustomerAccess`. New exported types:
  `StandaloneAddOnSalesService`, `StandaloneAddOnTimeRangeSearch`,
  `StandaloneAddOnSale`, `SoldItemSnapshot`, `SoldItemOptionQuantity`, and
  `SoldItemOrder`.
- **Why:** revenue reconciliation against the full Peek sales export missed every
  `SI-…` sale. Those sales are not `Booking`s.
- **Caller action:** none. This change is additive. Use the new service to read
  standalone and add-on sales. Partition on `forBookingId` to split them.

### Booking reads accept `includeAddons` to embed add-ons `[additive]`

- **What:** `BookingReadOptions` gains `includeAddons?: boolean` (default
  `false`). `getById`, `searchByTimeRange`, and `searchByTimeslot` honor it. When
  `true`, each returned `Booking` carries its purchased add-ons and additional
  charges in a new `Booking.addons?: BookingAddon[]`. This is the same grouped
  shape that `listAddons` returns. When `false` or omitted, the result is
  unchanged.
- **Why:** a caller that reconciles revenue or shows a booking needs its add-ons
  inline, without a second `listAddons` call per booking.
- **Caller action:** none to keep the current behavior. Pass `includeAddons: true`
  to get `Booking.addons`. The booking total already includes the add-ons.
  `addons` is a breakdown only. **Do not** add `addons[]` amounts on top of
  `valueAmount` or `valueDisplay`.

### New `InvalidInputError` for client-input violations `[additive]`

- **What:** a new exported error class, `InvalidInputError extends Error`. It
  carries a stable machine-readable `code` (for example `"DATE_RANGE_TOO_LARGE"`
  or `"INVALID_CURRENCY"`) and an optional `field`. The SDK input-convention
  checks now throw it instead of a plain `Error`, and they throw it **before any
  network call**. A consumer can test `instanceof InvalidInputError`, branch on
  `.code`, and map to HTTP **400** instead of a generic 500. `BookingService`
  also exposes pure validators: `validateCreateInput`, `validateMakePaymentInput`,
  and `validateRefundInput`. They throw `InvalidInputError`. The mutating methods
  call them, so a dry-run consumer can run the same checks first.
- **Why:** a plain `Error` maps to 500, so consumers cannot hand their 400 input
  checks to the SDK.
- **Caller action:** none to keep working. `InvalidInputError` is an `Error`. To
  map to 400, catch `InvalidInputError` and read `.code` and `.field`.

### Stricter, typed time-range validation `[breaking]`

- **What:** `BookingService.searchByTimeRange` and
  `StandaloneAddOnSalesService.searchByTimeRange` now reject bad input before any
  request. Each throws `InvalidInputError` for:
  - a date that is impossible or not parseable (`INVALID_DATE`, for example
    `2026-02-30`)
  - a range whose **start day is not before the end day** (`INVALID_DATE_RANGE`)
  - a span over **28 days** (`DATE_RANGE_TOO_LARGE`)

  `BookingService` also rejects an unknown `searchBy` (`INVALID_SEARCH_BY`). The
  SDK accepted all of these before.
- **Why:** an unbounded or malformed range returns slow or incorrect results.
- **Caller action:** keep each range to 28 days or fewer. Put the `start` day
  before the `end` day. Pass valid dates. A same-day range no longer works, so
  use the next day as `end`. Pass only `"purchaseDate"` or `"activityDate"` for
  `searchBy`.

### `TimeslotService.getForDay` validates `date` and `filter` `[breaking]`

- **What:** `getForDay` now throws `InvalidInputError` in two cases. It throws
  `INVALID_DATE` when `date`, reduced to its day, is not `YYYY-MM-DD`. It throws
  `INVALID_FILTER` when `filter` is not `"all"`, `"withBookings"`, or
  `"withoutBookings"`. The SDK passed a malformed date or filter through before.
- **Why:** the SDK now fails fast with a 400-mappable error instead of an opaque
  gateway error.
- **Caller action:** pass a `YYYY-MM-DD` date (or an ISO datetime) and a valid
  filter. Both were already the documented contract.

### Booking `create` and membership purchase validate contact fields as `InvalidInputError` `[breaking]`

- **What:** `BookingService.create` now validates the primary guest's `email`
  (`INVALID_EMAIL`), `phone` (`INVALID_PHONE`), and `country` (`INVALID_COUNTRY`,
  a 2-letter code) when the caller supplies them. The SDK did not validate these
  before, and passed them to the gateway. `MembershipService.purchase` already
  validated `email`, `phone`, and `country`. It now throws `InvalidInputError`
  per field instead of one combined plain `Error`.
- **Why:** booking and membership creation now validate customer contact fields
  the same way, and both map to 400.
- **Caller action:** none for valid input. If you parsed `MembershipService`'s
  combined error message, catch `InvalidInputError` and read `.field` and
  `.code`. The method now throws one error at a time.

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
