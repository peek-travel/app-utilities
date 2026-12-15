# 02 The install webhook

[Back to the start guide](README.md)

The install webhook is **required**. It is the only place your app learns:

- the **install id** of a new install,
- the **API URL** of that install,
- the **account id** and account name of the operator,
- the **platform** and the **time zone** of the account.

No API read and no user token returns the account id or the API URL. If your
app does not store this delivery, it cannot call the Peek API for the install.

## Before the first event, the app is not connected

Your app has no install record until Peek delivers the first `installed`
event. Until then the settings page cannot load Peek data. Show the operator a
clear "not connected" state. This is expected, not a bug.

The first event arrives only after you complete three steps in order:

1. Publish the app at its public origin.
2. Register the absolute webhook URL in the registry. See [01](01-register-the-app.md).
3. Install the app from Peek.

## What Peek sends

Peek posts one request to the URL you declared with `app_registry_webhook@v1`.
The request carries two payloads:

| Payload | Where | Content |
| --- | --- | --- |
| A signed token | The `x-peek-auth` request header | Proves the request came from Peek. Names the install id, the account id, the status, and the user who made the change. |
| A JSON body | The request body | The event data: the account block, the install `api.url`, the user who made the change, the install id, the status, and the version. |

| Value | Known values |
| --- | --- |
| Status | `installed`, `uninstalled`, `update_installed` |
| Platform | `peek`, `cng`, `acme` |

Every event carries the **full current record**. An `update_installed` event
can change the API URL, the account name, or the version.

## What your endpoint must do

1. Accept the request without a user session. The route must be public. See [01](01-register-the-app.md).
2. Pass the header value, the body, and your app secret to the SDK parser.
3. If the parser throws, respond `401`.
4. If the status or the platform is unknown, respond `500`. **Peek treats any `2xx` as delivered and never sends the event again.** A silent `200` on an unknown status drops a lifecycle change forever. An unknown platform must not fall back to a default, because that points the install at the wrong API.
5. Upsert the record by install id. Overwrite the stored fields with the event. This makes a repeated delivery harmless.
6. Respond `200`.

| Field | Keep it because |
| --- | --- |
| `installId` | You build the API client from it. It can change on a reinstall. |
| `apiUrl` | The API client calls this URL. Use it as given. |
| `accountId` | The permanent key of the operator. It does not change across installs. |
| `platform` | Selects the access service: `peek`, `cng`, or `acme`. |
| `timezone` | Date and time logic needs the account zone, not the server zone. |
| `accountName` | Makes logs and records readable. |

An empty `apiUrl` or `timezone` means "not reported this time". Keep the stored
value. Do not overwrite it with an empty string.

Never hardcode the install id, the platform, or the API URL. All three come
from this record.

## Reinstalls: track the operator on the account id

The install id can change when an operator uninstalls and installs again. The
account id does not. Keep an **active flag per account id** and branch on it:

| Stored state | Event | Action |
| --- | --- | --- |
| No record for the account | `installed` | Create the record. Mint a fresh install data id. Set active. |
| Account inactive (was uninstalled) | `installed` | A real reinstall. Mint a new install data id. Remove the data under the old one. Set active. |
| Account active | `installed` or `update_installed` | Upsert the fields. Keep the existing install data id. Do not remove data. |
| Any | `uninstalled` | Set inactive. Remove the data of the install, or mark it for removal. |

The **install data id** is a marker you mint yourself. It is the key you scope
your stored records by. See [05 Store your data](05-store-your-data.md).

## The parser in each SDK

| SDK | Function | Document |
| --- | --- | --- |
| JavaScript | `parseInstallWebhook(token, body, secret)` | [`docs/webhooks.md`, Install webhooks](../webhooks.md#install-webhooks) |
| Python | `parse_install_webhook(token, body, secret)` | [`docs/webhooks.md`, Install webhooks](https://github.com/peek-travel/app-utilities-py/blob/main/docs/webhooks.md#install-webhooks) |

Both documents show a full endpoint, the fields of the result, and why `status`
and `platform` can be null. The secret is the same app secret you use to build
the access service. The parser authenticates the whole delivery, body included.

## If you do not use an SDK

Verify the token yourself with the HS256 algorithm and your app secret. Check
the issuer `app_registry_v2`, the audience `Joken`, and the expiry. Then read the
event from the JSON body. The CLI skill
[`global/webhooks`](https://github.com/peek-travel/app-cli/blob/main/src/skills/global/webhooks/SKILL.md)
lists the body fields and the token claims with examples.

## Read more

- [JavaScript SDK README, Webhooks](../../README.md#webhooks).
- [Python SDK README, Webhooks](https://github.com/peek-travel/app-utilities-py/blob/main/README.md#webhooks).
- CLI skill [`platform/peek/webhooks`](https://github.com/peek-travel/app-cli/blob/main/src/skills/platform/peek/webhooks/SKILL.md): also covers booking and waiver webhooks.
