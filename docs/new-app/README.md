# Build a Peek app: start guide

This guide tells you how to build an app for the Peek app registry. An app
runs on your own server. Peek installs it for an operator account, embeds its
settings page in the Peek back office, and sends it install events.

This guide is an overview. Each step links to a detail page in this folder.
The detail pages link to the SDK documents. They do not repeat them.

## What an app must have

| Part | Why | Detail page |
| --- | --- | --- |
| A manifest in the registry | Tells Peek the URL of your settings page and the URL of your install webhook. | [01 Register the app](01-register-the-app.md) |
| An install webhook endpoint | The only place your app receives the install id, the account id, and the API URL of an install. Without it your app cannot call the Peek API. | [02 The install webhook](02-install-webhook.md) |
| A settings page that runs in an iframe | Peek loads this page inside the back office. It is the main page an operator sees after the install. | [03 The settings page](03-settings-page.md) |
| Calls to the Peek API through an SDK | The SDK builds the client for an install, verifies the user token, and parses webhooks. | [04 Call the Peek API](04-call-the-api.md) |

## The two SDKs

Use one of the two official SDKs. Do not call the API directly.

| Stack | Package | Install |
| --- | --- | --- |
| JavaScript / TypeScript (Node.js) | `@peektravel/app-utilities` | `npm install @peektravel/app-utilities` |
| Python 3.11 or later (async) | `peek-app-utilities` | `pip install peek-app-utilities` |

The two packages have the same version number, the same resources, and the
same behavior. See [05 The SDKs](05-sdks.md) for the document map of each
package.

## How identity works

- **The operator does not log in to your app.** Each request from the embedded
  page carries a signed token from Peek. The token names the install and the
  signed-in Peek user. Verify it with the SDK.
- **Do not build a separate login.** Build one only if you must map the Peek user
  to an account in an existing user system of your own.
- **Your server calls the Peek API with the install id and your app secret.** It
  does not need a user token for that. See [04 Call the Peek API](04-call-the-api.md).

## The order of work

1. Register the app and push the manifest. See [01](01-register-the-app.md).
2. Build the install webhook endpoint. Store what it delivers. See [02](02-install-webhook.md).
3. Build the settings page and its API routes. See [03](03-settings-page.md).
4. Call the Peek API through the SDK. See [04](04-call-the-api.md).
5. Deploy and go live. See [06 Go-live checklist](06-go-live-checklist.md).

## Fast start on JavaScript

The Peek app CLI scaffolds a Next.js app with all four parts in place:

```bash
npm install -g @peektravel/app-cli
peek init example-app
```

See the [CLI README](https://github.com/peek-travel/app-cli#readme) and its
[recipes](https://github.com/peek-travel/app-cli/blob/main/docs/recipes/README.md).
The CLI also writes agent skills into `.claude/skills`. The source of those skills
is [`src/skills`](https://github.com/peek-travel/app-cli/tree/main/src/skills) in
the CLI repository. They explain each part of an app in depth.

On another stack, follow the detail pages in this folder and use the Python SDK
or the JavaScript SDK on your server.
