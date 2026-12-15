# 09 Good to know

[Back to the start guide](README.md)

Short answers to the questions that come up on a first build. Each answer links
to the page with the detail.

## Install and connection

**I installed the app and Peek shows "could not connect to https://my-app.example.com/settings".**
Your host does not allow Peek to embed the page. Send a `frame-ancestors` header
that allows `https://pro-app.peek.com`, and remove `X-Frame-Options: DENY` on the
settings routes. If your host does not accept a wildcard origin, add
`https://pro-app.peek.com` as an explicit entry. This is a security header on
your host, not a code bug. See [03](03-settings-page.md).

**The app is installed but shows no Peek data.**
Your app has no install record until the install webhook delivers. Check three
things in order: the app is published at its public origin, the webhook URL is
registered as an absolute URL on that origin, and the webhook route is public.
See [02](02-install-webhook.md).

**The install webhook never fires.**
The route is behind a login, or the registered URL does not match the published
origin. A webhook route behind a login answers `401` and Peek cannot reach it.
See [01](01-register-the-app.md).

**Peek delivered an event with a status I do not know. What do I return?**
`500`. Peek treats any `2xx` as delivered and never sends the event again. A
silent `200` drops the lifecycle change forever. See [02](02-install-webhook.md).

**Do I get the account id from the API or from the token?**
From neither. The install webhook is the only source of the account id, the API
URL, the platform, and the time zone. See [02](02-install-webhook.md).

**The operator uninstalled and installed again. The install id is different.**
That is normal. Track the operator on the account id, which does not change.
Mint a new install data id on a real reinstall. See [02](02-install-webhook.md).

**An update event arrived with an empty `apiUrl`.**
Empty means "not reported this time". Keep the stored value. See [02](02-install-webhook.md).

## Identity and login

**Do I build a login page?**
No. Peek sends the signed-in operator's identity to the page as a signed token.
Verify it with the SDK. Build a user mapping only if you must link the Peek user
to an existing user system of your own. See [03](03-settings-page.md).

**Can I store the token in a cookie?**
No. Third-party cookies are blocked inside the frame. Keep the token in memory
and send it with each request. See [03](03-settings-page.md).

**Every request returns 401 after deploy.**
The app id and app secret on the host do not belong to the same app that issues
the tokens. The most common cause is the test app's values from `.env.local` on
the production host. See [01](01-register-the-app.md).

**A missing secret made every request return 401.**
A server misconfiguration must return `500`, not `401`. Check your configuration
before you verify the token. See [03](03-settings-page.md).

**The token names an install that is not the active one.**
Reject with `403`. The active install comes from your stored webhook record.
See [03](03-settings-page.md).

**Is the token's user id the account id?**
No. It is the id of the person. The account id comes from the install webhook.
See [03](03-settings-page.md).

## Data

**How do I scope records without a user table?**
By the install data id you mint per install. Verify the token first, then read
or write with your server's own credentials, filtered by that id. See [05](05-store-your-data.md).

**The operator saved settings before the install. After the install they are gone.**
The scope changed from the pre-install value to the install data id. This is
intended. Tell the operator in the page. See [05](05-store-your-data.md).

**Customer names and emails are null.**
`fullCustomerAccess` is `false` by default. Set it to `true` only if the app
must contact customers or move money. See [04](04-call-the-api.md).

**A booking search throws before any request.**
The time range is wider than 28 days. Split it into 28-day searches and merge.
See [04](04-call-the-api.md).

**Where is the customer's company name on a booking?**
In the custom question answers. It is not a first-class field. See [04](04-call-the-api.md).

**Booking totals do not add up with taxes and fees.**
Taxes and fees are already included in `valueAmount`. Do not add them again.
See [04](04-call-the-api.md).

## Testing

**Can I test the page in a normal browser preview?**
Not the real flow. The token handshake needs the Peek parent frame. Test inside
a Peek install. On JavaScript, `peek dev` installs your local app through a
tunnel. See [08](08-go-live-checklist.md).

**The form looks filled in my screenshot, but the record is empty.**
Placeholder text looks like real data. Read the stored record, not the
screenshot. See [08](08-go-live-checklist.md).

**Which account do I test on?**
A sandbox or test account. Never a live operator account. See [08](08-go-live-checklist.md).

## Design

**Can I use my own component library?**
Use the Odyssey `<ody-*>` components from the SDK for every operator-facing
page. Apps must look like one product in the back office. See [06](06-design-and-ui.md).

**Do I render my app's name at the top of the page?**
No. Peek draws the app name and navigation around the frame. Open on the content.
See [06](06-design-and-ui.md).

**My icon does not render and there is no error.**
The icon name is unknown. Get the names from `iconNames()` or the reference page.
See [06](06-design-and-ui.md).

## Platforms

**My app must run on Connect&Go or ACME too.**
The same registry, manifest, webhook, and token model apply. The install record's
`platform` field selects the access service. The SDK factory builds the right one.
See [04](04-call-the-api.md) and [07](07-sdks.md).

**Can I call the Peek API without the SDK?**
Use the SDK. Raw calls against a live account are risky and the SDK is the
supported surface. See [07](07-sdks.md).
