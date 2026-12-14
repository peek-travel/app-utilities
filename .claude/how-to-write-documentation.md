# How to write documentation

This file governs **consumer-facing documentation** for `@peektravel/app-utilities`:
`changelog.md`, every file under `docs/changelogs/`, `llms.txt`, `README.md`,
`docs/external/*.md`, and the caller-facing copy in `docs/html/*.html` (the
`desc`/`notes`/`example` strings in each page's `render(...)` data).

Two rules govern this copy: **no implementation details** and **ASD-STE100**.

## 1. No implementation details

The audience is an SDK **caller**, not a maintainer. Write only what a caller can
observe or must act on: what a method returns, when it throws, what defaults
apply, what a field means.

Do **not** mention how the package works inside:

- the transport (GraphQL vs REST, "the gateway", "the quote", HTTP verbs,
  endpoint paths, the internal transport clients);
- internal operation names (e.g. `createQuoteV2`, `createOrderFromQuote`,
  `updateQuoteV2`, `amendOrder`), internal wire fields (e.g. `channelId`), or
  internal selection/pagination behavior ("which fields the SDK selects");
- internal normalization steps or internal type names that are not exported.

Keep public names: exported types, public method/field names, error classes, and
error `code` values. They are part of the caller contract.

(The one deliberate exception is the single, low-key `GraphQLClient` reference in
the `PeekAccessService` description in `peek.html` — see the HTML-reference rules
in `docs-sync.md`.)

## 2. ASD-STE100 (Simplified Technical English)

Write every sentence in Simplified Technical English.

### Sentence length and structure
- Procedural text: **20 words maximum** per sentence, imperative mood, **one
  instruction per sentence**. Put the condition before the command, separated by
  a comma.
- Descriptive text: **25 words maximum** per sentence. Use simple tenses and
  active voice. One topic per paragraph, **six sentences maximum** per paragraph.

### Vocabulary
- Use one word for one meaning. Keep the same term for the same thing; do not
  switch synonyms (use "start", not "commence" or "initiate").
- Give each term one part of speech and one meaning. "Fall" is downward movement
  only — do not use it for "decrease".
- A noun cluster has **three words maximum**. Break a longer cluster with a
  preposition ("error log for data-input validation", not a long modifier chain).
- Use American English spelling. Domain terms are acceptable when they appear in
  the exported types or a standard glossary.

### Verbs and modals
- Use only the infinitive, the imperative, simple present, simple past, simple
  future, and past participles used as adjectives. Do not use "has been" or
  "would have been".
- Use only the modals "can", "will", and "must". Change a required "should" to
  "must"; delete an optional "should". Do not use "may", "might", "could", or
  "ought to".

### Active voice and -ing
- Use active voice. Use passive voice only when the actor is unknown.
- Do not use an "-ing" verb or auxiliary. Do not use a comma-plus-gerund clause —
  write two sentences. "-ing" is allowed only as a technical noun or an approved
  dictionary word (e.g. "during").

### Structure
- Use a vertical list for three or more parallel items.
- Do not use semicolons or em-dashes. Write separate sentences, or join with a
  conjunction.
- In a warning, put the command or condition first, then the risk.

### Style
- State a fact. Do not emphasize its importance.
- Delete filler: "simply", "just", "leverage", "in order to".
- Do not use decorative triplets or opening pleasantries.
- Lead with the answer, not a restatement of the question.

## Where this does not apply

Internal docs and instructions are exempt: `docs/internal/*`, these `.claude/*`
files, `CLAUDE.md`, code comments, and TSDoc. Write those for a maintainer, in
plain clear English.
