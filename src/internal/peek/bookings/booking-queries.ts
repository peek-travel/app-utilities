/**
 * Raw Peek GraphQL fields, queries, mutations, variables, and response shapes
 * for bookings. Internal.
 */
import type { BookingSearchBy } from "../../../models/peek/booking.js";
import { ADDON_ITEMS_FIELDS, type SalesAddonItemNode } from "./addon-queries.js";

export const SEARCH_BY_PURCHASE_DATE: BookingSearchBy = "purchaseDate";
export const SEARCH_BY_ACTIVITY_DATE: BookingSearchBy = "activityDate";

/** Normalizes a booking id to the gateway's expected form. */
export function normalizeBookingId(bookingId: string): string {
  return bookingId.toLowerCase().replace(/-/g, "_");
}

/**
 * Wraps a `sales` edge-node selection in the shared paginated `sales(...)` query
 * envelope (the `query Sales(...)`/`pageInfo`/`edges { node { … } }` boilerplate
 * every booking read uses). `nodeBody` is the raw selection placed inside
 * `node { … }` (e.g. `... on Booking { … }`, optionally preceded by
 * `Sale`-level fields like `order { … }`). All readers share it so the envelope
 * lives in one place.
 */
export function buildSalesQuery(nodeBody: string): string {
  return `
    query Sales($after: String, $first: Int, $filter: SalesFilter!, $orderBy: SalesOrdering) {
      sales(after: $after, first: $first, filter: $filter, orderBy: $orderBy) {
        pageInfo { endCursor hasNextPage }
        edges {
          node {
            __typename
            ${nodeBody}
          }
        }
      }
    }
  `;
}

/**
 * The customer-identity guest fields (name, contact, DOB, postal code, and the
 * free-text custom field responses). These are PII and are only selected when
 * `fullCustomerAccess` is set; the trailing group sits after the non-PII flags to keep
 * the maximal selection order stable for the webhook drift-guard.
 */
const GUEST_IDENTITY_PII_FIELDS = "name country dateOfBirth email isGdpr";
const GUEST_CONTACT_PII_FIELDS = `phone
  postalCode
  fieldResponses {
    id
    text
    fieldLocation {
      field {
        name
      }
    }
  }`;

/**
 * Builds the guest selection. Without `fullCustomerAccess`, only the structural id and
 * the participation/opt-in flags are requested — the identity fields come back
 * absent (→ `null` in the converter).
 */
export function buildGuestFields(fullCustomerAccess: boolean): string {
  return `
  id
  ${fullCustomerAccess ? GUEST_IDENTITY_PII_FIELDS : ""}
  isParticipant
  optinSms
  optinMarketing
  ${fullCustomerAccess ? GUEST_CONTACT_PII_FIELDS : ""}
`;
}

/** Builds the `bookingGuests` + `primaryGuest` guest sections. */
export function buildBookingGuestsFields(fullCustomerAccess: boolean): string {
  const guestFields = buildGuestFields(fullCustomerAccess);
  return `
  bookingGuests {
    ${guestFields}
  }
  primaryGuest {
    ${guestFields}
  }
`;
}

/** The maximal (PII-included) guest sections — used by the webhook selection. */
export const bookingGuestsFields = buildBookingGuestsFields(true);

/**
 * The primary-guest PII block on a booking — drives `customerName`/`email`/
 * `phone`. Selected only when `fullCustomerAccess` is set.
 */
const BOOKING_PRIMARY_GUEST_PII_FIELDS = `primaryGuest {
    name
    email
    phone
    optinMarketing
    optinSms
    isGdpr
    postalCode
  }`;

/**
 * Custom question answers captured on the booking and per guest/ticket. These
 * routinely carry PII (address, DOB, captured location), so they are selected
 * only when `fullCustomerAccess` is set.
 */
const BOOKING_QUESTION_ANSWERS_PII_FIELDS = `questionAnswers {
    answer
    questionText
    questionLocationSnapshot {
      latitude
      longitude
    }
  }
  tickets {
    questionAnswers {
      answer
      questionText
    }
  }`;

