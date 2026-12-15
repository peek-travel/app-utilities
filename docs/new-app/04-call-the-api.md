# 04 Call the Peek API

[Back to the start guide](README.md)

All calls to the Peek API go through an SDK access service. Build one access
service per install. The service mints its own short-lived API token from the
install id and your app secret. It does not need a user token.

## Two paths to the same client

| Path | When | Where the install id comes from |
| --- | --- | --- |
| From the settings page | A signed-in operator acts in the embedded page. | The verified user token. See [03](03-settings-page.md). |
| From the server alone | Webhooks, scheduled jobs, public pages, data sync. | Your stored install record. See [02](02-install-webhook.md). |

In both paths, the API URL comes from your stored install record. Look it up by
the install id. Never take the install id or the API URL from a request
parameter a caller can forge.

## Build the client

| SDK | Call | Document |
| --- | --- | --- |
| JavaScript | `createAccessServiceForInstall(install, { jwtSecret, issuer })` | [`docs/webhooks.md`, Build the access service](../webhooks.md#build-the-installs-access-service-from-platform--apiurl) |
| Python | `create_access_service_for_install(install, InstallAccessConfig(...))` | [README, Building the access service from an install](https://github.com/peek-travel/app-utilities-py/blob/main/README.md#building-the-access-service-from-an-install) |

The factory reads `platform` and `apiUrl` from the install record and returns a
`PeekAccessService`, a `CngAccessService`, or an `AcmeAccessService`. You can
also construct `PeekAccessService` directly with `mode: "v2"` and the `apiUrl`.
See [README, Usage](../../README.md#usage).

## Use the resource services

The access service hands out one service per resource: products, bookings,
timeslots, account users, pricing, and more. Call methods on the resource
service.

- JavaScript: [README, Resources](../../README.md#resources) and the [Peek HTML reference](../html/peek.html).
- Python: [README, Resources](https://github.com/peek-travel/app-utilities-py/blob/main/README.md#resources) and the [Peek HTML reference](https://github.com/peek-travel/app-utilities-py/blob/main/docs/html/peek.html).

## Customer data is off by default

The option `fullCustomerAccess` (`full_customer_access` in Python) is `false`
by default. With the default, customer names, emails, and phones come back
null, and payment operations throw `PiiAccessDisabledError`. Set it to `true`
only if the app must contact customers or move money. Set it once, when you
construct the access service.

- JavaScript: [README, Access options / PII](../../README.md#access-options--pii).
- Python: [README, Access options / PII](https://github.com/peek-travel/app-utilities-py/blob/main/README.md#access-options--pii).

## Data rules

- Normalize booking and order ids to lowercase with underscores before you store or compare them. Example: `B-123ABC` becomes `b_123abc`.
- Timeslots carry local wall-clock time with no time zone. Do not convert them through a time zone.
- Key account data on `accountId`. Key install data on `installId`. Remove install data on uninstall.

## Read more

- CLI skill [`platform/peek/backoffice-api`](https://github.com/peek-travel/app-cli/blob/main/src/skills/platform/peek/backoffice-api/SKILL.md): the data rules in depth.
- [Pricing API guide](../external/pricing-api.md): price engines and overrides.
