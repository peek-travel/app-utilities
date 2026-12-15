# Build a Peek app: start guide

This guide tells you how to build an app for the Peek app registry. An app
runs on your own server. Peek installs it for an operator account, embeds its
settings page in the Peek back office, and sends it install events.

This guide is an overview. Each step links to a detail page in this folder.
The detail pages link to the SDK documents. They do not repeat them.

## Read this first

A Peek app is **an embedded panel, not a standalone website**. These five facts
cause most of the confusion on a first build:

- **The iframe is the product.** Peek loads your settings page inside its back office. A page that opens on its own does not show the real flow. See [03](03-settings-page.md).
- **Nobody logs in to your app.** Peek sends the identity of the signed-in operator to the page as a signed token. Your app verifies it. It does not build a login. See [03](03-settings-page.md).
- **The install webhook is the only source of the install id, the account id, and the API URL.** Until the first install event arrives, your app has no install record and cannot load Peek data. That is expected. See [02](02-install-webhook.md).
- **Data is scoped by install, not by user.** There is no app user per Peek account. Scope every record by the install. See [05](05-store-your-data.md).
- **The Peek API is per install.** Build the client from the stored install record. Never hardcode an install id, a platform, or an API URL. See [04](04-call-the-api.md).

## What an app must have

| Part | Why | Detail page |
| --- | --- | --- |
| A manifest in the registry | Tells Peek the URL of your settings page and the URL of your install webhook. | [01 Register the app](01-register-the-app.md) |
| An install webhook endpoint | The only place your app receives the install id, the account id, and the API URL of an install. Without it your app cannot call the Peek API. | [02 The install webhook](02-install-webhook.md) |
| A settings page that runs in an iframe | Peek loads this page inside the back office. It is the main page an operator sees after the install. | [03 The settings page](03-settings-page.md) |
| Calls to the Peek API through an SDK | The SDK builds the client for an install, verifies the user token, and parses webhooks. | [04 Call the Peek API](04-call-the-api.md) |
| Storage scoped by install | Your records belong to an install, not to a user. | [05 Store your data](05-store-your-data.md) |
| Odyssey UI components | Apps must look like one product. Build the page from the SDK's `<ody-*>` components and tokens. | [06 Design and UI](06-design-and-ui.md) |

## The two SDKs

Use one of the two official SDKs. Do not call the API directly.

| Stack | Package | Install |
| --- | --- | --- |
| JavaScript / TypeScript (Node.js) | `@peektravel/app-utilities` | `npm install @peektravel/app-utilities` |
| Python 3.11 or later (async) | `peek-app-utilities` | `pip install peek-app-utilities` |

The two packages have the same version number, the same resources, and the
same behavior. See [07 The SDKs](07-sdks.md) for the document map of each
package.

## The order of work

1. Register the app and push the manifest. See [01](01-register-the-app.md).
2. Build the install webhook endpoint. Store what it delivers. See [02](02-install-webhook.md).
3. Build the settings page and its API routes. See [03](03-settings-page.md).
4. Call the Peek API through the SDK. See [04](04-call-the-api.md).
5. Scope your stored data by install. See [05](05-store-your-data.md).
6. Build the pages with the Odyssey components. See [06](06-design-and-ui.md).
7. Publish, register the public URLs, install from Peek, and test inside Peek. See [08 Go-live checklist](08-go-live-checklist.md).

Stuck? See [09 Good to know](09-good-to-know.md) for short answers to the
questions that come up on a first build.

## Fast start on JavaScript

The Peek app CLI scaffolds a Next.js app with all parts in place. It also runs
your local app inside a real Peek install through a tunnel:

```bash
npm install -g @peektravel/app-cli
peek init example-app
```

See the [CLI README](https://github.com/peek-travel/app-cli#readme) and its
[recipes](https://github.com/peek-travel/app-cli/blob/main/docs/recipes/README.md).
The CLI also writes agent skills into `.claude/skills`. The source of those skills
is [`src/skills`](https://github.com/peek-travel/app-cli/tree/main/src/skills) in
the CLI repository. They explain each part of an app in depth.

On another stack or another host, follow the detail pages in this folder and
use the Python SDK or the JavaScript SDK on your server.
