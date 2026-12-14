import { describe, expect, it } from "vitest";

import {
  MAX_SEARCH_RANGE_DAYS,
  assertSearchRangeWithinLimit,
} from "../../src/internal/peek/search-date-range.js";

describe("assertSearchRangeWithinLimit", () => {
  it("exposes a 28-day limit", () => {
    expect(MAX_SEARCH_RANGE_DAYS).toBe(28);
  });

  it("allows a range within the limit", () => {
    expect(() =>
      assertSearchRangeWithinLimit("2026-01-01T00:00:00Z", "2026-01-10T00:00:00Z"),
    ).not.toThrow();
  });

  it("allows a range of exactly the maximum", () => {
    expect(() =>
      assertSearchRangeWithinLimit("2026-01-01T00:00:00Z", "2026-01-29T00:00:00Z"),
    ).not.toThrow();
  });

  it("throws one millisecond past the maximum", () => {
    expect(() =>
      assertSearchRangeWithinLimit("2026-01-01T00:00:00.000Z", "2026-01-29T00:00:00.001Z"),
    ).toThrow(/must not exceed 28 days/);
  });

  it("throws on an unparseable start or end", () => {
    expect(() => assertSearchRangeWithinLimit("not-a-date", "2026-01-10T00:00:00Z")).toThrow(
      /valid ISO-8601/,
    );
    expect(() => assertSearchRangeWithinLimit("2026-01-01T00:00:00Z", "nope")).toThrow(
      /valid ISO-8601/,
    );
  });
});
