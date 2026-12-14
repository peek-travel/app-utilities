import { describe, expect, it } from "vitest";

import {
  MAX_SEARCH_RANGE_DAYS,
  normalizeSearchDate,
  validateSearchRange,
} from "../../src/internal/peek/search-date-range.js";
import { InvalidInputError } from "../../src/errors.js";

/** Returns the thrown InvalidInputError (fails if nothing/other is thrown). */
function caught(fn: () => unknown): InvalidInputError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(InvalidInputError);
    return e as InvalidInputError;
  }
  throw new Error("expected InvalidInputError");
}

describe("normalizeSearchDate", () => {
  it("expands a date-only value to midnight", () => {
    expect(normalizeSearchDate("2026-01-15")).toBe("2026-01-15T00:00:00");
  });

  it("strips milliseconds and keeps UTC for a Z datetime", () => {
    expect(normalizeSearchDate("2026-01-15T10:00:00.500Z")).toBe("2026-01-15T10:00:00");
  });

  it("converts a timezone offset to UTC", () => {
    expect(normalizeSearchDate("2026-01-15T10:00:00+02:00")).toBe("2026-01-15T08:00:00");
  });

  it("keeps the wall-clock of a naive datetime", () => {
    expect(normalizeSearchDate("2026-01-15T10:00:00")).toBe("2026-01-15T10:00:00");
  });

  it.each(["2026-02-30", "2026-13-01", "2026/01/15", "2026-01-15T25:00:00", "nope"])(
    "throws INVALID_DATE for %s",
    (bad) => {
      const err = caught(() => normalizeSearchDate(bad, "start"));
      expect(err.code).toBe("INVALID_DATE");
      expect(err.field).toBe("start");
    },
  );
});

describe("validateSearchRange", () => {
  it("exposes a 28-day limit", () => {
    expect(MAX_SEARCH_RANGE_DAYS).toBe(28);
  });

  it("returns normalized bounds for a valid range", () => {
    expect(validateSearchRange("2026-01-01", "2026-01-10T00:00:00Z")).toEqual({
      start: "2026-01-01T00:00:00",
      end: "2026-01-10T00:00:00",
    });
  });

  it("allows a span of exactly the maximum", () => {
    expect(() => validateSearchRange("2026-01-01T00:00:00Z", "2026-01-29T00:00:00Z")).not.toThrow();
  });

  it("throws DATE_RANGE_TOO_LARGE past the maximum", () => {
    const err = caught(() => validateSearchRange("2026-01-01T00:00:00Z", "2026-01-30T00:00:00Z"));
    expect(err.code).toBe("DATE_RANGE_TOO_LARGE");
  });

  it("throws INVALID_DATE_RANGE when start and end are the same day", () => {
    const err = caught(() => validateSearchRange("2026-01-15T09:00:00Z", "2026-01-15T17:00:00Z"));
    expect(err.code).toBe("INVALID_DATE_RANGE");
  });

  it("throws INVALID_DATE_RANGE when end precedes start", () => {
    const err = caught(() => validateSearchRange("2026-01-20", "2026-01-10"));
    expect(err.code).toBe("INVALID_DATE_RANGE");
  });

  it("throws INVALID_DATE for an impossible bound", () => {
    const err = caught(() => validateSearchRange("2026-02-30", "2026-03-10"));
    expect(err.code).toBe("INVALID_DATE");
  });
});
