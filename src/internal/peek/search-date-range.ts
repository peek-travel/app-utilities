/**
 * Shared guard for time-range sale searches. Both `BookingService` and
 * `StandaloneAddOnSalesService` read by a `start`/`end` range and cap it at the
 * same maximum span so a single over-wide query can't pull an unbounded result
 * set (and to keep the two search surfaces consistent).
 */

/** Maximum span, in days, allowed for a time-range sale search. */
export const MAX_SEARCH_RANGE_DAYS = 28;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ERROR_INVALID_RANGE =
  "search range start and end must be valid ISO-8601 datetimes";
const ERROR_RANGE_TOO_LARGE = `search range must not exceed ${MAX_SEARCH_RANGE_DAYS} days`;

/**
 * Throws when `start`/`end` are not valid datetimes or the span from `start` to
 * `end` exceeds {@link MAX_SEARCH_RANGE_DAYS}. A span of exactly the maximum is
 * allowed. Validate before issuing any request so an over-wide range fails fast.
 */
export function assertSearchRangeWithinLimit(start: string, end: string): void {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new Error(ERROR_INVALID_RANGE);
  }
  if (endMs - startMs > MAX_SEARCH_RANGE_DAYS * MS_PER_DAY) {
    throw new Error(ERROR_RANGE_TOO_LARGE);
  }
}
