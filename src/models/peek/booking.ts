/**
 * The clean, transport-agnostic data model for Peek Pro bookings.
 *
 * This is the shape consumers of the package work with. It is intentionally
 * decoupled from the underlying Peek GraphQL schema — the raw GraphQL types and
 * the conversion logic live inside the package and are never exposed here. A
 * booking is the central resource: it carries the customer, the activity and
 * slot, the ticket lines, lifecycle flags, money totals, and (optionally) the
 * guest list and full price breakdown.
 */
import type { BookingAddon } from "./booking-addon.js";

/** A ticket line within a booking (one resource option and its quantity). */
export interface Ticket {
  /** Ticket (resource option) name, e.g. `"Adult"`. Falls back to `"Unknown"`. */
  name: string;
  /** How many of this ticket are on the booking. */
  quantity: number;
  /** The resource option id backing this ticket. Falls back to `"unknown"`. */
  ticketId: string;
  /**
   * Per-unit list price of the ticket — only populated when
   * `includePriceBreakdown` is requested.
   */
  listPrice?: Price;
  /**
   * Total value for this ticket line — only populated when
   * `includePriceBreakdown` is requested.
   */
  totalValue?: Price;
}

/** A formatted monetary value: a human display string plus its raw amount. */
export interface Price {
  /** Human-formatted amount (e.g. `"$25.00"`). */
  display: string;
  /** Numeric amount as a string (e.g. `"25.00"`). */
  amount: string;
}

/**
 * A resource pool used by a booking (e.g. a kayak or guide pool), with the
 * quantity drawn from it.
 */
export interface Resource {
  /** How many units of the resource the booking uses. */
  quantity: number;
  /** Resource pool name. */
  name: string;
  /** Resource pool short name. */
  shortName: string;
}

/**
 * A concrete resource assigned to a booking (a specific resource within a
 * pool, as opposed to the pool-level {@link Resource} count).
 */
export interface ResourcePoolAssignment {
  /** Assigned resource id. */
  id: string;
  /** Assigned resource name. */
  name: string;
}

/**
 * A custom question/answer captured on a booking or a guest. Location questions
 * additionally carry a captured lat/long.
 */
export interface CustomQuestionAnswer {
  /** The question text as shown to the customer. */
  question: string;
  /** The customer's answer. */
  answer: string;
  /** Captured latitude, present only for location questions. */
  latitude?: string;
  /** Captured longitude, present only for location questions. */
  longitude?: string;
}

/** A custom field response captured against a {@link Guest}. */
export interface GuestMetadata {
  /** Field response id. */
  id: string;
  /** The field's name. */
  name: string;
  /** The captured value (empty string when none). */
  value: string;
}

/**
 * A guest on a booking. Populated only when guests are requested
 * (`includeGuests`); the primary guest is included and flagged via
 * {@link Guest.isPrimary}.
 */
export interface Guest {
  /** Unique guest id. */
  id: string;
  /** Guest name, or null. */
  name: string | null;
  /** Guest country, or null. */
  country: string | null;
  /** Date of birth, or null. */
  dateOfBirth: Date | null;
  /** Phone number, or null. */
  phone: string | null;
  /** Email address, or null. */
  email: string | null;
  /** Whether the guest is subject to GDPR handling. */
  isGdpr: boolean;
  /** Whether the guest is an actual participant (vs. a booker only). */
  isParticipant: boolean;
  /** Whether this is the booking's primary guest. */
  isPrimary: boolean;
  /** Whether the guest opted in to SMS. */
  optinSms: boolean;
  /** Whether the guest opted in to marketing. */
  optinMarketing: boolean;
  /** Postal code, or null. */
  postalCode: string | null;
  /** Custom field responses captured for this guest. */
  metadata: GuestMetadata[];
}

/** A booking in Peek Pro. */
export interface Booking {
  /** Stable unique booking id. */
  bookingId: string;
  /** Human-facing display id shown in the Peek UI (e.g. `"B-123456"`). */
  displayId: string;

  /**
   * Normalized booking source, e.g. `"website"`, `"app"`, `"expedia"`.
   * `"unknown"` when the origin can't be mapped.
   */
  source: string;
  /** Raw source app reported by Peek (e.g. `"WIDGET"`). `"unknown"` if absent. */
  sourceApp: string;
  /**
   * Human-readable source description (e.g. `"Website Booking Flow"`).
   * `"unknown"` when the origin can't be mapped.
   */
  sourceDescription: string;
  /**
   * Raw source actor name reported by Peek, when present. `null` when the
   * origin actor carries no name.
   */
  sourceDetails: string | null;

