# 02 The install webhook

[Back to the start guide](README.md)

The install webhook is **required**. It is the only place your app learns:

- the **install id** of a new install,
- the **API URL** of that install,
- the **account id** and account name of the operator,
- the **platform** and the **time zone** of the account.

No API read and no user token returns the account id or the API URL. If your
app does not store this delivery, it cannot call the Peek API for the install.

## What Peek sends

Peek posts one request to the URL you declared with `app_registry_webhook@v1`.
The request carries two payloads:

| Payload | Where | Content |
| --- | --- | --- |
| A signed token | The `x-peek-auth` request header | Proves the request came from Peek. Names the install id, the account id, the status, and the user who made the change. |
| A JSON body | The request body | The event data: the account block, the install `api.url`, the user who made the change, the install id, the status, and the version. |

The status is `installed`, `uninstalled`, or `update_installed`. Every event
carries the full current record. An `update_installed` event can change the
API URL.

## What your endpoint must do

1. Pass the header value, the body, and your app secret to the SDK parser.
2. If the parser throws, respond `401`.
3. If the status or the platform is unknown, respond `500`. Peek treats a `2xx` as delivered and does not send the event again.
4. Store the event as one record, keyed by the install id. Overwrite on every event.
5. Respond `200`.

| Field | Keep it because |
| --- | --- |
| `installId` | You build the API client from it. It can change on a reinstall. |
| `apiUrl` | The API client calls this URL. Use it as given. Keep the last non-empty value. |
| `accountId` | The permanent key of the operator. It does not change across installs. Key account data on it. |
| `platform` | Selects the access service: `peek`, `cng`, or `acme`. |
| `timezone` | Date and time logic needs the account zone, not the server zone. |
| `accountName` | Makes logs and records readable. |

On `uninstalled`, remove or mark for removal the data of that install.

## The parser in each SDK

| SDK | Function | Document |
| --- | --- | --- |
| JavaScript | `parseInstallWebhook(token, body, secret)` | [`docs/webhooks.md`, Install webhooks](../webhooks.md#install-webhooks) |
| Python | `parse_install_webhook(token, body, secret)` | [`docs/webhooks.md`, Install webhooks](https://github.com/peek-travel/app-utilities-py/blob/main/docs/webhooks.md#install-webhooks) |

Both documents show a full endpoint, the fields of the result, and why `status`
and `platform` can be null. The secret is the same app secret you use to build
the access service.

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
