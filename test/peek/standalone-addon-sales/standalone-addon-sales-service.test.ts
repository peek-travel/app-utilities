import { describe, expect, it } from "vitest";

import {
  GraphQLClient,
  type GraphQLClientOptions,
} from "../../../src/internal/peek/graphql-client.js";
import { peekApiEndpoints } from "../../../src/internal/peek/gateway-endpoints.js";
import { StandaloneAddOnSalesService } from "../../../src/internal/peek/standalone-addon-sales/standalone-addon-sales-service.js";
import { SOLD_ITEM_TYPES } from "../../../src/internal/peek/standalone-addon-sales/standalone-addon-sale-queries.js";
import { noopLogger } from "../../../src/logger.js";

interface RecordedCall {
  query: string;
  variables: Record<string, unknown>;
}

type Handler = (query: string, variables: Record<string, unknown>) => unknown;

function makeService(
  handler: Handler,
  fullCustomerAccess = false,
): { service: StandaloneAddOnSalesService; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    calls.push({ query: body.query as string, variables: body.variables });
    return {
      status: 200,
      ok: true,
      text: async () => JSON.stringify(handler(body.query as string, body.variables)),
    } as unknown as Response;
  }) as unknown as typeof fetch;

  const options: GraphQLClientOptions = {
    baseApiUrl: "https://gw.test/gql/app-1",
    endpoints: peekApiEndpoints(false),
    gatewayKey: "gw-key",
    getToken: () => "tok",
    retryDelaysMs: [],
    logger: noopLogger,
    fetchFn,
  };
  return {
    service: new StandaloneAddOnSalesService(new GraphQLClient(options), fullCustomerAccess),
    calls,
  };
}

function soldItemNode(displayId: string) {
  return {
    displayId,
    id: displayId.toLowerCase().replace("-", "_"),
    reservationStatus: "CONFIRMED",
    purchasedAt: "2026-01-02T10:00:00-08:00",
  };
}

function page(nodes: string[], endCursor: string | null, hasNextPage: boolean) {
  return {
    data: {
      sales: {
        pageInfo: { endCursor, hasNextPage },
        edges: nodes.map((d) => ({ node: soldItemNode(d) })),
      },
    },
  };
}

const RANGE = { start: "2026-01-01T00:00:00Z", end: "2026-01-29T00:00:00Z" };

describe("StandaloneAddOnSalesService.searchByTimeRange", () => {
  it("sends SOLD_ITEM_TYPES + purchasedAtRangeUtc and no bookingFilter/primaryGuestEmail", async () => {
    const { service, calls } = makeService(() => page(["SI-1"], null, false));

    const result = await service.searchByTimeRange(RANGE);

    expect(result.map((s) => s.displayId)).toEqual(["SI-1"]);
    const filter = calls[0]!.variables.filter as Record<string, unknown>;
    expect(filter.types).toEqual([...SOLD_ITEM_TYPES]);
    expect(filter.purchasedAtRangeUtc).toBe("[2026-01-01T00:00:00,2026-01-29T00:00:00]");
    expect(filter.bookingFilter).toBeUndefined();
    expect(filter.primaryGuestEmail).toBeUndefined();
    expect(calls[0]!.variables.first).toBe(50);
    expect(calls[0]!.variables.after).toBeNull();
  });

  it("does not select the SoldItem-invalid purchasedAtUtc field, but keeps purchasedAt", async () => {
    // Regression: SoldItem has no purchasedAtUtc field; selecting it made the
    // gateway reject the whole document, so every call failed.
    const { service, calls } = makeService(() => page([], null, false));
    await service.searchByTimeRange(RANGE);
    expect(calls[0]!.query).not.toContain("purchasedAtUtc");
    expect(calls[0]!.query).toContain("purchasedAt");
  });

  it("pages through all sales via pageInfo.endCursor until hasNextPage is false", async () => {
    const { service, calls } = makeService((_q, variables) => {
      const after = variables.after as string | null;
      if (after === null) return page(["SI-1", "SI-2"], "cursor-1", true);
      if (after === "cursor-1") return page(["SI-3"], "cursor-2", true);
      return page(["SI-4"], null, false);
    });

    const result = await service.searchByTimeRange(RANGE);

    expect(result.map((s) => s.displayId)).toEqual(["SI-1", "SI-2", "SI-3", "SI-4"]);
    expect(calls).toHaveLength(3);
    expect(calls.map((c) => c.variables.after)).toEqual([null, "cursor-1", "cursor-2"]);
  });

  it("omits the primaryGuest selection when fullCustomerAccess is false", async () => {
    const { service, calls } = makeService(() => page([], null, false), false);
    await service.searchByTimeRange(RANGE);
    expect(calls[0]!.query).not.toContain("primaryGuest");
  });

  it("requests the primaryGuest selection when fullCustomerAccess is true", async () => {
    const { service, calls } = makeService(() => page([], null, false), true);
    await service.searchByTimeRange(RANGE);
    expect(calls[0]!.query).toContain("primaryGuest { name email phone }");
  });

  it("returns an empty list when the range has no sales", async () => {
    const { service } = makeService(() => page([], null, false));
    expect(await service.searchByTimeRange(RANGE)).toEqual([]);
  });

  it("throws (before any request) when the range exceeds 28 days", async () => {
    const { service, calls } = makeService(() => page([], null, false));
    await expect(
      service.searchByTimeRange({ start: "2026-01-01T00:00:00Z", end: "2026-01-30T00:00:00Z" }),
    ).rejects.toThrow(/must not exceed 28 days/);
    expect(calls).toHaveLength(0);
  });

  it("allows a range of exactly 28 days", async () => {
    const { service, calls } = makeService(() => page([], null, false));
    await service.searchByTimeRange({
      start: "2026-01-01T00:00:00Z",
      end: "2026-01-29T00:00:00Z",
    });
    expect(calls).toHaveLength(1);
  });
});