  /** Primary guest's name, or `""` when unknown. */
  customerName: string | null;
  /** Primary guest's email, or null. */
  customerEmail: string | null;
  /** Primary guest's phone, or null. */
  customerPhone: string | null;

  /** The activity (product) id this booking is for. `"unknown"` if absent. */
  productId: string;
  /** The activity (product) name. `"unknown"` if absent. */
  productName: string;
  /** Whether the booked product is a rental (vs. a standard activity). */
  isRentalProduct: boolean;

  /** The timeslot's legacy id, or null when the booking has no timeslot. */
  timeslotId: string | null;
  /** Total number of tickets across all ticket lines. */
  totalTickets: number;
  /** Human-readable ticket summary (e.g. `"2x Adult, 1x Child"`). */
  ticketDescription: string;
  /** The individual ticket lines on the booking. */
  tickets: Ticket[];

  /** Whether the booking has been canceled. */
  isCanceled: boolean;
  /** Whether the booking was marked a no-show. */
  isNoShow: boolean;
  /** Whether any guest on the booking has been checked in. */
  isCheckedIn: boolean;
  /** Whether the booking's rental has been returned. */
  isReturned: boolean;

  /** Purchase time in the account's local zone (ISO datetime), or null. */
  purchasedAt: string | null;
  /** Purchase time in UTC (ISO datetime), or null. */
  purchasedAtUtc: string | null;
  /** Activity start in the account's local zone (ISO datetime), or null. */
  startsAt: string | null;
  /** Activity start in UTC (ISO datetime), or null. */
  startsAtUtc: string | null;
  /** Activity end in the account's local zone (ISO datetime), or null. */
  endsAt: string | null;
  /** Activity end in UTC (ISO datetime), or null. */
  endsAtUtc: string | null;
  /** Activity duration in minutes (0 when start/end are unknown). */
  durationMin: number;
  /** The availability time id for the booked slot, or null. */
  availabilityTimeId: string | null;

  /** Customer booking-portal URL, or null. */
  portalUrl: string | null;
  /** Operator notes on the booking (`""` when none). */
  notes: string;
  /**
   * Operator-facing custom status set on the booking (via
   * {@link BookingService.updateCustomStatus}), or `null` when none is set.
   */
  customStatus: string | null;

  /** Total booking value, human-formatted (e.g. `"$75.00"`). `""` if absent. */
  valueDisplay: string;
  /** Total booking value as a numeric string. `""` if absent. */
  valueAmount: string;

  /** Outstanding balance as a numeric string. `""` if absent. */
  outstandingBalanceAmount: string;
  /** Outstanding balance, human-formatted. `""` if absent. */
  outstandingBalanceDisplay: string;

  /** Redemption codes of promo codes applied to the order. */
  promoCodes: string[];
  /** Tips left on the booking. */
  tips: Price[];

  /**
   * Convenience fee — only populated when `includePriceBreakdown` is requested.
   */
  convenienceFee?: Price;
  /** Deposit — only populated when `includePriceBreakdown` is requested. */
  deposit?: Price;
  /** Discount — only populated when `includePriceBreakdown` is requested. */
  discount?: Price;
  /**
   * Price after discount — only populated when `includePriceBreakdown` is
   * requested.
   */
  discountedPrice?: Price;
  /** Fees — only populated when `includePriceBreakdown` is requested. */
  fees?: Price;
  /**
   * Flat partner fee — only populated when `includePriceBreakdown` is requested.
   */
  flatPartnerFee?: Price;
  /** Base price — only populated when `includePriceBreakdown` is requested. */
  price?: Price;
  /** Retail price — only populated when `includePriceBreakdown` is requested. */
  retailPrice?: Price;
  /** Taxes — only populated when `includePriceBreakdown` is requested. */
  taxes?: Price;
  /**
   * Tips total in the breakdown — only populated when `includePriceBreakdown`
   * is requested.
   */
  tipsBreakdown?: Price;

  /** Pool-level resource usage (quantity per resource pool). */
  resources: Resource[];
  /** Concrete resources assigned to the booking. */
  resourcePoolAssignments: ResourcePoolAssignment[];