/**
 * Builds the booking selection. Without `fullCustomerAccess` the primary-guest block,
 * the customer booking-portal URL, and the custom question answers are omitted
 * entirely (they come back absent → `null`/empty in the converter). The
 * operator-facing deep link, notes, money, and structural fields always stay.
 */
export function buildBookingQueryFields(
  fullCustomerAccess: boolean,
  includeAddons = false,
): string {
  return `
  displayId
  id
  ${fullCustomerAccess ? BOOKING_PRIMARY_GUEST_PII_FIELDS : ""}
  activitySnapshot {
    type
    name
    id
  }
  ticketQuantities {
    quantity
    resourceOptionSnapshot {
      name
      id
    }
  }
  reservationStatus
  checkinStatus
  returnStatus
  fulfillmentStatusOverride {
    status
  }
  timeSnapshot {
    id
    legacyId
  }
  purchasedAt
  purchasedAtUtc
  startsAt
  startsAtUtc
  endsAt
  endsAtUtc
  availabilityTimeId
  ${fullCustomerAccess ? "bookingPortalUrl" : ""}
  operatorNotes
  operatorStatus
  value {
    total {
      formatted
      amount
    }
  }
  balance {
    total {
      amount
      formatted
    }
  }
  tips {
    price {
      amount
      formatted
    }
  }
  order {
    displayId
    id
    promoCodes {
      code
    }
    channelSnapshot {
      id
      name
      agent {
        name
      }
    }
    initialQuote {
      source {
        actor {
          app
          name
        }
      }
    }
  }
  ${fullCustomerAccess ? BOOKING_QUESTION_ANSWERS_PII_FIELDS : ""}
  resourcePoolAssignments {
    quantity
    resourcePool {
      name
      shortName
      resources {
        name
      }
    }
    resourceAssignments {
      resource {
        id
        name
      }
    }
  }
  ${includeAddons ? ADDON_ITEMS_FIELDS : ""}
`;
}

/** The maximal (PII-included) booking selection — used by the webhook selection. */
export const bookingQueryFields = buildBookingQueryFields(true);

export const PRICE_BREAKDOWN_FIELDS = `
  convenienceFee { amount formatted }
  deposit { amount formatted }
  discount { amount formatted }
  discountedPrice { amount formatted }
  fees { amount formatted }
  flatPartnerFee { amount formatted }
  price { amount formatted }
  retailPrice { amount formatted }
  taxes { amount formatted }
  tips { amount formatted }
`;

/**
 * Per-ticket price selection (list price + line total) injected into
 * `ticketQuantities` when the price breakdown is requested.
 */
export const TICKET_VALUE_FIELDS = `
  value {
    price { amount formatted }
    total { amount formatted }
  }
`;

/**
 * Builds the bookings listing query, optionally including guests and price
 * breakdown. When `fullCustomerAccess` is false (default `true` for the raw builder;
 * the service passes the resolved access option), customer PII fields are not
 * requested at all — see {@link buildBookingQueryFields}.
 */
export function buildBookingsListingQuery(
  includeGuests: boolean,
  includePriceBreakdown: boolean,
  fullCustomerAccess = true,
  includeAddons = false,
): string {
  const guestsSection = includeGuests ? buildBookingGuestsFields(fullCustomerAccess) : "";
  // Inject the booking-level breakdown first: it anchors on the first `value {`,
  // which is the booking node's. The ticket-level `value` (added by the second
  // replace) must go in afterwards, or it would capture that anchor instead.
  const baseFields = buildBookingQueryFields(fullCustomerAccess, includeAddons);
  const fields = includePriceBreakdown
    ? baseFields
        .replace("value {", `value { ${PRICE_BREAKDOWN_FIELDS}`)
        .replace("ticketQuantities {", `ticketQuantities { ${TICKET_VALUE_FIELDS}`)
    : baseFields;

  return buildSalesQuery(`
    ... on Booking {
      ${fields}
      ${guestsSection}
    }
  `);
}

