# `fullCustomerAccess` (the PII switch)

This is the single most consequential option in the package — getting it wrong
either leaks customer PII into an app that isn't entitled to it, or silently
returns `null` where a caller expected a guest name. Treat it as load-bearing.

## What it is

`AccessOptions` (`src/access-options.ts`) is a cross-cutting options object
passed **once**, at access-service construction, via the `accessOptions` config
field. Today it carries a single flag:

```ts
new PeekAccessService({ …auth, accessOptions: { fullCustomerAccess: true } });
```

- **Default is `false`** — PII off. Omitting `accessOptions`, passing `{}`, or
  passing `undefined` all resolve to `{ fullCustomerAccess: false }` via
  `resolveAccessOptions()`. Always resolve through that helper; never read
  `options?.fullCustomerAccess` directly.
- It is an **object, not a bare boolean**, so future cross-cutting flags slot in
  without changing any downstream signature. Keep it that way.
- It is **per access service, not per call**. There is deliberately no
  per-method override — an install either has customer-data entitlement or it
  doesn't. Do not add a call-level parameter for it.
- Only `PeekAccessService` actually consumes it today: it resolves once in the
  constructor and threads the *resolved* value into `BookingService` and
  `ReviewService`. `CngAccessService` / `AcmeAccessService` accept the same
  config shape but have no PII surface, so the flag is inert there.
- `parseWaiverWebhook(body, options?)` takes the same `AccessOptions` directly —
  webhook parsers are pure and have no access service to inherit from.

## What `false` (the default) does

**1. PII is never requested — filtered at the GraphQL layer, not in converters.**
The query *builders* omit the fields, so the gateway never returns them and the
pure converters map the absent fields to `null`/empty. Converters stay
PII-agnostic; do not add PII branching to a converter.

- **Bookings** (`booking-queries.ts`): drops the primary-guest block
  (`customerName`/`email`/`phone`/`postalCode`/`isGdpr`/opt-ins), the guest
  identity fields (name/country/DOB/email/phone/postalCode/`isGdpr`/
  `fieldResponses` — the guest list keeps only ids and participation/opt-in
  flags), the booking- and ticket-level custom `questionAnswers`, and the
  customer `bookingPortalUrl`. Operator-facing fields (notes, the Peek Pro deep
  link, money, resources, structural ids) always stay.
- **Reviews** (`buildReviewsQuery`): drops the reviewer `name`/`email`. The
  review comment, rating, dates, and credited guides always stay.
- **Waivers** (`parseWaiverWebhook`): the webhook payload is fixed — there is no
  selection to trim — so this is the **one** place filtering happens at parse
  time: participant `guestName` and the signed-document `fileUrl` are nulled.
  `fromWaiverNode` itself stays a pure, full mapping.

**2. Payment / booking-modification operations are disabled.** `BookingService`
gates every operation that touches customer financial data —
`getPaymentsOnFile`, `makePayment`, `refund`, `createInvoiceLink`, `addAddon`,
`removeAddon` — throwing the exported `PiiAccessDisabledError` (carrying
`.operation`) **before any network call**. Still available: `create` (including
`markAsPaid`), `getById`, `getGuests`, `searchByTimeRange`, `searchByTimeslot`,
`cancel`, `appendNote`, `setCheckinStatus`, `listAddons`.

## Rules when changing code

- **Adding a field that could identify or contact a customer** (name, email,
  phone, address, DOB, government/loyalty ids, free-text answers, customer-facing
  URLs containing a token) → gate it in the query builder behind
  `fullCustomerAccess`, make the model field nullable, and add builder tests for
  both branches. When in doubt, gate it.
- **Adding a booking operation that reads or moves money** → route it through
  the existing `assertPiiAccess`-style guard in `BookingService` so it throws
  `PiiAccessDisabledError` before the request.
- **Never** filter PII in a converter, in the service after the response lands,
  or by post-processing a model — the point is that the data never crosses the
  network.
- The booking **webhook registration query** (`BOOKING_WEBHOOK_GQL_QUERY`) is
  deliberately unaffected: it is the maximal selection, built from the full field
  fragments and pinned by the drift-guard test. Gating changes the *runtime read
  path* only. If you reorder fields in a builder, the drift-guard test will fail —
  keep new PII groups positioned so the maximal selection's order stays stable.
- Any change here must be reflected in **all four** docs: `README.md`
  ("Access options / PII"), `llms.txt`, `docs/webhooks.md`, and
  `docs/internal/pii.md`.
