# 01 Register the app

[Back to the start guide](README.md)

Peek knows your app from a **manifest** in the app registry. The manifest lists
the **extensions** your app uses. Two extensions are the minimum for a working
app. A third grants API access.

## The extensions you need

| Extension | What it declares | Required |
| --- | --- | --- |
| `app_registry_settings_url@v1` | The URL of your settings page. Peek loads it in an iframe after the install. | Yes |
| `app_registry_webhook@v1` | The URL of your install webhook endpoint. Peek posts install, update, and uninstall events to it. | Yes. See [02](02-install-webhook.md). |
| `peek_backoffice_api@v1` | Access to the Peek back-office API for the install. | Yes, if your app reads or writes Peek data. |

Other extensions exist, for example booking event webhooks and an MCP endpoint.
List them with the CLI:

```bash
npx @peektravel/app-cli@latest extensions list --platform peek
```

```bash
npx @peektravel/app-cli@latest extensions show app_registry_settings_url@v1
```

## The manifest

The manifest is a flat object. The `global` key holds the extensions that are not
platform-specific. One key per platform holds the platform extensions.

```json
{
  "global": [
    { "slug": "app_registry_settings_url@v1",
      "configuration": { "url": "/settings", "url_mode": "prepend_base_url" } },
    { "slug": "app_registry_webhook@v1",
      "configuration": { "url": "/webhooks/install" } }
  ],
  "peek": [ { "slug": "peek_backoffice_api@v1", "configuration": {} } ],
  "acme": null,
  "cng": null
}
```

The manifest does not hold the app slug, the base URL, or the store listing. The
CLI sets the base URL per environment. You write the listing in the portal.

## The URLs Peek calls

Peek calls two URLs on your server. Both are built from your **published
origin** plus the path in the manifest.

| URL | Example | Rule |
| --- | --- | --- |
| Settings page | `https://my-app.example.com/settings` | Peek loads it in an iframe. Put every operator-facing route under this path, for example `/settings/invoices/42`. The root `/` can redirect to it. |
| Install webhook | `https://my-app.example.com/webhooks/install` | Peek posts to it without a user session. The route must be public. An app that puts it behind a login answers `401` and no install ever reaches you. |

Use the exact published origin. Do not derive it from the app name. A URL
registered outside the manifest, for example in the portal, must be the absolute
URL with that origin.

## Register with the CLI

The CLI is the tool for the registry. Sign in first.

```bash
npx @peektravel/app-cli@latest auth login
```

| You have | Command |
| --- | --- |
| Nothing | `peek init example-app` |
| A codebase, no app | `peek apps link example-app --create` |
| A codebase and an app | `peek apps link example-app` |

Push a changed manifest with `peek apps push`. Point a deployed app at its public
URL with `peek apps use-url <url> --prod`.

The registration gives your app two values. Keep them as secrets on your server.

| Value | Use |
| --- | --- |
| App id | The token issuer. The SDK config field `issuer`. |
| App secret | Signs the tokens Peek sends and the tokens the SDK mints. The SDK config field `jwtSecret` or `jwt_secret`. |

## Test app and production app

The CLI dev loop creates a **test app** next to your app. It publishes the test
app at a tunnel URL and writes the test app's id and secret to `.env.local`.
The app you deploy to production uses its own id and secret. Do not mix the two
sets. A mixed set makes every request fail with 401.

## Read more

- [CLI README](https://github.com/peek-travel/app-cli#readme): all commands and the two app files.
- [Recipe 01: a brand new app](https://github.com/peek-travel/app-cli/blob/main/docs/recipes/01-new-app.md).
- [Recipe 03: an existing codebase](https://github.com/peek-travel/app-cli/blob/main/docs/recipes/03-existing-codebase-existing-app.md).
- CLI skills [`global/cli`](https://github.com/peek-travel/app-cli/blob/main/src/skills/global/cli/SKILL.md) and [`platform/peek/manifest-and-deploy`](https://github.com/peek-travel/app-cli/blob/main/src/skills/platform/peek/manifest-and-deploy/SKILL.md).