/**
 * Builds the query fetching the guests for a booking. Without `fullCustomerAccess` the
 * guest identity fields are omitted (only ids + participation/opt-in flags).
 */
export function buildBookingGuestsQuery(fullCustomerAccess: boolean): string {
  return buildSalesQuery(`
    ... on Booking {
      displayId
      id
      ${buildBookingGuestsFields(fullCustomerAccess)}
    }
  `);
}

/** Query fetching a booking's order payments + payment sources. */
export const BOOKING_PAYMENTS_ON_FILE_QUERY = buildSalesQuery(`
  order {
    payments {
      id
      paymentSource { id }
      appliedAt
      currentAmount { amount currency }
      refundableAmount { amount currency }
    }
    id
    displayId
    paymentSources { description type id }
  }
  ... on Booking {
    displayId
    id
  }
`);

export const UPDATE_OPERATOR_NOTES_MUTATION = `
  mutation Account($input: UpdateOperatorNotesForBookingInput!) {
    updateOperatorNotesForBooking(input: $input) {
      booking { operatorNotes }
    }
  }
`;

export const UPDATE_OPERATOR_STATUS_MUTATION = `
  mutation Account($input: UpdateOperatorStatusForBookingInput!) {
    updateOperatorStatusForBooking(input: $input) {
      booking { operatorStatus }
    }
  }
`;

export interface UpdateOperatorStatusResponse {
  updateOperatorStatusForBooking?: {
    booking?: { operatorStatus?: string | null } | null;
  } | null;
}

export const UPDATE_BOOKING_CHECKIN_MUTATION = `
  mutation Account($input: UpdateBookingCheckInInput!) {
    updateBookingCheckIn(input: $input) {
      booking { checkinStatus }
    }
  }
`;

export const CANCEL_BOOKING_MUTATION = `
  mutation Account($input: CancelBookingInput!) {
    cancelBooking(input: $input) {
      booking { id displayId reservationStatus }
    }
  }
`;

export const APPLY_PAYMENT_TO_ORDER_MUTATION = `
  mutation ApplyPaymentToOrder($input: ApplyPaymentToOrderInput!) {
    applyPaymentToOrder(input: $input) {
      transactionId
      errors { code detail value }
    }
  }
`;

export const APPLY_REFUND_TO_ORDER_MUTATION = `
  mutation ApplyRefundToOrder($input: ApplyRefundToOrderInput!) {
    applyRefundToOrder(input: $input) {
      transactionId
      errors { code detail value }
    }
  }
`;

export const CREATE_INVOICE_LINK_MUTATION = `
  mutation CreateInvoiceLink($input: CreateInvoiceLinkInput!) {
    createInvoiceLink(input: $input) {
      invoiceLink { status url }
      errors { code detail value __typename }
    }
  }
`;

/** A payment/refund/invoice error entry. */
export interface PaymentMutationError {
  code: string;
  detail: string;
  value: string | null;
}

export interface ApplyPaymentToOrderResponse {
  applyPaymentToOrder: { transactionId: string | null; errors: PaymentMutationError[] | null };
}

export interface ApplyRefundToOrderResponse {
  applyRefundToOrder: { transactionId: string | null; errors: PaymentMutationError[] | null };
}

export interface CreateInvoiceLinkResponse {
  createInvoiceLink: {
    invoiceLink: { status: string; url: string } | null;
    errors: PaymentMutationError[] | null;
  };
}

export const CREATE_QUOTE_FROM_ORDER_MUTATION = `
  mutation CreateQuoteFromOrder($input: CreateQuoteFromOrderInput!) {
    createQuoteFromOrder(input: $input) {
      errors { detail value code }
      quote {
        id
        saleQuotes { refid reservationStatus }
      }
    }
  }
`;

export const UPDATE_QUOTE_V2_MUTATION = `
  mutation UpdateQuoteV2($input: UpdateQuoteV2Input!) {
    updateQuoteV2(input: $input) {
      errors { detail value code }
      quote { id }
    }
  }
`;

