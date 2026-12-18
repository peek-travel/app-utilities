/**
 * Clean, public data models for a booking's add-ons.
 *
 * These are the only add-on shapes a consumer sees. The detailed per-option
 * model used to build add/cancel mutations (refids, reservation statuses) is
 * an internal implementation detail and is intentionally not exported.
 */
import type { Money } from "./money.js";

/**
 * Money amount for an add-on line, as returned by the gateway.
 *
 * @deprecated Use the shared {@link Money} model instead. Retained as an alias
 * for backwards compatibility.
 */
export type BookingAddonMoney = Money;

/**
 * One add-on option on a booking, with the refids and reservation statuses
 * needed to identify and mutate it.
 *
 * This is the detailed, pre-grouping view returned by
 * {@link BookingService.getAddonItems}. {@link BookingAddonOption} is the clean,
 * grouped view returned by {@link BookingService.listAddons}.
 */
export interface AddonItemOption {
  /** The add-on item id (`itemSnapshot.id`). */
  itemId: string;
  /** The add-on item option id (`itemOptionSnapshot.id`). */
  optionId: string;
  /** The add-on item name (`itemSnapshot.name`). */
  itemName: string;
  /** The add-on item option name (`itemOptionSnapshot.name`). */
  optionName: string;
  /** The item option refid, used to build add/cancel mutations. */
  optionRefid: string;
  /** The item option reservation status (e.g. `"CONFIRMED"`, `"CANCELED"`). */
  optionReservationStatus: string;
  /** The parent item reservation status (e.g. `"CONFIRMED"`, `"CANCELED"`). */
  itemReservationStatus: string;
  /** The parent item refid, used to build add/cancel mutations. */
  itemRefid: string;
}

/**
 * One add-on item on a booking, with per-item and per-option refids and
 * reservation statuses.
 *
 * This is the detailed, pre-grouping view returned by
 * {@link BookingService.getAddonItems}. It keeps every option (including
 * canceled ones) and does not combine options by option id. For the clean,
 * grouped view, use {@link BookingAddon} ({@link BookingService.listAddons}).
 */
export interface AddonItem {
  /** The booking id this item belongs to. */
  bookingId: string;
  /** The booking's human-facing display id. */
  displayId: string;
  /** The order id the item lives on. */
  orderId: string;
  /** The booking line-item total for this add-on item, when present. */
  total: Money | null;
  /** The booking quote refid, used to build add/cancel mutations. */
  bookingQuoteRefid: string;
  /** The booking quote reservation status (e.g. `"CONFIRMED"`, `"CANCELED"`). */
  bookingQuoteReservationStatus: string;
  /** The options on this add-on item, one entry per unit (never grouped). */
  addonItemOptions: AddonItemOption[];
}

/** A single add-on option with the quantity attached to the booking. */
export interface BookingAddonOption {
  /** The item option id (`itemOptionSnapshot.id`). */
  addonOptionId: string;
  /** The item option name (`itemOptionSnapshot.name`). */
  addonOptionName: string;
  /** How many live (non-canceled) units of this option are on the booking. */
  quantity: number;
}

/** An add-on attached to a booking, grouped by add-on item. */
export interface BookingAddon {
  /** The add-on item id (`itemSnapshot.id`). */
  addonId: string;
  /** The add-on item name (`itemSnapshot.name`). */
  addonName: string;
  /** The booking line-item total for this add-on, when present. */
  total: Money | null;
  /** Live options on this add-on, combined by option id with a count. */
  addonOptions: BookingAddonOption[];
}

/** A booking's add-ons. */
export interface BookingAddons {
  /** The booking id these add-ons belong to. */
  bookingId: string;
  /** The booking's human-facing display id. */
  displayId: string;
  /** The order id the add-ons live on. */
  orderId: string;
  /** Add-ons with at least one live option; fully-canceled add-ons are omitted. */
  addons: BookingAddon[];
}

/**
 * Result of an add-on mutation (add or remove). Both operations finish by
 * re-listing the booking's add-ons and returning the post-change state rather
 * than echoing quote details.
 */
export interface BookingAddonsMutationResult {
  updatedBookingAddons: BookingAddons;
}
