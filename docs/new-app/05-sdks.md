# 05 The SDKs

[Back to the start guide](README.md)

Two official SDKs wrap the Peek back-office API. They ship in lockstep: the same
version number, the same resources, the same models, the same behavior. Method
names in Python are the TypeScript names in snake_case.

| | JavaScript / TypeScript | Python |
| --- | --- | --- |
| Package | `@peektravel/app-utilities` on npm | `peek-app-utilities` on PyPI |
| Runtime | Node.js. The API clients do not run on an Edge runtime. | Python 3.11 or later. Async only. |
| Repository | [peek-travel/app-utilities](https://github.com/peek-travel/app-utilities) | [peek-travel/app-utilities-py](https://github.com/peek-travel/app-utilities-py) |
| Start here | [README](../../README.md) | [README](https://github.com/peek-travel/app-utilities-py/blob/main/README.md) |
| Map for AI agents | [`llms.txt`](../../llms.txt) | [`llms.txt`](https://github.com/peek-travel/app-utilities-py/blob/main/llms.txt) |
| Webhooks guide | [`docs/webhooks.md`](../webhooks.md) | [`docs/webhooks.md`](https://github.com/peek-travel/app-utilities-py/blob/main/docs/webhooks.md) |
| Pricing guide | [`docs/external/pricing-api.md`](../external/pricing-api.md) | [`docs/external/pricing-api.md`](https://github.com/peek-travel/app-utilities-py/blob/main/docs/external/pricing-api.md) |
| HTML reference | [Peek](../html/peek.html), [CNG](../html/cng.html), [ACME](../html/acme.html), [UI components](../html/ui.html) | [Peek](https://github.com/peek-travel/app-utilities-py/blob/main/docs/html/peek.html), [CNG](https://github.com/peek-travel/app-utilities-py/blob/main/docs/html/cng.html), [ACME](https://github.com/peek-travel/app-utilities-py/blob/main/docs/html/acme.html) |
| Changelog | [`changelog.md`](../../changelog.md) | [`changelog.md`](https://github.com/peek-travel/app-utilities-py/blob/main/changelog.md) |
| Typed contract | `dist/index.d.ts` in the installed package | Docstrings and `py.typed` in the installed package |

## What each SDK gives an app

| Need | JavaScript | Python |
| --- | --- | --- |
| Verify the user token from the settings page | `verifyPeekAuthToken` | `verify_peek_auth_token` |
| Verify and parse the install webhook | `parseInstallWebhook` | `parse_install_webhook` |
| Build the client for a stored install | `createAccessServiceForInstall` | `create_access_service_for_install` |
| Parse a booking or waiver webhook | `parseBookingWebhook`, `parseWaiverWebhook` | `parse_booking_webhook`, `parse_waiver_webhook` |
| UI components for the settings page | `@peektravel/app-utilities/ui` | Load the npm package in the page |

Read the installed package for the exact method list. The surface grows with
each version. Read the changelog before you update.

## Agent skills

The Peek app CLI composes agent skills into each scaffolded app. The source is
[`src/skills`](https://github.com/peek-travel/app-cli/tree/main/src/skills) in
the CLI repository. The skills have three groups:

| Group | Content |
| --- | --- |
| `global` | The platform-neutral model: embed and auth, webhooks, back-office data, manifest and deploy, MCP endpoint, testing. |
| `platform/peek`, `platform/cng`, `platform/acme` | The concrete contract of each platform. |
| `stack/javascript` | Node.js, Next.js, the JavaScript SDK, Odyssey UI, Vitest, deploy. |

The skills target the JavaScript stack. The `global` and `platform` groups apply
to a Python app as well.
