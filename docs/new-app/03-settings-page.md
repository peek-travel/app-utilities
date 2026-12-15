# 03 The settings page

[Back to the start guide](README.md)

Peek shows your app to the operator inside the back office. It loads the URL
you declared with `app_registry_settings_url@v1` in an **iframe**. This page is
the main page of your app. Build it as a page that runs inside a frame.

## An embedded panel, not a standalone website

- The frame is the product. A page that opens on its own does not show the real flow.
- Your host must allow Peek to embed the page. If it does not, the install shows an error such as "could not connect to https://my-app.example.com/settings". That is a browser security header on your host, not a code bug. See "Make the page iframe ready" below.
- Put every operator-facing route under the settings path. Peek loads the settings URL and your page navigates inside the frame from there. The root `/` only redirects.
- You cannot test the token handshake in a normal browser preview. There is no Peek parent frame there. Test the real flow inside a Peek install. On JavaScript, `peek dev` does this for you through a tunnel.

## No separate login

The operator is signed in to Peek. Peek passes that identity to your page in a
signed token. Your app does not show a login form and does not create accounts.

The token names:

| Claim | Content |
| --- | --- |
| `installId` | The install the operator acts on. Build the API client from it. |
| `displayVersion` | The app version Peek loaded. |
| `user` | The signed-in Peek user: id, name, email, locale, admin flag, platform. Can be null. |

Build your own user mapping only if your app must link the Peek user to an
account in an existing user system. In that case, map on the Peek user id and
the install id. Do not ask for a password.

If your host platform has its own session, use it only when the page opens
outside Peek, for example in a direct preview. Inside Peek, the token is the
identity. This fallback is the reason a login page is never needed.

The user id is the id of the person. It is not the account id. The account id
comes only from the install webhook. See [02](02-install-webhook.md).

## How the page loads

1. Peek sends a `POST` request to your settings URL. The body carries the token.
2. Your server answers with the page. A common pattern is a redirect to a `GET` view, because the token cannot travel in a cookie inside a third-party frame.
3. The page asks the parent frame for a token with `postMessage`. It sends the message `{ type: "peek-iframe-token-refresh" }` to the Peek Pro origin, `https://pro-app.peek.com`.
4. Peek answers with `{ type: "peek-token-response", token }`.
5. The page keeps the token in memory. It renders the content only after the token arrives.
6. Each data request to your server carries the token, for example in the header `x-peek-auth: Bearer <token>`.
7. Your server verifies the token with the SDK **before** it touches any data. Then it builds the API client for the install.
8. On a `401`, the page asks for a new token on the same channel and retries once. A second failure is shown to the operator.

Only one component per page asks for the token. Post the request only to the
Peek Pro origin, never to `*`. Accept a token response only when the message
origin is a Peek origin.

## Verify the token on the server

Do not decode the token yourself. Use the SDK.

| SDK | Call | Document |
| --- | --- | --- |
| JavaScript | `new PeekAccessService(config).verifyPeekAuthToken(token)` | [`llms.txt`](../../llms.txt) and the [Peek HTML reference](../html/peek.html) |
| Python | `PeekAccessService(config).verify_peek_auth_token(token)` | [`llms.txt`](https://github.com/peek-travel/app-utilities-py/blob/main/llms.txt) and the [Peek HTML reference](https://github.com/peek-travel/app-utilities-py/blob/main/docs/html/peek.html) |

Then apply these rules:

| Condition | Response |
| --- | --- |
| Your own configuration is missing, for example the app secret | `500`. Log the reason. A server misconfiguration must not look like a bad user session. |
| The token fails verification | `401`. Log the reason only. Do not log the token or the claims. |
| The token `installId` is not the id of an active stored install | `403`. The install record comes from the webhook. See [02](02-install-webhook.md). |

## Make the page iframe ready

- Allow the Peek Pro back office, `https://pro-app.peek.com`, to open your page in an iframe. Send this header on the settings routes:

  ```http
  Content-Security-Policy: frame-ancestors 'self' https://pro-app.peek.com
  ```

  Without it the browser shows a blank frame or a "could not connect" error.
- A wildcard such as `*.peek.com peek.com` allows every Peek host, and the starter kit uses it. Many hosting platforms and allowlist settings do not accept a wildcard origin. In that case add `https://pro-app.peek.com` as an explicit entry. When in doubt, list the explicit origin as well as the wildcard.
- Do not send `X-Frame-Options: DENY` on those routes. If your host sets it for you, turn it off for the settings path.
- Do not use cookies or redirects to carry the token.
- Do not render data on the server at page load. No token exists at that moment.
- Do not render an app title bar or navigation. Peek shows the app name around the frame. Start with the content of the app.

The full frame-ancestors list is in `next.config.ts` of the
[starter kit](https://github.com/peek-travel/app-cli/tree/main/templates/nextjs-starter-kit).

## Use the Peek UI components

The JavaScript SDK ships the Odyssey `<ody-*>` web components and CSS tokens.
They give your page the look of the Peek back office: IBM Plex Sans text, IBM
Plex Mono for reference numbers, an 868 px content width, pill-shaped primary
buttons, and hairline borders. See the
[UI components reference](../html/ui.html) and the
[README, UI components](../../README.md#ui-components-ui). The components are
framework-agnostic. A Python backend can serve a page that loads them from the
npm package.

## Read more

- CLI skill [`global/embed-and-auth`](https://github.com/peek-travel/app-cli/blob/main/src/skills/global/embed-and-auth/SKILL.md): the identity model and the hard rules.
- CLI skill [`platform/peek/embed-and-auth`](https://github.com/peek-travel/app-cli/blob/main/src/skills/platform/peek/embed-and-auth/SKILL.md): the full request lifecycle and a worked route.
- CLI skill [`stack/javascript/odyssey-ui`](https://github.com/peek-travel/app-cli/blob/main/src/skills/stack/javascript/odyssey-ui/SKILL.md): layout conventions for the embedded page.
