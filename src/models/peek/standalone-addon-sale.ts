/**
 * The clean data model for a Peek standalone retail/POS sale or booking add-on —
 * the `SoldItem` sale type (display id `SI-…`), as opposed to a `Booking`.
 *
 * It mirrors {@link Booking} where the concepts align — `activitySnapshot` →
 * `itemSnapshot`, `ticketQuantities` → `optionQuantities` — and adds
 * `forBookingId`, the one field with no booking analog: `null` for a standalone
 * retail/POS sale, set to the parent `B-…` when the item is an add-on on a
 * booking. Items are not schedulable, so the booking start/end/availability
 * fields are intentionally absent.
 */
import type { Money } from "./money.js";

/** The purchased item's product snapshot (mirrors `Booking.activitySnapshot`). */
export interface SoldItemSnapshot {
  /** Gateway UUID of the item product. */
  id: string;
  /** Alternative identifier for the item product, or null. */
  legacyId: string | null;
  /** Item product name. */
  name: string;
}

/** A single option and how many of it were sold (mirrors a `Booking.ticketQuantities` entry). */
export interface SoldItemOptionQuantity {
  /** How many of this option were sold. */
  quantity: number;
  /** The option's snapshot, or null. */
  itemOptionSnapshot: { id: string; name: string } | null;
}

/** The order wrapper carrying the channel/reseller snapshot (mirrors `Booking.order`). */
export interface SoldItemOrder {
  /** Human-facing order display id. */
  displayId: string;
  /** Order gateway UUID. */
  id: string;
  /** The reseller channel snapshot, or null for a direct sale. */
  channelSnapshot: {
    id: string;
    name: string;
    agent: { name: string } | null;
  } | null;
}

/**
 * A standalone retail/POS sale or a booking add-on (a Peek `SoldItem`, display
 * id `SI-…`). See the module doc for how it maps to {@link Booking}.
 */
export interface StandaloneAddOnSale {
  /** `SI-…` display id. */
  displayId: string;
  /** Gateway UUID. */
  id: string;
  /** Alternative identifier for the sale, or null. */
  legacyId: string | null;

  /** The purchased item (mirrors `Booking.activitySnapshot`). */
  itemSnapshot: SoldItemSnapshot | null;

  /** Per-option quantities (mirrors `Booking.ticketQuantities`). */
  optionQuantities: SoldItemOptionQuantity[];

  /**
   * Parent booking id (`B-…`) when this item is an add-on; `null` for a
   * standalone retail/POS sale. The only field with no booking analog.
   */
  forBookingId: string | null;

  /** Reservation lifecycle status. */
  reservationStatus: string;

  /**
   * Purchase time in the account's local zone (ISO datetime). A `SoldItem`
   * carries no separate UTC purchase time, so convert this client-side if you
   * need UTC.
   */
  purchasedAt: string;

  /** Total value — the reconciliation figure (mirrors `Booking.value.total`). */
  value: { total: Money } | null;
  /** Outstanding balance (mirrors `Booking.balance.total`). */
  balance: { total: Money } | null;

  /** Order wrapper, carrying the channel/reseller snapshot (mirrors `Booking.order`). */
  order: SoldItemOrder | null;

  /** Reseller id derived from `order.channelSnapshot.id` (mirrors `Booking.resellerId`). */
  resellerId: string | null;

  /** Primary guest name — PII; `""` unless `fullCustomerAccess` is set. */
  primaryGuestName: string;
  /** Primary guest email — PII; `null` unless `fullCustomerAccess` is set. */
  primaryGuestEmail: string | null;
  /** Primary guest phone — PII; `null` unless `fullCustomerAccess` is set. */
  primaryGuestPhone: string | null;
}
