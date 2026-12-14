# Coding Standards

- Except for log messages, do not put static strings directly in the code.
  Declare them as `const` (e.g. the `ERROR_*` and status constants at the top of
  the booking service) and share them where useful.
- Look for opportunities to simplify by extracting helper functions instead of
  duplicating logic; review new code for obvious duplication once complete.
- Don't put `await` inside a loop for independent work — use `Promise.all()`
  (see `addAddon` resolving the booking sale and parent item in parallel).
  Genuinely sequential work is the exception: cursor pagination
  (`BookingService.fetchPaginated`) must await each page to get the next cursor.
- Keep converters pure so they can be unit-tested without a client. Tests inject
  a fake `fetch` (and sometimes a fake `GraphQLClient`) — never hit the real
  network.
- Input validation lives in the service layer (id prefixes, currency format,
  positive-integer quantities, etc.); `normalizeBookingId` lowercases and
  converts `-` → `_`. Client-input violations throw the exported
  `InvalidInputError` (stable `.code`, optional `.field`) before any network call,
  so a consumer can map them to HTTP 400.
