# 06 Design and UI components

[Back to the start guide](README.md)

Apps in the Peek back office must look like one product. Peek ships its design
system, **Odyssey**, inside the JavaScript SDK as framework-agnostic web
components. Use them for every operator-facing page. Do not build your own
buttons, inputs, tables, or dialogs.

## Load Odyssey

```ts
import "@peektravel/app-utilities/ui";            // registers every <ody-*> element
import "@peektravel/app-utilities/ui/tokens.css"; // design tokens
import "@peektravel/app-utilities/ui/odyssey.css"; // component styles
```

The components use the light DOM and have no dependencies. They work in React,
Vue, Angular, Svelte, or plain HTML. A Python backend serves a page that loads
them from the npm package or a CDN. Load the CSS eagerly, and gate the first
render on `whenOdysseyReady()` if you register the elements lazily.

## The style rules

| Rule | Detail |
| --- | --- |
| Open on the content | Peek draws the app name and navigation around the frame. Do not render an app title bar or a top navigation inside the frame. A heading for the current view is fine. |
| Wrap the page | Put the page content in `<ody-app-page-container>`. It gives the standard responsive gutter. `<ody-page-container>` is deprecated. |
| Design for 868 px first | The narrow page width is `--layout-page-width-narrow` (868 px). The wide width is `--layout-page-width-wide` (1310 px). |
| Space with tokens | Use `--gap8`, `--gap16` (the default), `--gap24`, and `--gap32`. Do not use magic numbers. |
| Type with tokens | Text uses `--ody-font-family` (IBM Plex Sans). Use a monospace font for reference numbers. |
| Color with tokens | Use `--color-<name>-<shade>`, for example `--color-interaction-300`, `--color-success-300`. Do not hardcode brand colors. |
| Primary actions | One primary `<ody-button variant="primary">` per view. Secondary actions use the other variants. |
| Status | Show status with `<ody-tag>` and `<ody-status-dot>`, not with custom colored text. |
| Empty and loading states | Use `<ody-empty-state>`, `<ody-loading-spinner>`, and `<ody-loading-bar>`. |
| Feedback | Use `<ody-alert>` for inline messages and `toast()` with `<ody-toast-host>` for transient ones. |
| Copy | Never tell the operator to "reload the page". There is no page to reload inside the frame. Say "close and reopen the app", or give an in-app retry button. |
| Documents | A printable document, for example an invoice, is a fixed sheet with a print stylesheet. Hide the app controls in print. |

## The components

The full list, with every attribute, property, and event, is in the
[UI components reference](../html/ui.html). Each component is rendered live
there. The groups:

| Group | Components |
| --- | --- |
| Layout and structure | `ody-app-page-container`, `ody-section-rows`, `ody-section-columns`, `ody-two-column`, `ody-card`, `ody-panel`, `ody-collapsible-section`, `ody-divider`, `ody-horizontal-divider`, `ody-breadcrumb`, `ody-list-item`, `ody-inline-list`, `ody-stat-summary`, `ody-product-indicator`, `ody-empty-state` |
| Display | `ody-button`, `ody-tag`, `ody-alert`, `ody-message`, `ody-status-dot`, `ody-check-in-status`, `ody-loading-spinner`, `ody-loading-bar` |
| Form inputs | `ody-input`, `ody-inline-input`, `ody-search-input`, `ody-money-input`, `ody-percentage-input`, `ody-checkbox`, `ody-checkbox-group`, `ody-radio-button-group`, `ody-toggle-button` |
| Data and selection | `ody-table`, `ody-table-header`, `ody-dropdown-single`, `ody-dropdown-multi`, `ody-option`, `ody-datepicker` |
| Interactive | `ody-tabs`, `ody-accordion`, `ody-collapsible`, `ody-split-button`, `ody-copy-button` |
| Overlays | `ody-modal`, `ody-popover`, `ody-tooltip`, `ody-toast-host` |
| Icons | `ody-icon` (line icons, in `currentColor`), `ody-brand-icon` (logos and illustrations) |

The set grows with each version. Read the installed package's `dist/ui/index.d.ts`
and the reference page for the current list.

## Usage conventions

- **Scalars are attributes.** `<ody-button variant="primary" left-icon="plus">Add</ody-button>`.
- **Rich data are properties.** Set arrays and objects on the element: `el.columns = [...]`, `el.data = [...]`. Grouped components also take a JSON `options` or `tabs` attribute.
- **Events are `CustomEvent`s.** Read the payload from `event.detail`.
- **Content is light-DOM children.** The component renders your child nodes. Conditional and mapped children work without a wrapper.
- **Icons fail silently.** An unknown icon name renders nothing. Get the names from `iconNames()` and `brandIconNames()` in the browser, or from the reference page.
- **React 19** sets props as DOM properties. The components accept that. Read live state such as `isOpen` through events, not by assignment.

## Localization

Content you pass in is yours to localize. The components' own strings follow
the nearest `lang` attribute. Register a bundle with `registerTranslation(lang, terms)`.
The date picker formats dates for the resolved language and keeps its value as
ISO `yyyy-mm-dd`. The install record carries the account's time zone. See [02](02-install-webhook.md).

## Design sign-off with a mockup

Before you build a view, make a single-file HTML mockup with the CDN includes
and the real components. Let the operator or product owner click through it.
Put alternative layouts in tabs of the same file so they compare directly.
The CLI skill ships a
[mockup template](https://github.com/peek-travel/app-cli/blob/main/src/skills/stack/javascript/odyssey-ui/mockup-template.html).

## Read more

- [UI components reference](../html/ui.html): every component, rendered live, with attributes, properties, and events.
- [README, UI components](../../README.md#ui-components-ui): loading, lazy registration, React 19 notes, localization.
- CLI skill [`stack/javascript/odyssey-ui`](https://github.com/peek-travel/app-cli/blob/main/src/skills/stack/javascript/odyssey-ui/SKILL.md): tokens, the no-chrome rule, the mockup workflow.
