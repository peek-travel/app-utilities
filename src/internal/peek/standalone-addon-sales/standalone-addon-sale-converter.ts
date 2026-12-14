/**
 * Pure functions mapping raw `SoldItem` sale nodes into the clean
 * {@link StandaloneAddOnSale} model. No I/O — unit-testable without a client.
 */
import type { StandaloneAddOnSale } from "../../../models/peek/standalone-addon-sale.js";
import type { SoldItemNode, StandaloneAddOnSalesResponse } from "./standalone-addon-sale-queries.js";

/** Converts a `SoldItem` sales response into {@link StandaloneAddOnSale}s. */
export function fromStandaloneAddOnSalesResponse(
  response: StandaloneAddOnSalesResponse | undefined,
): StandaloneAddOnSale[] {
  return (response?.sales?.edges ?? []).map((edge) => fromSoldItemNode(edge.node));
}

/** Maps one `SoldItem` node to a {@link StandaloneAddOnSale}. */
export function fromSoldItemNode(node: SoldItemNode): StandaloneAddOnSale {
  const channelSnapshot = node.order?.channelSnapshot;
  return {
    displayId: node.displayId,
    id: node.id,
    legacyId: node.legacyId ?? null,
    itemSnapshot: node.itemSnapshot ?? null,
    optionQuantities: (node.optionQuantities ?? []).map((oq) => ({
      quantity: oq.quantity,
      itemOptionSnapshot: oq.itemOptionSnapshot ?? null,
    })),
    forBookingId: node.forBookingId ?? null,
    reservationStatus: node.reservationStatus,
    purchasedAt: node.purchasedAt,
    purchasedAtUtc: node.purchasedAtUtc,
    value: node.value ?? null,
    balance: node.balance ?? null,
    order: node.order
      ? {
          displayId: node.order.displayId,
          id: node.order.id,
          channelSnapshot: channelSnapshot
            ? {
                id: channelSnapshot.id,
                name: channelSnapshot.name,
                agent: channelSnapshot.agent ?? null,
              }
            : null,
        }
      : null,
    // Mirrors the booking converter: the reseller id is the channel snapshot id.
    resellerId: channelSnapshot?.id ?? null,
    // PII — absent (→ ""/null) unless the query ran under fullCustomerAccess.
    primaryGuestName: node.primaryGuest?.name ?? "",
    primaryGuestEmail: node.primaryGuest?.email ?? null,
    primaryGuestPhone: node.primaryGuest?.phone ?? null,
  };
}
