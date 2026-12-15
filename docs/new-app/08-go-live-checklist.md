# 08 Go-live checklist

[Back to the start guide](README.md)

Work through this list in order. The order matters: the webhook URL needs the
published origin, and the install record needs the webhook.

## 1. Publish

- [ ] The app runs at its public origin. Copy the exact origin, for example `https://my-app.example.com`.
- [ ] The host holds the production app id and app secret as secrets. The test app values from `.env.local` are not on the host.
- [ ] The app fails at start if a required configuration value is missing.

## 2. Register

- [ ] The production app exists in the registry. See [01](01-register-the-app.md).
- [ ] The manifest declares `app_registry_settings_url@v1`, `app_registry_webhook@v1`, and `peek_backoffice_api@v1`.
- [ ] You pushed the manifest with `peek apps push`.
- [ ] You pointed the production app at the published origin with `peek apps use-url <url> --prod`.
- [ ] The install webhook URL is the absolute URL on the published origin, for example `https://my-app.example.com/webhooks/install`.
- [ ] You wrote the store listing in the portal: name, description, icon, screenshots.

## 3. Check the server

- [ ] The install webhook route is public. It verifies the token and stores the record. It returns `500` on an unknown status or platform.
- [ ] The settings page sends a `frame-ancestors` header that allows `https://pro-app.peek.com`, and no `X-Frame-Options: DENY`. On a host without wildcard support, the origin is listed explicitly.
- [ ] Every API route verifies the token with the SDK before it reads data. A missing secret gives `500`, a bad token gives `401`, a token for another install gives `403`.
- [ ] The API client for an install uses the stored `apiUrl` and `platform`.
- [ ] Every stored record carries the install data id.
- [ ] Logs hold no tokens and no customer data.
- [ ] The pages use the Odyssey `<ody-*>` components and tokens, and show no app title bar. See [06](06-design-and-ui.md).

## 4. Install and test inside Peek

- [ ] Install the app from Peek. On JavaScript, `peek dev` installs your local app through a tunnel.
- [ ] The install webhook received the `installed` event. The stored record is active and has a non-empty `apiUrl`.
- [ ] The settings page loads in the frame and shows the account name and platform.
- [ ] One real read of Peek data works, for example a booking search.
- [ ] Uninstall the test install. The `uninstalled` event arrived and the data of the install is gone.
- [ ] You tested on a sandbox or test account, not on a live operator account.

## Test limits to know

- The token handshake runs only inside a Peek frame. A browser preview outside Peek cannot test it.
- Placeholder text in a form looks like real data in a screenshot. Read the stored record to decide whether a value is real.

## Read more

- CLI skill [`platform/peek/manifest-and-deploy`](https://github.com/peek-travel/app-cli/blob/main/src/skills/platform/peek/manifest-and-deploy/SKILL.md): the env contract and a symptom table for 401 and 404 errors.
