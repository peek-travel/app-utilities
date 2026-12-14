/**
 * Raw Peek GraphQL query, variables, and response shape for `SoldItem` sales
 * (standalone retail/POS items, booking add-ons, and charges — display id
 * `SI-…`). Internal.
 *
 * Reuses the shared `sales(...)` envelope from the bookings module; only the
 * node body (the `... on SoldItem` selection) differs.
 */
import { buildSalesQuery } from "../bookings/booking-queries.js";

/**
 * The `SoldItem` sale types, mapped to the ES `sale_type` term:
 * - `TOP_LEVEL_ITEM` — a standalone retail/POS sale with its own order,
 * - `ITEM` — an add-on item on a booking,
 * - `CHARGE` — an additional/damage/fuel charge.
 *
 * Memberships (`M-`) and gift cards (`GC-`) are different sale types and are out
 * of scope here. Trim or extend this list to match the revenue being reconciled.
 */
export const SOLD_ITEM_TYPES = ["TOP_LEVEL_ITEM", "ITEM", "CHARGE"] as const;

/**
 * Builds the `SoldItem` node selection. The primary-guest block is PII and is
 * requested only under `fullCustomerAccess`; without it those fields come back
 * absent (→ `""`/`null` in the converter).
 */
function buildSoldItemFields(fullCustomerAccess: boolean): string {
  return `
    ... on SoldItem {
      displayId
      id
      legacyId
      forBookingId
      reservationStatus
      purchasedAt
      purchasedAtUtc
      itemSnapshot { id legacyId name }
      optionQuantities {
        quantity
        itemOptionSnapshot { id name }
      }
      value { total { amount currency formatted } }
      balance { total { amount currency formatted } }
      order {
        displayId
        id
        channelSnapshot { id name agent { name } }
      }
      ${fullCustomerAccess ? "primaryGuest { name email phone }" : ""}
    }
  `;
}

/** Builds the paginated `SoldItem` sales query (PII gated by `fullCustomerAccess`). */
export function buildStandaloneAddOnSalesQuery(fullCustomerAccess: boolean): string {
  return buildSalesQuery(buildSoldItemFields(fullCustomerAccess));
}

/**
 * Builds the sales variables for a `SoldItem` time-range read.
 *
 * The filter is a **top-level** `SalesFilter` carrying `types` +
 * `purchasedAtRangeUtc`. Two traps make this deliberately spare:
 * - **Never set `bookingFilter`** (e.g. `activityIds`, `timeslotRefid`,
 *   `overlapsRange`): its fields become global `must` terms on booking-only ES
 *   fields that `SoldItem` docs do not index, silently dropping every item.
 * - **Never set `primaryGuestEmail`**: the resolver force-restricts those
 *   results to booking/top-level-item types, dropping other item/charge types.
 */
export function buildStandaloneAddOnSalesVariables(params: {
  startDateTime: string;
  endDateTime: string;
  after: string | null;
  pageSize: number;
}): Record<string, unknown> {
  return {
    first: params.pageSize,
    after: params.after,
    filter: {
      types: SOLD_ITEM_TYPES,
      purchasedAtRangeUtc: `[${params.startDateTime},${params.endDateTime}]`,
    },
  };
}

// ---- Raw response shapes -------------------------------------------------

/** A single `SoldItem` sale node. */
export interface SoldItemNode {
  displayId: string;
  id: string;
  legacyId?: string | null;
  forBookingId?: string | null;
  reservationStatus: string;
  purchasedAt: string;
  purchasedAtUtc: string;
  itemSnapshot?: { id: string; legacyId: string | null; name: string } | null;
  optionQuantities?: Array<{
    quantity: number;
    itemOptionSnapshot?: { id: string; name: string } | null;
  }>;
  value?: { total: { amount: string; currency: string; formatted: string } } | null;
  balance?: { total: { amount: string; currency: string; formatted: string } } | null;
  order?: {
    displayId: string;
    id: string;
    channelSnapshot?: { id: string; name: string; agent?: { name: string } | null } | null;
  } | null;
  primaryGuest?: { name?: string | null; email?: string | null; phone?: string | null } | null;
}

/** The `data` payload of the `SoldItem` sales query. */
export interface StandaloneAddOnSalesResponse {
  sales: {
    pageInfo: { endCursor: string | null; hasNextPage: boolean };
    edges: Array<{ node: SoldItemNode }>;
  };
}