export const AMEND_ORDER_MUTATION = `
  mutation AmendOrder($input: AmendOrderInput!) {
    amendOrder(input: $input) {
      errors { code detail value }
      order {
        id
        sales {
          __typename
          ... on Booking {
            id
            displayId
            refid
            balance { total { amount currency formatted } }
          }
        }
      }
    }
  }
`;

export interface CreateQuoteFromOrderResponse {
  createQuoteFromOrder: {
    errors: PaymentMutationError[] | null;
    quote: { id: string; saleQuotes: Array<{ refid: string; reservationStatus: string }> } | null;
  };
}

export interface UpdateQuoteV2Response {
  updateQuoteV2: { errors: PaymentMutationError[] | null; quote: { id: string } | null };
}

/** A sale node on an amended order; only `Booking` members carry the fields. */
export interface AmendOrderSaleNode {
  __typename: string;
  id?: string;
  displayId?: string;
  refid?: string;
  balance?: { total: { amount: string; currency: string; formatted: string } | null } | null;
}

export interface AmendOrderResponse {
  amendOrder: {
    errors: PaymentMutationError[] | null;
    order: { id: string; sales: AmendOrderSaleNode[] } | null;
  };
}

export const CREATE_QUOTE_V2_MUTATION = `
  mutation CreateQuoteV2($input: CreateQuoteV2Input!) {
    createQuoteV2(input: $input) {
      errors { detail value code }
      quote { id }
    }
  }
`;

export const CREATE_ORDER_FROM_QUOTE_MUTATION = `
  mutation CreateOrderFromQuote($input: CreateOrderFromQuoteInput!) {
    createOrderFromQuote(input: $input) {
      errors { code detail value }
      order {
        id
        sales {
          id
          displayId
          ... on Booking {
            balance { total { amount currency formatted } }
          }
        }
      }
    }
  }
`;

export interface CreateQuoteV2Response {
  createQuoteV2: { errors: PaymentMutationError[] | null; quote: { id: string } | null };
}

export interface CreateOrderFromQuoteResponse {
  createOrderFromQuote: {
    errors: PaymentMutationError[] | null;
    order: {
      id: string;
      sales: Array<{
        id: string;
        displayId: string;
        balance?: { total: { amount: string; currency: string; formatted: string } } | null;
      }>;
    } | null;
  };
}

/** Builds the variables for the bookings/guests/payments sales queries. */
export function buildBookingsVariables(params: {
  pageSize: number;
  after: string | null;
  startDateTime?: string;
  endDateTime?: string;
  timeslotId?: string;
  searchBy?: BookingSearchBy;
  productId?: string;
  bookingId?: string;
  email?: string;
  searchString?: string;
}): object {
  const filter: Record<string, unknown> = {};
  const bookingFilter: Record<string, unknown> = {};

  if (params.bookingId) {
    bookingFilter.ids = [normalizeBookingId(params.bookingId)];
  } else if (params.timeslotId) {
    bookingFilter.timeslotRefid = params.timeslotId;
  } else {
    if (params.searchBy === SEARCH_BY_ACTIVITY_DATE) {
      bookingFilter.overlapsRange = `[${params.startDateTime},${params.endDateTime}]`;
    } else if (params.searchBy === SEARCH_BY_PURCHASE_DATE) {
      filter.purchasedAtRangeUtc = `[${params.startDateTime},${params.endDateTime}]`;
    }
    if (params.productId) {
      bookingFilter.activityIds = [params.productId];
    }
  }

  if (params.email) {
    filter.primaryGuestEmail = params.email;
  }
  if (params.searchString && params.searchString.length > 0) {
    filter.searchString = params.searchString;
  }
  if (Object.keys(bookingFilter).length > 0) {
    filter.bookingFilter = bookingFilter;
  }

  return {
    first: params.pageSize,
    after: params.after,
    orderBy: { direction: "ASC", field: "STARTS_AT" },
    filter,
  };
}

// ---- Raw response shapes -------------------------------------------------