  /** Reseller channel id, or null for a direct booking. */
  resellerId: string | null;
  /**
   * Reseller display name (channel name, plus `" - <agent>"` when an agent is
   * set), or null for a direct booking.
   */
  resellerName: string | null;

  /** The order id this booking belongs to. `""` if absent. */
  orderId: string;

  /**
   * Deep link into the Peek Pro app for this booking, derived from the order id
   * and booking id. `""` when either id is absent.
   */
  peekProBookingDeepLink: string;

  /** Custom question answers captured at the booking level. */
  customQuestionAnswers: CustomQuestionAnswer[];
  /** Custom question answers captured per guest/ticket. */
  customGuestQuestionAnswers: CustomQuestionAnswer[];

  /** Guests — only populated when `includeGuests` is requested. */
  guests?: Guest[];

  /**
   * Purchased add-ons/additional charges on this booking. Populated only when
   * `includeAddons` is requested; otherwise omitted.
   *
   * NOTE: these amounts are **already included** in `valueAmount` /
   * `valueDisplay` (and `outstandingBalance*`) — add-ons are ledger children of
   * the booking, so their value is rolled into the booking total. They are a
   * breakdown for visibility, **not additive**: never sum them onto the booking
   * total when reconciling revenue.
   */
  addons?: BookingAddon[];
}

/** How to interpret the start/end range when searching bookings. */
export type BookingSearchBy = "purchaseDate" | "activityDate";

/** Options shared by booking reads. */
export interface BookingReadOptions {
  /** Include guests in the result. */
  includeGuests?: boolean;
  /** Include the price breakdown fields. */
  includePriceBreakdown?: boolean;
  /**
   * Embed the booking's purchased add-ons/additional charges in
   * {@link Booking.addons}. Default: false. When false/omitted, the add-ons
   * selection is not requested and the result is unchanged.
   */
  includeAddons?: boolean;
}

/** Parameters for searching bookings by a time range. */
export interface BookingTimeRangeSearch extends BookingReadOptions {
  /** Range start (ISO datetime). */
  start: string;
  /**
   * Range end (ISO datetime). The span from `start` to `end` must not exceed 28
   * days — a wider range throws before any request.
   */
  end: string;
  /** Whether the range matches purchase date or activity date. Default: purchaseDate. */
  searchBy?: BookingSearchBy;
  /** Restrict to a product/activity id. */
  productId?: string;
  /** Filter by primary guest email. */
  email?: string;
  /** Free-text search string. */
  searchString?: string;
}

/** How an appended note should be applied. */
export type NoteMode = "append" | "overwrite";

/** A requested ticket (resource option) and quantity for a new booking. */
export interface CreateBookingTicket {
  /**
   * The resource option to book — this is the {@link ProductTicket.id} from the
   * activity's `tickets` (also reported per slot by
   * {@link AvailabilityService.getAvailabilityTimes}).
   */
  resourceOptionId: string;
  quantity: number;
}

/** Guest details for a new booking. */
export interface CreateBookingGuest {
  name: string;
  email?: string;
  phone?: string;
  postalCode?: string;
  country?: string;
  optinMarketing?: boolean;
  optinSms?: boolean;
}

/**
 * An answer to one of an activity's custom questions, supplied when creating a
 * booking. The question is identified by id **or** text, and the value is
 * resolved against the question's type at create time (see
 * {@link CreateBookingInput.customQuestionAnswers}).
 */
export interface CustomQuestionAnswerInput {
  /**
   * The question to answer — either its id (`cq_…`) or its question text. Text
   * is matched leniently (lowercased, non-alphanumerics stripped); it must match
   * exactly one question or creation fails.
   */
  questionIdOrText: string;
  /**
   * The answer. How it is interpreted depends on the question's type:
   * - **checkbox** — `yes`/`no`/`true`/`false` (case-insensitive).
   * - **text** — used verbatim.
   * - **select-one / location** — an option id (`cqao_…`) or the option's label,
   *   matched leniently the same way as `questionIdOrText`.
   *
   * For **location** questions you only select the option — Peek holds each
   * option's configured lat/long and applies it, so no coordinates are (or can
   * be) supplied here.
   *
   * Per-guest questions are **not yet supported**: answering one fails creation.
   */
  value: string;
}

/**
 * Input for creating a booking. IDs must already be resolved — the package does
 * not do free-text product/ticket/time matching (that stays in the caller).
 */
