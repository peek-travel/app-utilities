/**
 * Shared validation + normalization for time-range sale searches. Both
 * `BookingService` and `StandaloneAddOnSalesService` read by a `start`/`end`
 * range; this module enforces the same rules once and emits a canonical datetime
 * the gateway accepts.
 *
 * Rules (all throw {@link InvalidInputError} before any request):
 * - each bound is a real date-only (`YYYY-MM-DD`) or ISO datetime; impossible
 *   calendar dates (e.g. `2026-02-30`) are rejected (`INVALID_DATE`);
 * - the start day must be strictly before the end day, compared at day
 *   granularity (`INVALID_DATE_RANGE`);
 * - the span must not exceed {@link MAX_SEARCH_RANGE_DAYS} (`DATE_RANGE_TOO_LARGE`).
 *
 * Normalization strips milliseconds and, when the input carries a timezone
 * offset (or `Z`), converts to UTC; a naive datetime keeps its wall-clock. The
 * canonical output is `YYYY-MM-DDTHH:mm:ss`.
 */
import { InvalidInputError } from "../../errors.js";

/** Maximum span, in days, allowed for a time-range sale search. */
export const MAX_SEARCH_RANGE_DAYS = 28;

/** Stable {@link InvalidInputError} codes emitted by this module. */
export const DATE_ERROR_CODES = {
  invalidDate: "INVALID_DATE",
  invalidRange: "INVALID_DATE_RANGE",
  rangeTooLarge: "DATE_RANGE_TOO_LARGE",
} as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** True when y-mo-d (1-based month) is a real calendar date. */
function isRealDate(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function invalidDate(field: string): InvalidInputError {
  return new InvalidInputError(
    `${field} must be a valid date (YYYY-MM-DD) or ISO datetime`,
    { field, code: DATE_ERROR_CODES.invalidDate },
  );
}

/**
 * Normalizes a date-only or ISO datetime to canonical `YYYY-MM-DDTHH:mm:ss`
 * (milliseconds stripped; offset/`Z` converted to UTC, naive kept). Throws
 * {@link InvalidInputError} `INVALID_DATE` on an unparseable or impossible date.
 */
export function normalizeSearchDate(value: string, field = "date"): string {
  const raw = (value ?? "").trim();

  const dateOnly = DATE_ONLY_RE.exec(raw);
  if (dateOnly) {
    const [, y, mo, d] = dateOnly;
    if (!isRealDate(+y!, +mo!, +d!)) throw invalidDate(field);
    return `${y}-${mo}-${d}T00:00:00`;
  }

  const dt = DATETIME_RE.exec(raw);
  if (!dt) throw invalidDate(field);
  const [, y, mo, d, h, mi, s, offset] = dt;
  const second = s ? +s : 0;
  if (!isRealDate(+y!, +mo!, +d!) || +h! > 23 || +mi! > 59 || second > 59) {
    throw invalidDate(field);
  }

  if (offset) {
    // Carries a timezone — resolve to the UTC instant and emit UTC components.
    const instant = new Date(raw);
    if (Number.isNaN(instant.getTime())) throw invalidDate(field);
    return (
      `${instant.getUTCFullYear()}-${pad2(instant.getUTCMonth() + 1)}-${pad2(instant.getUTCDate())}` +
      `T${pad2(instant.getUTCHours())}:${pad2(instant.getUTCMinutes())}:${pad2(instant.getUTCSeconds())}`
    );
  }

  // Naive datetime — keep the wall-clock, just drop any milliseconds.
  return `${y}-${mo}-${d}T${h}:${mi}:${pad2(second)}`;
}

/**
 * Validates and normalizes a search range, returning canonical `start`/`end`.
 * Enforces real dates, strict start-day-before-end-day ordering, and the
 * {@link MAX_SEARCH_RANGE_DAYS} span cap. Throws {@link InvalidInputError}.
 */
export function validateSearchRange(
  start: string,
  end: string,
): { start: string; end: string } {
  const normalizedStart = normalizeSearchDate(start, "start");
  const normalizedEnd = normalizeSearchDate(end, "end");

  // Day granularity: the start day must be strictly before the end day.
  if (normalizedStart.slice(0, 10) >= normalizedEnd.slice(0, 10)) {
    throw new InvalidInputError("start date must be before end date", {
      field: "range",
      code: DATE_ERROR_CODES.invalidRange,
    });
  }

  // Compare spans as UTC instants (normalized values carry no offset).
  const span = Date.parse(`${normalizedEnd}Z`) - Date.parse(`${normalizedStart}Z`);
  if (span > MAX_SEARCH_RANGE_DAYS * MS_PER_DAY) {
    throw new InvalidInputError(
      `search range must not exceed ${MAX_SEARCH_RANGE_DAYS} days`,
      { field: "range", code: DATE_ERROR_CODES.rangeTooLarge },
    );
  }

  return { start: normalizedStart, end: normalizedEnd };
}
