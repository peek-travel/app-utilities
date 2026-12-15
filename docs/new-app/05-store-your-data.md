# 05 Store your data

[Back to the start guide](README.md)

Most apps store some data of their own: settings, documents, notes, sync
state. That data belongs to a **Peek install**, not to a user of your app.

## There is no app user per Peek account

Your app has no login and no user table for operators. See [03](03-settings-page.md).
So a record cannot be scoped by "the user who created it". Scope it by the
install instead.

## Scope every record by the install data id

The install data id is a marker you mint when an install is created or a real
reinstall happens. See the reinstall table in [02](02-install-webhook.md).
Store it on every record you write.

| Rule | Why |
| --- | --- |
| Verify the user token first, then read or write with your server's own credentials, filtered by the install data id. | The browser never reaches your storage directly. The token proves which install acts. |
| Key account data that must survive a reinstall on `accountId`. | The install id can change on a reinstall. The account id does not. |
| Key working data on the install data id. | A real reinstall mints a new id and the old data falls out of view. The app starts clean. |
| Remove the data of an install on `uninstalled`. | The operator expects an uninstall to remove their data from your app. |

## Before the first install event

The operator can open the settings page before the install webhook has
delivered. Pick a fixed scope value for that state, for example the literal
`uninstalled`, so a form can still save. Tell the operator in the page that data
saved before the install becomes invisible after the install, because the scope
changes. That is intended.

## Safe failures

- A filter on a field that a record does not have matches nothing. Old records without a scope field disappear. They do not leak into another install's view. That is the safe direction.
- A save that creates a row is visible only in the data. Check the scope field on the created record and delete test rows afterwards.

## Documents must not change after the fact

If your app issues documents, for example invoices or receipts, copy the
account details into the document at creation time. A later edit of the profile
must not rewrite an issued document.

## Read more

- CLI skill [`global/backoffice-data`](https://github.com/peek-travel/app-cli/blob/main/src/skills/global/backoffice-data/SKILL.md): ID normalization, scoping, and PII rules.
- CLI skill [`global/webhooks`](https://github.com/peek-travel/app-cli/blob/main/src/skills/global/webhooks/SKILL.md): when to mint a new install data id.