export interface CreateBookingInput {
  /** Activity (product) id. */
  activityId: string;
  /** Availability time id for the slot. */
  availabilityTimeId: string;
  /** Tickets to book (each expanded to `quantity` seats). */
  tickets: CreateBookingTicket[];
  /** Primary guest. */
  guest: CreateBookingGuest;
  /** Operator notes to attach. */
  operatorNotes?: string;
  /**
   * Total list price for the booking, as a positive number string (commas
   * allowed — `"100"`, `"1,000"`, `"10.00"`). When set, it is split evenly
   * across the booking's tickets (each of the first n-1 tickets gets
   * `floor(total / n)`, the last ticket the remainder) and sent per ticket in
   * the activity's currency (falling back to `"USD"`). Omit to let Peek price
   * the tickets from the activity's configured pricing.
   */
  listPrice?: string;
  /**
   * Answers to the activity's custom questions. When non-empty, the activity's
   * custom questions are fetched and each answer is validated/resolved before
   * the booking is created — an unmatched question, ambiguous text/option, or
   * invalid checkbox value fails creation before any quote is made.
   */
  customQuestionAnswers?: CustomQuestionAnswerInput[];
  /**
   * When `true`, creation fails if any of the activity's required custom
   * questions (per-guest questions excluded) is left unanswered. Because this
   * enforces coverage against the activity's questions, it forces custom-question
   * validation to run even when `customQuestionAnswers` is empty or omitted.
   * Default: `false`.
   */
  requireRequiredQuestions?: boolean;
  /**
   * When `true`, a `customQuestionAnswers` entry whose `questionIdOrText` is a
   * `cq_…` id is accepted even if that id is **not** among the activity's custom
   * questions — the check that a question id must match the activity's list is
   * skipped, and the answer is sent as-is (as a text answer). Entries given by
   * question **name** are unaffected: they still must match a question, so the
   * activity's questions are fetched only when a by-name answer (or
   * `requireRequiredQuestions`) needs them. Default: `false`.
   */
  acceptAllCustomQuestionIds?: boolean;
  /** Suppress the customer confirmation email. Default: false. */
  skipCustomerEmail?: boolean;
  /**
   * Attach the new booking to an **existing** order instead of creating a new
   * one. When set (a valid order id, `o_…`/`O-…`), the booking is added to that
   * order via an amendment, and the returned {@link CreatedBooking} carries that
   * same `orderId`. Omit to create the booking in its own new order.
   */
  parentOrderId?: string | null;
  /**
   * Attach the booking to a reseller channel (or channel agent). Pass a channel
   * id (`chn_…`) or an agent id (`chnag_…`); resolve available ids via
   * `getResellerService().getAllChannels()`. Sent as `channelId` on the
   * `createQuoteV2` quote; the resulting order inherits the channel snapshot, so
   * the created booking reads back with a matching {@link Booking.resellerId}.
   *
   * Validated against `getAllChannels()` before the booking is created — an
   * unknown id throws. Cannot be combined with
   * {@link CreateBookingInput.parentOrderId}.
   *
   * Omit for a direct (non-reseller) booking.
   */
  resellerId?: string | null;
  /**
   * Promo code to apply to the booking's quote. When set to a non-empty string,
   * it is sent on the `createQuoteV2` quote as an enabled promo code (the gateway
   * validates and prices it). An empty/whitespace-only value or `null` is treated
   * as no promo code. Cannot be combined with {@link CreateBookingInput.parentOrderId}:
   * attaching to an existing order takes the amendment path, which does not create
   * a new quote, so a promo code there would be silently dropped — creation throws
   * instead.
   */
  promoCode?: string | null;
  /** Mark the booking paid after creation (requires `idempotencyKey`). */
  markAsPaid?: boolean;
  /** Partial payment amount when marking paid; defaults to the full balance. */
  markAsPaidAmount?: string;
  /** Idempotency key for the mark-paid charge. */
  idempotencyKey?: string;
}

/** The result of creating a booking. */
export interface CreatedBooking {
  /** The order id the new booking belongs to. */
  orderId: string;
  /** The new booking's id. */
  bookingId: string;
  /** The new booking's human-facing display id. */
  displayId: string;
  /** Remaining balance as a numeric string. */
  balanceAmount: string;
  /** 3-letter uppercase ISO currency code of the balance. */
  balanceCurrency: string;
  /** Balance, human-formatted (e.g. `"$75.00"`). */
  balanceFormatted: string;
  /** The charge transaction id — set only when the booking was marked paid. */
  transactionId?: string;
}