export interface BookingNode {
  /** The sale node's GraphQL type; `"Booking"` for a real booking. */
  __typename?: string;
  displayId?: string;
  id?: string;
  // Base bookings query selects name/email/phone; when guests are requested the
  // full guest fields (id, fieldResponses, …) are merged in as well.
  primaryGuest?: BookingGuestNode | null;
  activitySnapshot?: { type?: string; name?: string; id?: string } | null;
  ticketQuantities?: Array<{
    quantity?: number;
    resourceOptionSnapshot?: { name?: string; id?: string } | null;
    // Present only when the price breakdown is requested (see TICKET_VALUE_FIELDS).
    value?: {
      price?: { amount?: string; formatted?: string };
      total?: { amount?: string; formatted?: string };
    };
  }>;
  reservationStatus?: string;
  checkinStatus?: string;
  returnStatus?: string;
  fulfillmentStatusOverride?: { status?: string } | null;
  timeSnapshot?: { id?: string; legacyId?: string | null } | null;
  purchasedAt?: string;
  purchasedAtUtc?: string;
  startsAt?: string;
  startsAtUtc?: string;
  endsAt?: string;
  endsAtUtc?: string;
  availabilityTimeId?: string;
  bookingPortalUrl?: string;
  operatorNotes?: string | null;
  operatorStatus?: string | null;
  value?: Record<string, { amount?: string; formatted?: string } | undefined> & {
    total?: { amount?: string; formatted?: string };
  };
  balance?: { total?: { amount?: string; formatted?: string } } | null;
  tips?: Array<{ price?: { amount?: string; formatted?: string } }>;
  order?: {
    id?: string;
    promoCodes?: Array<{ code: string }>;
    channelSnapshot?: { id?: string; name?: string; agent?: { name?: string } | null } | null;
    initialQuote?: {
      source?: { actor?: { app?: string; name?: string } | null } | null;
    } | null;
  } | null;
  questionAnswers?: Array<{
    answer: string;
    questionText: string;
    questionLocationSnapshot?: { latitude?: string; longitude?: string } | null;
  }>;
  tickets?: Array<{
    questionAnswers?: Array<{ answer: string; questionText: string }> | null;
  }> | null;
  resourcePoolAssignments?: Array<{
    quantity?: number;
    resourcePool?: { name?: string; shortName?: string } | null;
    resourceAssignments?: Array<{ resource?: { id?: string; name?: string } | null }>;
  }>;
  // Present when guests are requested.
  bookingGuests?: BookingGuestNode[];
  // Present when add-ons are requested (includeAddons) — the same `items`
  // selection the listAddons path uses.
  items?: SalesAddonItemNode[] | null;
}

export interface BookingsResponse {
  sales: {
    pageInfo: { endCursor: string | null; hasNextPage: boolean };
    edges: Array<{ node: BookingNode }>;
  };
}

export interface BookingGuestFieldResponse {
  id: string;
  text: string | null;
  fieldLocation?: { field?: { name?: string } | null } | null;
}

export interface BookingGuestNode {
  id: string;
  name?: string | null;
  country?: string | null;
  dateOfBirth?: string | null;
  phone?: string | null;
  email?: string | null;
  isGdpr?: boolean;
  isParticipant?: boolean;
  optinSms?: boolean;
  optinMarketing?: boolean;
  postalCode?: string | null;
  fieldResponses?: BookingGuestFieldResponse[];
}

export interface BookingGuestsResponse {
  sales: {
    edges: Array<{
      node: {
        displayId: string;
        id: string;
        bookingGuests?: BookingGuestNode[];
        primaryGuest?: BookingGuestNode | null;
      };
    }>;
  };
}

export interface BookingPaymentsOnFileResponse {
  sales: {
    edges: Array<{
      node: {
        order?: {
          id?: string;
          displayId?: string;
          payments?: Array<{
            id: string;
            paymentSource?: { id?: string } | null;
            appliedAt: string;
            currentAmount: { amount: string; currency: string };
            refundableAmount: { amount: string; currency: string };
          }>;
          paymentSources?: Array<{ description: string; id: string; type: string }>;
        } | null;
      };
    }>;
  };
}
