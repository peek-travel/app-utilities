# 06 Go-live checklist

[Back to the start guide](README.md)

Work through this list before you publish the production app.

## Registry

- [ ] The production app exists in the registry. You have its app id and app secret.
- [ ] The manifest declares `app_registry_settings_url@v1`, `app_registry_webhook@v1`, and `peek_backoffice_api@v1`.
- [ ] You pushed the manifest with `peek apps push`.
- [ ] You pointed the production app at the deployed URL with `peek apps use-url <url> --prod`.
- [ ] You wrote the store listing in the portal: name, description, icon, screenshots.

## Server

- [ ] The host holds the production app id and app secret as secrets. The test app values from `.env.local` are not on the host.
- [ ] The app fails at start if a required configuration value is missing.
- [ ] The install webhook endpoint verifies the token and stores the record. It returns `500` on an unknown status.
- [ ] The settings page sends the `frame-ancestors` header and no `X-Frame-Options: DENY`.
- [ ] Every API route verifies the `x-peek-auth` token with the SDK.
- [ ] The API client for an install uses the stored `apiUrl`.
- [ ] Logs hold no tokens and no customer data.

## Test

- [ ] You installed the test app from the App Store through `peek dev` and the page loaded in the frame.
- [ ] The install webhook received the `installed` event for the test install.
- [ ] You uninstalled the test app and the `uninstalled` event removed its data.
- [ ] You tested on a sandbox account, not on a live operator account.

## Read more

- CLI skill [`platform/peek/manifest-and-deploy`](https://github.com/peek-travel/app-cli/blob/main/src/skills/platform/peek/manifest-and-deploy/SKILL.md): the env contract and a symptom table for 401 and 404 errors.
