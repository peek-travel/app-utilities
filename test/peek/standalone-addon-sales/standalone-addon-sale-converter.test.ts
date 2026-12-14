import { describe, expect, it } from "vitest";

import {
  fromSoldItemNode,
  fromStandaloneAddOnSalesResponse,
} from "../../../src/internal/peek/standalone-addon-sales/standalone-addon-sale-converter.js";
import type { SoldItemNode } from "../../../src/internal/peek/standalone-addon-sales/standalone-addon-sale-queries.js";

function node(overrides: Partial<SoldItemNode> = {}): SoldItemNode {
  return {
    displayId: "SI-1",
    id: "si_1",
    legacyId: "leg_1",
    forBookingId: null,
    reservationStatus: "CONFIRMED",
    purchasedAt: "2026-01-02T10:00:00-08:00",
    purchasedAtUtc: "2026-01-02T18:00:00Z",
    itemSnapshot: { id: "it_1", legacyId: "itleg_1", name: "Souvenir Mug" },
    optionQuantities: [{ quantity: 2, itemOptionSnapshot: { id: "io_1", name: "Large" } }],
    value: { total: { amount: "40.00", currency: "USD", formatted: "$40.00" } },
    balance: { total: { amount: "0.00", currency: "USD", formatted: "$0.00" } },
    order: {
      displayId: "O-1",
      id: "o_1",
      channelSnapshot: { id: "chn_1", name: "Acme", agent: { name: "Agent A" } },
    },
    ...overrides,
  };
}

describe("fromSoldItemNode", () => {
  it("maps a standalone retail sale (forBookingId null)", () => {
    expect(fromSoldItemNode(node())).toEqual({
      displayId: "SI-1",
      id: "si_1",
      legacyId: "leg_1",
      itemSnapshot: { id: "it_1", legacyId: "itleg_1", name: "Souvenir Mug" },
      optionQuantities: [{ quantity: 2, itemOptionSnapshot: { id: "io_1", name: "Large" } }],
      forBookingId: null,
      reservationStatus: "CONFIRMED",
      purchasedAt: "2026-01-02T10:00:00-08:00",
      purchasedAtUtc: "2026-01-02T18:00:00Z",
      value: { total: { amount: "40.00", currency: "USD", formatted: "$40.00" } },
      balance: { total: { amount: "0.00", currency: "USD", formatted: "$0.00" } },
      order: {
        displayId: "O-1",
        id: "o_1",
        channelSnapshot: { id: "chn_1", name: "Acme", agent: { name: "Agent A" } },
      },
      resellerId: "chn_1",
      primaryGuestName: "",
      primaryGuestEmail: null,
      primaryGuestPhone: null,
    });
  });

  it("maps an add-on sale (forBookingId set to the parent B-…)", () => {
    const result = fromSoldItemNode(node({ forBookingId: "B-123" }));
    expect(result.forBookingId).toBe("B-123");
  });

  it("derives resellerId from order.channelSnapshot.id", () => {
    expect(fromSoldItemNode(node()).resellerId).toBe("chn_1");
  });

  it("resellerId is null when there is no channel snapshot", () => {
    const result = fromSoldItemNode(
      node({ order: { displayId: "O-2", id: "o_2", channelSnapshot: null } }),
    );
    expect(result.resellerId).toBeNull();
    expect(result.order?.channelSnapshot).toBeNull();
  });

  it("maps PII when the primary-guest block is present", () => {
    const result = fromSoldItemNode(
      node({ primaryGuest: { name: "Sam Rivera", email: "sam@example.com", phone: "+1" } }),
    );
    expect(result.primaryGuestName).toBe("Sam Rivera");
    expect(result.primaryGuestEmail).toBe("sam@example.com");
    expect(result.primaryGuestPhone).toBe("+1");
  });

  it("defaults PII and nullable fields when absent", () => {
    const result = fromSoldItemNode({
      displayId: "SI-9",
      id: "si_9",
      reservationStatus: "CONFIRMED",
      purchasedAt: "2026-01-02T10:00:00-08:00",
      purchasedAtUtc: "2026-01-02T18:00:00Z",
    });
    expect(result).toMatchObject({
      legacyId: null,
      itemSnapshot: null,
      optionQuantities: [],
      forBookingId: null,
      value: null,
      balance: null,
      order: null,
      resellerId: null,
      primaryGuestName: "",
      primaryGuestEmail: null,
      primaryGuestPhone: null,
    });
  });

  it("maps a channel snapshot with no agent", () => {
    const result = fromSoldItemNode(
      node({ order: { displayId: "O-3", id: "o_3", channelSnapshot: { id: "chn_3", name: "Direct" } } }),
    );
    expect(result.order?.channelSnapshot).toEqual({ id: "chn_3", name: "Direct", agent: null });
  });
});

describe("fromStandaloneAddOnSalesResponse", () => {
  it("maps every edge node", () => {
    const sales = fromStandaloneAddOnSalesResponse({
      sales: {
        pageInfo: { endCursor: null, hasNextPage: false },
        edges: [{ node: node() }, { node: node({ displayId: "SI-2", id: "si_2" }) }],
      },
    });
    expect(sales.map((s) => s.displayId)).toEqual(["SI-1", "SI-2"]);
  });

  it("returns an empty list for undefined data", () => {
    expect(fromStandaloneAddOnSalesResponse(undefined)).toEqual([]);
  });
});
