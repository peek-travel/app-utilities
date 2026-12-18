/**
 * Booking operations against the Peek gateway.
 *
 * Obtain an instance via {@link PeekAccessService.getBookingService}.
 */
import { randomUUID } from "node:crypto";

import { SALES_ENDPOINT } from "../gateway-endpoints.js";
import type { GraphQLBody, GraphQLClient } from "../graphql-client.js";
import type { ProductService } from "../products/product-service.js";
import type { ResellerService } from "../resellers/reseller-service.js";
import { validateSearchRange } from "../search-date-range.js";
import {
  resolveAccessOptions,
  type AccessOptions,
} from "../../../access-options.js";
import { InvalidInputError, PiiAccessDisabledError } from "../../../errors.js";
import type {
  Booking,
  BookingReadOptions,
  BookingTimeRangeSearch,
  CreateBookingInput,
  CreatedBooking,
  Guest,
  NoteMode,
} from "../../../models/peek/booking.js";
import type {
  MetaData,
  SetMetaDataAttachmentInput,
  SetMetaDataGuestInput,
  SetMetaDataResult,
} from "../../../models/peek/booking-metadata.js";
import { ADD_ON_PRODUCT_TYPE } from "../../../models/peek/product.js";
import type {
  BookingPaymentsOnFile,
  InvoiceLinkResult,
  MakePaymentInput,
  MakePaymentResult,
  RefundInput,
  RefundResult,
} from "../../../models/peek/booking-payment.js";
import type {
  AddonItem,
  BookingAddons,
  BookingAddonsMutationResult,
} from "../../../models/peek/booking-addon.js";
import { fromBookingNode } from "./booking-converter.js";
import { fromBookingGuestsResponse } from "./booking-guest-converter.js";
import {
  filterMetaDataByIntegrator,
  fromBookingMetaDataNode,
  toSetMetaDataResult,
} from "./metadata-converter.js";
import {
  buildBookingMetaDataQuery,
  UPSERT_BOOKING_FIELD_RESPONSES_MUTATION,
  type BookingMetaDataResponse,
  type UpsertBookingFieldResponsesResponse,
} from "./metadata-queries.js";
import { fromPaymentsOnFileResponse } from "./payments-on-file-converter.js";
import { parseSaleNode, toBookingAddon } from "./addon-converter.js";
import {
  isCustomQuestionId,
  resolveCustomQuestionAnswers,
} from "./custom-question-answer.js";
import { distributeListPrice } from "./list-price.js";
import {
  ADDON_OPTION_STATUS_CANCELED,
  RESERVATION_STATUS_CONFIRMED,
  SALES_ADDONS_QUERY,
  buildSalesAddonsVariables,
  type SalesAddonsResponse,
} from "./addon-queries.js";
import {
  AMEND_ORDER_MUTATION,
  APPLY_PAYMENT_TO_ORDER_MUTATION,
  APPLY_REFUND_TO_ORDER_MUTATION,
  BOOKING_PAYMENTS_ON_FILE_QUERY,
  CANCEL_BOOKING_MUTATION,
  CREATE_INVOICE_LINK_MUTATION,
  CREATE_ORDER_FROM_QUOTE_MUTATION,
  CREATE_QUOTE_FROM_ORDER_MUTATION,
  CREATE_QUOTE_V2_MUTATION,
  SEARCH_BY_ACTIVITY_DATE,
  SEARCH_BY_PURCHASE_DATE,
  UPDATE_BOOKING_CHECKIN_MUTATION,
  UPDATE_OPERATOR_NOTES_MUTATION,
  UPDATE_OPERATOR_STATUS_MUTATION,
  UPDATE_QUOTE_V2_MUTATION,
  buildBookingGuestsQuery,
  buildBookingsListingQuery,
  buildBookingsVariables,
  normalizeBookingId,
  type AmendOrderResponse,
  type ApplyPaymentToOrderResponse,
  type ApplyRefundToOrderResponse,
  type BookingGuestsResponse,
  type BookingNode,
  type BookingPaymentsOnFileResponse,
  type BookingsResponse,
  type CreateInvoiceLinkResponse,
  type CreateOrderFromQuoteResponse,
  type CreateQuoteFromOrderResponse,
  type CreateQuoteV2Response,
  type UpdateOperatorStatusResponse,
  type UpdateQuoteV2Response,
} from "./booking-queries.js";

/** Default page size for cursor-paginated bookings. */
const DEFAULT_PAGE_SIZE = 50;
/** Default note used when cancelling without an explicit reason. */
const DEFAULT_CANCEL_NOTE = "Canceled";
/** Default customer message attached to a charge. */
const DEFAULT_CUSTOMER_MESSAGE = "Charge initiated via API";
/** Currency used when the activity's own currency can't be resolved. */
const DEFAULT_CURRENCY = "USD";

// Booking/order ids come in two forms: a lowercase db id with `_`
// (`b_abc123` / `o_abc123`) and an uppercase display id with `-`
// (`B-ABC123` / `O-ABC123`). Bookings are prefixed `b`, orders `o`.
const BOOKING_DB_ID_REGEX = /^b_[a-z0-9]+$/;
const BOOKING_DISPLAY_ID_REGEX = /^B-[A-Z0-9]+$/;
const ORDER_DB_ID_REGEX = /^o_[a-z0-9]+$/;
const ORDER_DISPLAY_ID_REGEX = /^O-[A-Z0-9]+$/;
const PAYMENT_SOURCE_PREFIX = "ps_";
const PAYMENT_ID_PREFIX = "pmt_";
const ALLOWED_PAYMENT_SOURCE_IDS = ["cash/cash", "custom/other", "custom/voucher"];
const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;

/** Result of cancelling a booking. */
export interface CancelBookingResult {
  id: string;
  displayId: string;
  reservationStatus: string;
}

interface CancelBookingResponse {
  cancelBooking?: { booking?: CancelBookingResult | null } | null;
}

/** Tuning options for a {@link BookingService}. */
export interface BookingServiceOptions {
  /** Page size for cursor pagination. Default: 50. */
  pageSize?: number;
  /** Cross-cutting access options (PII exposure). Default: PII off. */
  accessOptions?: AccessOptions;
  /**
   * Integrator id used to scope `getMetaData` results — only fields whose slug
   * starts with `integrators:<integrator>:` are returned. Defaults to `""` (set
   * by the access service to the install's issuer).
   */
  integrator?: string;
}

/** Dependencies the {@link BookingService} composes. */
export interface BookingServiceDeps {
  /** Used to resolve an add-on's parent item and the activity currency. */
  productService: ProductService;
  /** Used to validate a `resellerId` against the account's channels/agents. */
  resellerService: ResellerService;
}

/** Input for adding or removing an add-on on a booking. */
export interface AddAddonInput {
  /** The add-on (item option) id. */
  addonOptionId?: string;
  /**
   * @deprecated Use `addonOptionId`. Still accepted for backwards
   * compatibility; treated as `addonOptionId` when `addonOptionId` is absent.
   */
  addonId?: string;
  /** Quantity as a positive integer string. */
  quantity: string;
}

const ERROR_ADDON_OPTION_ID_REQUIRED = "addonOptionId is required";
const ERROR_QUANTITY_INVALID = "quantity must be a positive integer string";
const ERROR_INVALID_BOOKING_ID =
  "bookingId is required and must be a valid booking id, e.g. 'b_abc123' or 'B-ABC123'";
const ERROR_INVALID_ORDER_ID =
  "orderId is required and must be a valid order id, e.g. 'o_abc123' or 'O-ABC123'";
const ERROR_CUSTOM_STATUS_REQUIRED = "customStatus is required and must be a non-empty string";
const ERROR_GUESTS_REQUIRED = "at least one guest is required";
const ERROR_ATTACHMENTS_REQUIRED = "at least one attachment is required";

// Stable InvalidInputError codes for client-input violations (400-mappable).
const CODE_MISSING_REQUIRED = "MISSING_REQUIRED_FIELD";
const CODE_INVALID_BOOKING_ID = "INVALID_BOOKING_ID";
const CODE_INVALID_ORDER_ID = "INVALID_ORDER_ID";
const CODE_INVALID_CURRENCY = "INVALID_CURRENCY";
const CODE_INVALID_AMOUNT = "INVALID_AMOUNT";
const CODE_INVALID_PAYMENT_SOURCE = "INVALID_PAYMENT_SOURCE";
const CODE_INVALID_PAYMENT_ID = "INVALID_PAYMENT_ID";
const CODE_IDEMPOTENCY_REQUIRED = "IDEMPOTENCY_KEY_REQUIRED";
const CODE_INVALID_SEARCH_BY = "INVALID_SEARCH_BY";
const CODE_INVALID_EMAIL = "INVALID_EMAIL";
const CODE_INVALID_PHONE = "INVALID_PHONE";
const CODE_INVALID_COUNTRY = "INVALID_COUNTRY";
const CODE_PROMO_WITH_PARENT_ORDER = "PROMO_CODE_WITH_PARENT_ORDER";
const CODE_RESELLER_WITH_PARENT_ORDER = "RESELLER_WITH_PARENT_ORDER";
const CODE_UNKNOWN_RESELLER = "UNKNOWN_RESELLER";

// Guest contact-field patterns (§ guest validation).
const GUEST_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GUEST_PHONE_REGEX = /^[0-9+\s()\-.]+$/;
const GUEST_COUNTRY_REGEX = /^[A-Z]{2}$/i;

// The fixed `fieldName` values the metadata upsert accepts — one per setter.
const META_FIELD_GUEST = "guest";
const META_FIELD_ATTACHMENT = "attachment";
const META_FIELD_MANIFEST_URL = "manifest_url";
const META_FIELD_RESERVATION_ID = "reservation_id";
const META_FIELD_BOOKING_STATUS = "booking_status";
const META_FIELD_ASSIGNED_PRODUCT = "assigned_product";
const META_FIELD_ASSIGNED_EMPLOYEE = "assigned_employee";
const META_FIELD_INSURANCE_PURCHASED = "insurance_purchased";
const ERROR_BOOKING_NOT_FOUND = "Booking not found";
const ERROR_MULTIPLE_BOOKINGS_FOUND =
  "Expected exactly one booking for the provided bookingId";
const ERROR_NO_ADDON_OPTION_TO_REMOVE =
  "No confirmed add-on option matching addonOptionId was found on the booking";
const ERROR_CREATE_QUOTE_FAILED = "Failed to create quote from order";
const ERROR_UPDATE_QUOTE_FAILED = "Failed to update quote with add-on";
const ERROR_AMEND_ORDER_FAILED = "Failed to amend order with add-on";
/** `__typename` of the order's booking sales (vs. other sale-interface members). */
const BOOKING_TYPENAME = "Booking";

/**
 * True when a `sales` edge node is a real booking. A purchase-date search sets
 * no booking-type filter, so the `sales` connection also returns `SoldItem`
 * (`SI-…`) nodes; those do not match the `... on Booking` fragment and arrive as
 * `{ __typename: "SoldItem" }` (or `{}`). Pass each node through this before
 * `fromBookingNode`, which would otherwise turn a non-booking node into an empty
 * booking. Guard on both the typename and a present id.
 */
function isBookingSaleNode(node: BookingNode | undefined | null): node is BookingNode {
  return (
    node != null &&
    (node.__typename === undefined || node.__typename === BOOKING_TYPENAME) &&
    typeof node.id === "string" &&
    node.id.length > 0
  );
}
const ERROR_AMEND_NO_MATCHING_BOOKING =
  "Amended order did not contain a booking matching the created refid";
const ERROR_PROMO_CODE_WITH_PARENT_ORDER =
  "promoCode cannot be combined with parentOrderId (the amendment path does not create a quote)";
const ERROR_RESELLER_WITH_PARENT_ORDER =
  "resellerId cannot be combined with parentOrderId: attaching to an existing order " +
  "takes the amendment path and would drop the reseller";

export class BookingService {
  private readonly pageSize: number;
  /** Whether customer PII is requested and payment operations are allowed. */
  private readonly fullCustomerAccess: boolean;
  /** Integrator id scoping `getMetaData` results. */
  private readonly integrator: string;

  constructor(
    private readonly client: GraphQLClient,
    private readonly deps: BookingServiceDeps,
    options: BookingServiceOptions = {},
  ) {
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    this.fullCustomerAccess = resolveAccessOptions(options.accessOptions).fullCustomerAccess;
    this.integrator = options.integrator ?? "";
  }

  /**
   * Throws a {@link PiiAccessDisabledError} for `operation` when this service was
   * created without `fullCustomerAccess` — used to gate payment and booking-modification
   * operations that touch customer financial data.
   */
  private assertPiiEnabled(operation: string): void {
    if (!this.fullCustomerAccess) {
      throw new PiiAccessDisabledError(operation);
    }
  }

  /**
   * Returns a single booking by id, or null when not found. The `bookingId` is
   * normalized internally (lowercased, `-` → `_`), so `B-ABC123` and `b_abc123`
   * resolve to the same booking.
   *
   * @example
   * ```ts
   * const bookings = peek.getBookingService();
   * const booking = await bookings.getById("b_abc123", {
   *   includeGuests: true,
   *   includePriceBreakdown: true,
   * });
   * if (booking) console.log(booking.displayId, booking.outstandingBalanceAmount);
   * ```
   */
  async getById(
    bookingId: string,
    options: BookingReadOptions = {},
  ): Promise<Booking | null> {
    assertBookingId(bookingId);
    const includeGuests = options.includeGuests ?? false;
    const includePriceBreakdown = options.includePriceBreakdown ?? false;
    const includeAddons = options.includeAddons ?? false;

    const body: GraphQLBody<BookingsResponse> =
      await this.client.request<BookingsResponse>(
        SALES_ENDPOINT,
        buildBookingsListingQuery(
          includeGuests,
          includePriceBreakdown,
          this.fullCustomerAccess,
          includeAddons,
        ),
        buildBookingsVariables({
          pageSize: this.pageSize,
          after: null,
          bookingId: normalizeBookingId(bookingId),
        }),
      );

    const firstEdge = (body.data?.sales?.edges ?? [])[0];
    if (!firstEdge || !isBookingSaleNode(firstEdge.node)) {
      return null;
    }
    return fromBookingNode(firstEdge.node, includeGuests, includePriceBreakdown, includeAddons);
  }

  /** Returns all bookings matching a time range (paginated). */
  async searchByTimeRange(input: BookingTimeRangeSearch): Promise<Booking[]> {
    const { start, end } = validateSearchRange(input.start, input.end);
    const searchBy = assertSearchBy(input.searchBy);
    const includeGuests = input.includeGuests ?? false;
    const includePriceBreakdown = input.includePriceBreakdown ?? false;
    const includeAddons = input.includeAddons ?? false;

    return this.fetchPaginated(
      buildBookingsListingQuery(
        includeGuests,
        includePriceBreakdown,
        this.fullCustomerAccess,
        includeAddons,
      ),
      {
        startDateTime: start,
        endDateTime: end,
        searchBy,
        productId: input.productId,
        email: input.email,
        searchString: input.searchString,
      },
      includeGuests,
      includePriceBreakdown,
      includeAddons,
    );
  }

  /** Returns all bookings on a timeslot (paginated). */
  async searchByTimeslot(
    timeslotId: string,
    options: BookingReadOptions = {},
  ): Promise<Booking[]> {
    const includeGuests = options.includeGuests ?? false;
    const includePriceBreakdown = options.includePriceBreakdown ?? false;
    const includeAddons = options.includeAddons ?? false;

    return this.fetchPaginated(
      buildBookingsListingQuery(
        includeGuests,
        includePriceBreakdown,
        this.fullCustomerAccess,
        includeAddons,
      ),
      { timeslotId },
      includeGuests,
      includePriceBreakdown,
      includeAddons,
    );
  }

  /** Returns the guests on a booking (primary guest included). */
  async getGuests(bookingId: string): Promise<Guest[]> {
    assertBookingId(bookingId);
    const body: GraphQLBody<BookingGuestsResponse> =
      await this.client.request<BookingGuestsResponse>(
        SALES_ENDPOINT,
        buildBookingGuestsQuery(this.fullCustomerAccess),
        buildBookingsVariables({
          pageSize: this.pageSize,
          after: null,
          bookingId: normalizeBookingId(bookingId),
        }),
      );
    return fromBookingGuestsResponse(body.data);
  }

  /**
   * Returns a booking's custom-field metadata (its `fieldResponses`), scoped to
   * this service's integrator. Only fields whose slug starts with
   * `integrators:<integrator>:` are returned, and that prefix is stripped from
   * each returned `slug`. Returns `[]` when the booking is not found or has no
   * matching fields.
   *
   * @example
   * ```ts
   * const meta = await peek.getBookingService().getMetaData("b_abc123");
   * for (const field of meta) {
   *   if (field.value?.kind === "url") console.log(field.slug, field.value.url);
   * }
   * ```
   */
  async getMetaData(bookingId: string): Promise<MetaData[]> {
    assertBookingId(bookingId);
    const body: GraphQLBody<BookingMetaDataResponse> =
      await this.client.request<BookingMetaDataResponse>(
        SALES_ENDPOINT,
        buildBookingMetaDataQuery(this.fullCustomerAccess),
        buildBookingsVariables({
          pageSize: this.pageSize,
          after: null,
          bookingId: normalizeBookingId(bookingId),
        }),
      );

    const firstEdge = (body.data?.sales?.edges ?? [])[0];
    if (!firstEdge) {
      return [];
    }
    return filterMetaDataByIntegrator(fromBookingMetaDataNode(firstEdge.node), this.integrator);
  }

  /**
   * Sets the booking's `guest` metadata field. Each guest requires a `name` and
   * `email`; `dateOfBirth`/`waiverSigned`/`notes` are optional.
   */
  async setMetaDataGuest(
    bookingId: string,
    guests: SetMetaDataGuestInput[],
  ): Promise<SetMetaDataResult> {
    if (!Array.isArray(guests) || guests.length === 0) {
      throw new Error(ERROR_GUESTS_REQUIRED);
    }
    const built = guests.map((guest) => {
      assertNonEmptyString(guest?.name, "guest name");
      assertNonEmptyString(guest?.email, "guest email");
      const out: Record<string, unknown> = { name: guest.name, email: guest.email };
      if (guest.dateOfBirth !== undefined) out.dateOfBirth = guest.dateOfBirth;
      if (guest.waiverSigned !== undefined) out.waiverSigned = guest.waiverSigned;
      if (guest.notes !== undefined) out.notes = guest.notes;
      return out;
    });
    return this.upsertFieldResponse(bookingId, { fieldName: META_FIELD_GUEST, guests: built });
  }

  /**
   * Sets the booking's `attachment` metadata field. Each attachment requires a
   * `name` and `attachmentUrl`.
   */
  async setMetaDataAttachment(
    bookingId: string,
    attachments: SetMetaDataAttachmentInput[],
  ): Promise<SetMetaDataResult> {
    if (!Array.isArray(attachments) || attachments.length === 0) {
      throw new Error(ERROR_ATTACHMENTS_REQUIRED);
    }
    const built = attachments.map((attachment) => {
      assertNonEmptyString(attachment?.name, "attachment name");
      assertNonEmptyString(attachment?.attachmentUrl, "attachment attachmentUrl");
      return { name: attachment.name, attachmentUrl: attachment.attachmentUrl };
    });
    return this.upsertFieldResponse(bookingId, {
      fieldName: META_FIELD_ATTACHMENT,
      attachments: built,
    });
  }

  /** Sets the booking's `manifest_url` metadata field. */
  async setMetaDataManifestUrl(bookingId: string, url: string): Promise<SetMetaDataResult> {
    assertNonEmptyString(url, "url");
    return this.upsertFieldResponse(bookingId, { fieldName: META_FIELD_MANIFEST_URL, url });
  }

  /** Sets the booking's `reservation_id` metadata field. */
  async setMetaDataReservationId(
    bookingId: string,
    reservationId: string,
  ): Promise<SetMetaDataResult> {
    return this.setShortTextField(bookingId, META_FIELD_RESERVATION_ID, reservationId, "reservationId");
  }

  /** Sets the booking's `booking_status` metadata field. */
  async setMetaDataBookingStatus(bookingId: string, status: string): Promise<SetMetaDataResult> {
    return this.setShortTextField(bookingId, META_FIELD_BOOKING_STATUS, status, "status");
  }

  /** Sets the booking's `assigned_product` metadata field. */
  async setMetaDataAssignedProduct(
    bookingId: string,
    productName: string,
  ): Promise<SetMetaDataResult> {
    return this.setShortTextField(bookingId, META_FIELD_ASSIGNED_PRODUCT, productName, "productName");
  }

  /** Sets the booking's `assigned_employee` metadata field. */
  async setMetaDataAssignedEmployee(
    bookingId: string,
    employeeName: string,
  ): Promise<SetMetaDataResult> {
    return this.setShortTextField(bookingId, META_FIELD_ASSIGNED_EMPLOYEE, employeeName, "employeeName");
  }

  /** Sets the booking's `insurance_purchased` metadata field. */
  async setMetaDataInsurancePurchased(
    bookingId: string,
    insurancePurchased: boolean,
  ): Promise<SetMetaDataResult> {
    if (typeof insurancePurchased !== "boolean") {
      throw new Error("insurancePurchased is required and must be a boolean");
    }
    return this.upsertFieldResponse(bookingId, {
      fieldName: META_FIELD_INSURANCE_PURCHASED,
      boolean: insurancePurchased,
    });
  }

  /** Validates a non-empty `shortText` value and upserts it under `fieldName`. */
  private setShortTextField(
    bookingId: string,
    fieldName: string,
    value: string,
    argName: string,
  ): Promise<SetMetaDataResult> {
    assertNonEmptyString(value, argName);
    return this.upsertFieldResponse(bookingId, { fieldName, shortText: value });
  }

  /**
   * Validates the booking id and upserts a single field response (scoped to this
   * service's integrator), mapping the result union into a {@link SetMetaDataResult}.
   */
  private async upsertFieldResponse(
    bookingId: string,
    fieldResponse: Record<string, unknown>,
  ): Promise<SetMetaDataResult> {
    assertBookingId(bookingId);
    const normalized = normalizeBookingId(bookingId);
    const body: GraphQLBody<UpsertBookingFieldResponsesResponse> =
      await this.client.request<UpsertBookingFieldResponsesResponse>(
        SALES_ENDPOINT,
        UPSERT_BOOKING_FIELD_RESPONSES_MUTATION,
        {
          input: {
            bookingId: normalized,
            integrator: this.integrator,
            fieldResponses: [fieldResponse],
          },
        },
      );
    return toSetMetaDataResult(body.data?.upsertBookingFieldResponses, normalized);
  }

  /** Returns the payments on file for a booking, or null when not found. */
  async getPaymentsOnFile(bookingId: string): Promise<BookingPaymentsOnFile | null> {
    this.assertPiiEnabled("getPaymentsOnFile");
    assertBookingId(bookingId);
    const normalized = normalizeBookingId(bookingId);
    const body: GraphQLBody<BookingPaymentsOnFileResponse> =
      await this.client.request<BookingPaymentsOnFileResponse>(
        SALES_ENDPOINT,
        BOOKING_PAYMENTS_ON_FILE_QUERY,
        buildBookingsVariables({ pageSize: this.pageSize, after: null, bookingId: normalized }),
      );
    return fromPaymentsOnFileResponse(body.data, normalized);
  }

  /**
   * Appends to (or overwrites) a booking's operator notes. Returns the updated
   * booking, or null when the booking is not found.
   */
  async appendNote(
    bookingId: string,
    note: string,
    mode: NoteMode = "append",
  ): Promise<Booking | null> {
    assertBookingId(bookingId);
    const normalized = normalizeBookingId(bookingId);
    const booking = await this.getById(normalized);
    if (!booking) {
      return null;
    }

    const newNote =
      mode === "overwrite" || !booking.notes ? note : `${booking.notes}\n${note}`;

    await this.client.request(SALES_ENDPOINT, UPDATE_OPERATOR_NOTES_MUTATION, {
      input: { id: normalized, operatorNotes: newNote },
    });

    booking.notes = newNote;
    return booking;
  }

  /**
   * Sets a booking's check-in status. Returns the refreshed booking, or null
   * when not found.
   */
  async setCheckinStatus(
    bookingId: string,
    checkedIn: boolean,
  ): Promise<Booking | null> {
    assertBookingId(bookingId);
    const normalized = normalizeBookingId(bookingId);
    const checkedInAt = checkedIn ? new Date().toISOString() : null;

    await this.client.request(SALES_ENDPOINT, UPDATE_BOOKING_CHECKIN_MUTATION, {
      input: { id: normalized, checkedInAt },
    });

    return this.getById(normalized);
  }

  /**
   * Sets a booking's operator-facing custom status. Returns `true` when the
   * gateway confirms the stored `operatorStatus` equals the requested
   * `customStatus`, `false` otherwise.
   *
   * @example
   * ```ts
   * const ok = await peek.getBookingService().updateCustomStatus("b_abc123", "Awaiting deposit");
   * ```
   *
   * @throws {Error} when `bookingId` is not a valid booking id (`b_…`/`B-…`) or
   * when `customStatus` is not a non-empty string.
   */
  async updateCustomStatus(bookingId: string, customStatus: string): Promise<boolean> {
    assertBookingId(bookingId);
    assertCustomStatus(customStatus);
    const normalized = normalizeBookingId(bookingId);

    const body: GraphQLBody<UpdateOperatorStatusResponse> =
      await this.client.request<UpdateOperatorStatusResponse>(
        SALES_ENDPOINT,
        UPDATE_OPERATOR_STATUS_MUTATION,
        { input: { id: normalized, operatorStatus: customStatus } },
      );

    return (
      body.data?.updateOperatorStatusForBooking?.booking?.operatorStatus === customStatus
    );
  }

  /** Cancels a booking and returns its id/displayId/status. */
  async cancel(
    bookingId: string,
    notes: string = DEFAULT_CANCEL_NOTE,
  ): Promise<CancelBookingResult> {
    assertBookingId(bookingId);
    const body: GraphQLBody<CancelBookingResponse> =
      await this.client.request<CancelBookingResponse>(
        SALES_ENDPOINT,
        CANCEL_BOOKING_MUTATION,
        { input: { bookingId: normalizeBookingId(bookingId), notes } },
      );

    const booking = body.data?.cancelBooking?.booking;
    if (!booking) {
      throw new Error("No booking data returned from cancelBooking");
    }
    return {
      id: booking.id,
      displayId: booking.displayId,
      reservationStatus: booking.reservationStatus,
    };
  }

  /**
   * Charges a booking. Validates input, resolves the order + payment source via
   * payments-on-file, then applies the payment. The `idempotencyKey` is passed
   * through to Peek.
   *
   * @example
   * ```ts
   * const result = await peek.getBookingService().makePayment({
   *   bookingId: "b_abc123",
   *   paymentSourceId: "custom/other", // or a "ps_…" source on file
   *   amount: "25.00",
   *   currency: "USD",
   *   idempotencyKey: crypto.randomUUID(),
   * });
   * console.log(result.transactionId);
   * ```
   *
   * @throws {Error} when `paymentSourceId` is missing or not a `ps_…` id / one
   * of `cash/cash`, `custom/other`, `custom/voucher`; when `amount` is not a
   * valid number; when `currency` is not a 3-letter uppercase code; when
   * `idempotencyKey` is empty; when `bookingId` is not a valid booking id
   * (`b_…`/`B-…`); when the booking or payment source is not found; or when the
   * charge fails.
   */
  async makePayment(input: MakePaymentInput): Promise<MakePaymentResult> {
    this.assertPiiEnabled("makePayment");
    this.validateMakePaymentInput(input);
    const normalized = normalizeBookingId(input.bookingId);

    const onFile = await this.getPaymentsOnFile(normalized);
    if (!onFile) {
      throw new Error("Booking not found");
    }
    if (!onFile.paymentsOnFile.some((source) => source.id === input.paymentSourceId)) {
      throw new Error("paymentSourceId not found for this booking");
    }

    const customerMessage = input.customerMessage
      ? `${DEFAULT_CUSTOMER_MESSAGE} (${input.customerMessage})`
      : DEFAULT_CUSTOMER_MESSAGE;

    const body: GraphQLBody<ApplyPaymentToOrderResponse> =
      await this.client.request<ApplyPaymentToOrderResponse>(
        SALES_ENDPOINT,
        APPLY_PAYMENT_TO_ORDER_MUTATION,
        {
          input: {
            amount: { amount: input.amount, currency: input.currency },
            orderId: onFile.orderId,
            paymentSourceId: input.paymentSourceId,
            idempotencyKey: input.idempotencyKey,
            customerMessage,
            scopedTo: [normalized],
          },
        },
      );

    const result = body.data?.applyPaymentToOrder;
    if (result?.errors && result.errors.length > 0) {
      throw new Error(`Payment failed: ${result.errors[0]!.detail}`);
    }

    return {
      transactionId: result?.transactionId ?? "",
      bookingId: normalized,
      orderId: onFile.orderId,
      amount: input.amount,
      currency: input.currency,
      paymentSourceId: input.paymentSourceId,
    };
  }

  /**
   * Refunds a booking payment. Validates input, resolves the order + payment via
   * payments-on-file, then applies the refund.
   */
  async refund(input: RefundInput): Promise<RefundResult> {
    this.assertPiiEnabled("refund");
    this.validateRefundInput(input);
    const normalized = normalizeBookingId(input.bookingId);

    const onFile = await this.getPaymentsOnFile(normalized);
    if (!onFile) {
      throw new Error("Booking not found");
    }
    const paymentExists = onFile.paymentsOnFile.some((source) =>
      (source.payments ?? []).some((payment) => payment.id === input.paymentId),
    );
    if (!paymentExists) {
      throw new Error("paymentId not found for this booking");
    }

    const body: GraphQLBody<ApplyRefundToOrderResponse> =
      await this.client.request<ApplyRefundToOrderResponse>(
        SALES_ENDPOINT,
        APPLY_REFUND_TO_ORDER_MUTATION,
        {
          input: {
            amount: { amount: input.amount, currency: input.currency },
            orderId: onFile.orderId,
            paymentId: input.paymentId,
            idempotencyKey: input.idempotencyKey,
            scopedTo: [normalized],
          },
        },
      );

    const result = body.data?.applyRefundToOrder;
    if (result?.errors && result.errors.length > 0) {
      throw new Error(`Refund failed: ${result.errors[0]!.detail}`);
    }

    return {
      transactionId: result?.transactionId ?? "",
      bookingId: normalized,
      orderId: onFile.orderId,
      amount: input.amount,
      currency: input.currency,
      paymentId: input.paymentId,
    };
  }

  /** Creates an invoice link for a booking's order. */
  async createInvoiceLink(bookingId: string): Promise<InvoiceLinkResult> {
    this.assertPiiEnabled("createInvoiceLink");
    assertBookingId(bookingId);
    const normalized = normalizeBookingId(bookingId);

    const booking = await this.getById(normalized);
    if (!booking || !booking.orderId) {
      throw new Error("Booking not found");
    }
    const orderId = normalizeBookingId(booking.orderId);

    const body: GraphQLBody<CreateInvoiceLinkResponse> =
      await this.client.request<CreateInvoiceLinkResponse>(
        SALES_ENDPOINT,
        CREATE_INVOICE_LINK_MUTATION,
        { input: { orderId } },
      );

    const url = body.data?.createInvoiceLink?.invoiceLink?.url;
    if (!url) {
      throw new Error("Failed to create invoice link");
    }
    return { bookingId: normalized, orderId, invoiceLink: url };
  }

  /**
   * Returns the detailed add-on items on a booking, before grouping — one entry
   * per booking item, with item/option refids and reservation statuses, and
   * every option (including canceled ones). For the clean, grouped view, use
   * {@link listAddons}.
   */
  async getAddonItems(bookingId: string): Promise<AddonItem[]> {
    assertBookingId(bookingId);
    const { items } = await this.fetchBookingSale(bookingId);
    return items;
  }

  /** Returns the add-ons on a booking, grouped by add-on item (clean model). */
  async listAddons(bookingId: string): Promise<BookingAddons> {
    assertBookingId(bookingId);
    const { items, displayId, orderId, normalizedBookingId } =
      await this.fetchBookingSale(bookingId);

    const addons = items
      .map((item) => toBookingAddon(item))
      .filter((addon): addon is NonNullable<typeof addon> => addon !== null);

    return {
      bookingId: items[0]?.bookingId || normalizedBookingId,
      displayId: items[0]?.displayId || displayId,
      orderId: items[0]?.orderId || orderId,
      addons,
    };
  }

  /**
   * Adds an add-on to a booking via createQuoteFromOrder → updateQuoteV2 →
   * amendOrder. Lists the booking's add-ons first to derive the order id and
   * reuse an existing add-on refid; resolves the add-on's parent item via the
   * product service. Returns the booking's add-ons after the change.
   *
   * `quantity` is a **positive-integer string** ("1", "2", …); one add-on
   * itemOption is created per unit. `addonOptionId` is the add-on's item-option
   * id (a ticket id on an `ADD_ON_PRODUCT_TYPE` product from
   * {@link ProductService.getAllProducts}).
   *
   * @example
   * ```ts
   * const result = await peek.getBookingService().addAddon("b_abc123", {
   *   addonOptionId: "io_helmet",
   *   quantity: "2",
   * });
   * console.log(result.updatedBookingAddons.addons);
   * ```
   *
   * @throws {Error} when `addonOptionId` is missing, `quantity` is not a
   * positive-integer string, the add-on is not found on any product, or any of
   * the underlying quote/order mutations fail.
   */
  async addAddon(
    bookingId: string,
    input: AddAddonInput,
  ): Promise<BookingAddonsMutationResult> {
    this.assertPiiEnabled("addAddon");
    assertBookingId(bookingId);
    const addonOptionId = (input?.addonOptionId || input?.addonId || "").trim();
    if (!addonOptionId) {
      throw new Error(ERROR_ADDON_OPTION_ID_REQUIRED);
    }
    const quantity = parseQuantity(input?.quantity);
    if (quantity === null) {
      throw new Error(ERROR_QUANTITY_INVALID);
    }

    // List the booking's existing add-ons first — this yields the order id (no
    // separate lookup) and lets us reuse an existing add-on refid instead of
    // minting a new one. Resolve the add-on's parent item in parallel.
    const [sale, parentItemId] = await Promise.all([
      this.fetchBookingSale(bookingId),
      this.resolveParentItemId(addonOptionId),
    ]);

    const normalizedOrderId = normalizeBookingId(sale.orderId);

    // Reuse the bookingQuote item refid when this parent item is already on the
    // booking under a non-canceled add-on; otherwise mint a fresh refid.
    const existingItemRefid = sale.items
      .filter(
        (item) => item.bookingQuoteReservationStatus !== ADDON_OPTION_STATUS_CANCELED,
      )
      .flatMap((item) => item.addonItemOptions)
      .find((opt) => opt.itemId === parentItemId)?.itemRefid;
    const addonRefid = existingItemRefid || randomUUID();

    // Step 1 — create a quote from the order.
    const { quoteId, saleQuoteRefid } =
      await this.createQuoteFromOrderOrThrow(normalizedOrderId);
    if (!saleQuoteRefid) {
      throw new Error(ERROR_CREATE_QUOTE_FAILED);
    }

    // Step 2 — add the add-on to the quote (one new itemOption per unit).
    const itemOptions = Array.from({ length: quantity }, () => ({
      itemOptionId: addonOptionId,
      reservationStatus: RESERVATION_STATUS_CONFIRMED,
      refid: randomUUID(),
    }));
    await this.updateQuoteOrThrow(quoteId, {
      bookingQuotes: [
        {
          refid: saleQuoteRefid,
          addons: [
            {
              itemOptions,
              itemId: parentItemId,
              reservationStatus: RESERVATION_STATUS_CONFIRMED,
              refid: addonRefid,
            },
          ],
          reservationStatus: RESERVATION_STATUS_CONFIRMED,
        },
      ],
    });

    // Step 3 — amend the order with the updated quote.
    await this.amendOrderOrThrow(quoteId, normalizedOrderId);

    return { updatedBookingAddons: await this.listAddons(bookingId) };
  }

  /**
   * Removes (cancels) add-on options from a booking. Lists the booking's
   * add-ons first to get the order id and the existing item/option refids, then
   * issues the same three mutations as {@link addAddon} but with cancellation
   * variables. Returns the booking's add-ons after the change.
   */
  async removeAddon(
    bookingId: string,
    input: AddAddonInput,
  ): Promise<BookingAddonsMutationResult> {
    this.assertPiiEnabled("removeAddon");
    assertBookingId(bookingId);
    const addonOptionId = (input?.addonOptionId || input?.addonId || "").trim();
    if (!addonOptionId) {
      throw new Error(ERROR_ADDON_OPTION_ID_REQUIRED);
    }
    const quantity = parseQuantity(input?.quantity);
    if (quantity === null) {
      throw new Error(ERROR_QUANTITY_INVALID);
    }

    const sale = await this.fetchBookingSale(bookingId);
    const normalizedOrderId = normalizeBookingId(sale.orderId);

    const { bookingQuotes, canceledCount } = buildCancellation(
      sale.items,
      addonOptionId,
      quantity,
    );
    if (canceledCount === 0) {
      throw new Error(ERROR_NO_ADDON_OPTION_TO_REMOVE);
    }

    // Step 1 — create a quote from the order (only the quote id is needed; the
    // refids come from the existing booking, not the quote).
    const { quoteId } = await this.createQuoteFromOrderOrThrow(normalizedOrderId);

    // Step 2 — update the quote, canceling the selected options.
    await this.updateQuoteOrThrow(quoteId, { bookingQuotes });

    // Step 3 — amend the order.
    await this.amendOrderOrThrow(quoteId, normalizedOrderId);

    return { updatedBookingAddons: await this.listAddons(bookingId) };
  }

  /**
   * Runs the sales add-ons query for a booking, validates that exactly one
   * booking matched, and parses the node into the internal model.
   */
  private async fetchBookingSale(bookingId: string): Promise<{
    items: AddonItem[];
    displayId: string;
    orderId: string;
    normalizedBookingId: string;
  }> {
    const body: GraphQLBody<SalesAddonsResponse> =
      await this.client.request<SalesAddonsResponse>(
        SALES_ENDPOINT,
        SALES_ADDONS_QUERY,
        buildSalesAddonsVariables(bookingId),
      );

    const edges = body.data?.sales?.edges ?? [];
    if (edges.length === 0) {
      throw new Error(ERROR_BOOKING_NOT_FOUND);
    }
    if (edges.length > 1) {
      throw new Error(ERROR_MULTIPLE_BOOKINGS_FOUND);
    }

    const node = edges[0]!.node;
    return {
      items: parseSaleNode(node),
      displayId: node.displayId || "",
      orderId: node.order?.id || "",
      normalizedBookingId: node.id || "",
    };
  }

  /**
   * Runs `createQuoteFromOrder` and validates the response, returning the new
   * quote id and the first sale quote refid (empty string when absent).
   */
  private async createQuoteFromOrderOrThrow(
    normalizedOrderId: string,
  ): Promise<{ quoteId: string; saleQuoteRefid: string }> {
    const body: GraphQLBody<CreateQuoteFromOrderResponse> =
      await this.client.request<CreateQuoteFromOrderResponse>(
        SALES_ENDPOINT,
        CREATE_QUOTE_FROM_ORDER_MUTATION,
        { input: { orderId: normalizedOrderId, quoteInput: {} } },
      );

    const created = body.data?.createQuoteFromOrder;
    const quote = created?.quote;
    if ((created?.errors && created.errors.length > 0) || !quote?.id) {
      throw new Error(ERROR_CREATE_QUOTE_FAILED);
    }
    return { quoteId: quote.id, saleQuoteRefid: quote.saleQuotes?.[0]?.refid || "" };
  }

  /** Runs `updateQuoteV2` with the given quoteInput and validates the response. */
  private async updateQuoteOrThrow(
    quoteId: string,
    quoteInput: Record<string, unknown>,
  ): Promise<void> {
    const body: GraphQLBody<UpdateQuoteV2Response> =
      await this.client.request<UpdateQuoteV2Response>(
        SALES_ENDPOINT,
        UPDATE_QUOTE_V2_MUTATION,
        { input: { quoteId, quoteInput } },
      );
    const updated = body.data?.updateQuoteV2;
    if ((updated?.errors && updated.errors.length > 0) || !updated?.quote) {
      throw new Error(ERROR_UPDATE_QUOTE_FAILED);
    }
  }

  /** Runs `amendOrder`, validates the response, and returns the amended order. */
  private async amendOrderOrThrow(
    quoteId: string,
    normalizedOrderId: string,
  ): Promise<NonNullable<AmendOrderResponse["amendOrder"]["order"]>> {
    const body: GraphQLBody<AmendOrderResponse> =
      await this.client.request<AmendOrderResponse>(
        SALES_ENDPOINT,
        AMEND_ORDER_MUTATION,
        { input: { quoteId, orderId: normalizedOrderId } },
      );
    const amended = body.data?.amendOrder;
    if ((amended?.errors && amended.errors.length > 0) || !amended?.order) {
      throw new Error(ERROR_AMEND_ORDER_FAILED);
    }
    return amended.order;
  }

  /**
   * Creates a booking via createQuoteV2 → createOrderFromQuote, optionally
   * marking it paid. IDs must be pre-resolved (no free-text matching) — resolve
   * `activityId` + ticket `resourceOptionId`s from {@link ProductService} and
   * `availabilityTimeId` from {@link AvailabilityService.getAvailabilityTimes}.
   *
   * @example
   * ```ts
   * const created = await peek.getBookingService().create({
   *   activityId: "a_kayak_tour",
   *   availabilityTimeId: "at_2026_06_20_0900",
   *   tickets: [{ resourceOptionId: "ro_adult", quantity: 2 }],
   *   guest: { name: "Sam Rivera", email: "sam@example.com" },
   *   markAsPaid: true,
   *   idempotencyKey: crypto.randomUUID(),
   * });
   * console.log(created.bookingId, created.displayId, created.balanceFormatted);
   * ```
   *
   * @throws {Error} when `activityId`, `availabilityTimeId`, a ticket
   * `resourceOptionId`/positive `quantity`, or the guest `name` is missing; when
   * `markAsPaid` is set without an `idempotencyKey`; when `promoCode` is combined
   * with `parentOrderId` (the amendment path creates no quote); when
   * `requireRequiredQuestions` is set and a required custom question is left
   * unanswered; or when the quote/order mutations fail.
   */
  async create(input: CreateBookingInput): Promise<CreatedBooking> {
    this.validateCreateInput(input);

    // A reseller id, when supplied, must name a real channel/agent on this
    // account — reject an unknown one before any quote exists.
    await this.validateResellerId(input.resellerId);

    // Split the optional list price across the tickets up front — a malformed
    // amount throws here, before any quote exists.
    const ticketCount = input.tickets.reduce((count, ticket) => count + ticket.quantity, 0);
    const listPriceAmounts =
      input.listPrice === undefined ? null : distributeListPrice(input.listPrice, ticketCount);

    // Resolve custom-question answers (and, when a list price is set, the
    // activity's currency) before anything is created: a bad answer fails here
    // rather than after a quote exists, and the two reads run in parallel.
    const [questionAnswers, currency] = await Promise.all([
      this.buildQuestionAnswers(input),
      listPriceAmounts ? this.resolveActivityCurrency(input.activityId) : Promise.resolve(""),
    ]);

    let seatIndex = 0;
    const tickets = input.tickets.flatMap((ticket) =>
      Array.from({ length: ticket.quantity }, () => {
        const seat: Record<string, unknown> = {
          resourceOptionId: ticket.resourceOptionId,
          reservationStatus: "CONFIRMED",
          refid: randomUUID(),
        };
        if (listPriceAmounts) {
          seat.price = { amount: listPriceAmounts[seatIndex]!, currency };
        }
        seatIndex += 1;
        return seat;
      }),
    );

    const bookingQuote: Record<string, unknown> = {
      tickets,
      activityId: input.activityId,
      availabilityTimeId: input.availabilityTimeId,
      refid: randomUUID(),
      skipCustomerEmail: input.skipCustomerEmail ?? false,
      guest: {
        name: input.guest.name,
        email: input.guest.email ?? null,
        phone: input.guest.phone ?? null,
        optinMarketing: input.guest.optinMarketing ?? false,
        optinSms: input.guest.optinSms ?? false,
        postalCode: input.guest.postalCode ?? null,
        country: input.guest.country ?? null,
      },
    };
    if (input.operatorNotes) {
      bookingQuote.operatorNotes = input.operatorNotes;
    }
    if (questionAnswers) {
      bookingQuote.questionAnswers = questionAnswers;
    }

    // Attaching to an existing order is a different backend path: a brand-new
    // quote always mints a brand-new order, so `createOrderFromQuote` can never
    // add to one. Route through the amendment path instead.
    if (input.parentOrderId) {
      return this.createViaAmend(input, bookingQuote);
    }

    const quoteInput: Record<string, unknown> = { bookingQuotes: [bookingQuote] };
    if (input.resellerId) {
      // The order minted from this quote inherits the channel snapshot, so the
      // created booking reads back with a matching `resellerId`.
      quoteInput.channelId = input.resellerId;
    }
    const promoCode = resolvePromoCode(input);
    if (promoCode) {
      // The gateway validates and prices the code; we mint a fresh refid per
      // code and always send it enabled.
      quoteInput.promoCodes = [{ code: promoCode, refid: randomUUID(), isEnabled: true }];
    }

    // Step 1 — create the quote.
    const quoteBody: GraphQLBody<CreateQuoteV2Response> =
      await this.client.request<CreateQuoteV2Response>(SALES_ENDPOINT, CREATE_QUOTE_V2_MUTATION, {
        input: { quoteInput },
      });
    const quoteResult = quoteBody.data?.createQuoteV2;
    if ((quoteResult?.errors && quoteResult.errors.length > 0) || !quoteResult?.quote?.id) {
      throw new Error("Failed to create quote");
    }
    const quoteId = quoteResult.quote.id;

    // Step 2 — create the order from the quote.
    const orderBody: GraphQLBody<CreateOrderFromQuoteResponse> =
      await this.client.request<CreateOrderFromQuoteResponse>(
        SALES_ENDPOINT,
        CREATE_ORDER_FROM_QUOTE_MUTATION,
        { input: { quoteId } },
      );
    const orderResult = orderBody.data?.createOrderFromQuote;
    if (orderResult?.errors && orderResult.errors.length > 0) {
      throw new Error("Failed to create order from quote");
    }
    const order = orderResult?.order;
    const sale = order?.sales?.[0];
    if (!order || !sale) {
      throw new Error("Order created but no sales found");
    }

    const created: CreatedBooking = {
      orderId: order.id,
      bookingId: sale.id,
      displayId: sale.displayId,
      balanceAmount: sale.balance?.total?.amount ?? "0.00",
      balanceCurrency: sale.balance?.total?.currency ?? "USD",
      balanceFormatted: sale.balance?.total?.formatted ?? "$0.00",
    };

    // Step 3 — optionally mark the booking paid.
    if (input.markAsPaid) {
      created.transactionId = await this.markCreatedBookingPaid(created, input);
    }

    return created;
  }

  /**
   * Adds a new booking to an **existing** order (`input.parentOrderId`) via the
   * amendment path — the same three-mutation chain the add-on flow uses:
   * `createQuoteFromOrder` (seeds a quote already bound to the order) →
   * `updateQuoteV2` (adds the new booking to that quote, in the sparse input
   * shape) → `amendOrder` (applies the quote to the order). `createOrderFromQuote`
   * is deliberately **not** called here: it always mints a fresh order, so it can
   * never attach to one.
   *
   * The amended order holds every pre-existing booking plus the new one, so the
   * new booking is located by the client-generated `refid` carried through on the
   * quote (never by list position — that is only safe on the new-order path where
   * there is a single sale).
   */
  private async createViaAmend(
    input: CreateBookingInput,
    bookingQuote: Record<string, unknown>,
  ): Promise<CreatedBooking> {
    const normalizedOrderId = normalizeBookingId(input.parentOrderId!);
    const bookingRefid = bookingQuote.refid as string;

    // The sparse booking input drops the booking- and ticket-level
    // reservationStatus defaults the strict input applies, so stamp CONFIRMED
    // explicitly at both levels.
    bookingQuote.reservationStatus = RESERVATION_STATUS_CONFIRMED;
    for (const ticket of bookingQuote.tickets as Array<Record<string, unknown>>) {
      ticket.reservationStatus = RESERVATION_STATUS_CONFIRMED;
    }

    // Step 1 — seed an amendment quote bound to the order.
    const { quoteId } = await this.createQuoteFromOrderOrThrow(normalizedOrderId);
    // Step 2 — add the new booking to that quote (sparse shape).
    await this.updateQuoteOrThrow(quoteId, { bookingQuotes: [bookingQuote] });
    // Step 3 — apply the quote to the existing order.
    const order = await this.amendOrderOrThrow(quoteId, normalizedOrderId);

    // Select our booking by the refid we generated. A missing match means the
    // amend did not add it — hard-fail rather than fall back to a wrong sale.
    const newBooking = order.sales.find(
      (sale) => sale.__typename === BOOKING_TYPENAME && sale.refid === bookingRefid,
    );
    if (!newBooking?.id) {
      throw new Error(ERROR_AMEND_NO_MATCHING_BOOKING);
    }

    const created: CreatedBooking = {
      orderId: order.id,
      bookingId: newBooking.id,
      displayId: newBooking.displayId ?? "",
      balanceAmount: newBooking.balance?.total?.amount ?? "0.00",
      balanceCurrency: newBooking.balance?.total?.currency ?? "USD",
      balanceFormatted: newBooking.balance?.total?.formatted ?? "$0.00",
    };

    // Mark the new booking paid using its own balance (not the order total,
    // which now includes the pre-existing bookings).
    if (input.markAsPaid) {
      created.transactionId = await this.markCreatedBookingPaid(created, input);
    }

    return created;
  }

  /**
   * Resolves the input's custom-question answers into the quote's
   * `questionAnswers` payload (each tagged with a fresh `refid`), or `null` when
   * none were supplied. Fetches the activity's custom questions to validate
   * against; throws on the first unmatched/ambiguous/invalid answer. When
   * `acceptAllCustomQuestionIds` is set the fetch is skipped if every answer is
   * given by id (a by-name answer still needs the list to resolve).
   */
  private async buildQuestionAnswers(
    input: CreateBookingInput,
  ): Promise<Array<Record<string, unknown>> | null> {
    const answers = input.customQuestionAnswers ?? [];
    const requireRequired = input.requireRequiredQuestions ?? false;
    const acceptAllIds = input.acceptAllCustomQuestionIds ?? false;
    // Nothing to resolve and no required-coverage check to enforce — skip the
    // questions fetch entirely.
    if (answers.length === 0 && !requireRequired) {
      return null;
    }
    // When accepting all ids and not enforcing required-question coverage, the
    // activity's questions are only needed to resolve by-name answers — every
    // by-id answer is accepted as-is. Skip the fetch when no answer needs it.
    const needsQuestions =
      !acceptAllIds ||
      requireRequired ||
      answers.some((answer) => !isCustomQuestionId(answer.questionIdOrText));
    const questions = needsQuestions
      ? await this.deps.productService.getCustomQuestions(input.activityId)
      : [];
    const resolved = resolveCustomQuestionAnswers(answers, questions, {
      requireRequired,
      acceptAllIds,
    });
    if (resolved.length === 0) {
      return null;
    }
    return resolved.map((answer) => ({
      ...answer,
      refid: randomUUID(),
    }));
  }

  private async markCreatedBookingPaid(
    booking: CreatedBooking,
    input: CreateBookingInput,
  ): Promise<string> {
    const parsedPartial = input.markAsPaidAmount ? parseFloat(input.markAsPaidAmount) : NaN;
    const amount =
      !Number.isNaN(parsedPartial) && parsedPartial > 0
        ? parsedPartial.toFixed(2)
        : booking.balanceAmount;

    const body: GraphQLBody<ApplyPaymentToOrderResponse> =
      await this.client.request<ApplyPaymentToOrderResponse>(
        SALES_ENDPOINT,
        APPLY_PAYMENT_TO_ORDER_MUTATION,
        {
          input: {
            amount: { amount, currency: booking.balanceCurrency },
            orderId: booking.orderId,
            paymentSourceId: "custom/other",
            idempotencyKey: input.idempotencyKey,
            customerMessage: "Marked as paid",
            scopedTo: [booking.bookingId],
          },
        },
      );

    const result = body.data?.applyPaymentToOrder;
    if ((result?.errors && result.errors.length > 0) || !result?.transactionId) {
      throw new Error("Failed to mark booking as paid");
    }
    return result.transactionId;
  }

  /**
   * Validates `resellerId` against the account's reseller channels and their
   * agents. A `null`/`undefined`/empty id is a no-op (a direct booking). An
   * unknown id throws before any quote is created; a known channel id (`chn_…`)
   * or agent id (`chnag_…`) passes.
   */
  private async validateResellerId(resellerId?: string | null): Promise<void> {
    if (!resellerId) {
      return;
    }
    const channels = await this.deps.resellerService.getAllChannels();
    const validIds = new Set<string>();
    for (const channel of channels) {
      validIds.add(channel.id);
      for (const agent of channel.agents) {
        validIds.add(agent.id);
      }
    }
    if (!validIds.has(resellerId)) {
      throw new InvalidInputError(
        `resellerId '${resellerId}' is not a known reseller channel or agent`,
        { field: "resellerId", code: CODE_UNKNOWN_RESELLER },
      );
    }
  }

  /**
   * Resolves an activity's ISO currency via the product service, falling back to
   * {@link DEFAULT_CURRENCY} when the activity (or its currency) can't be found.
   */
  private async resolveActivityCurrency(activityId: string): Promise<string> {
    const products = await this.deps.productService.getAllProducts();
    const match = products.find((product) => product.productId === activityId);
    return match?.currency || DEFAULT_CURRENCY;
  }

  /** Finds the parent item id of an add-on by matching its option id. */
  private async resolveParentItemId(addonOptionId: string): Promise<string> {
    const products = await this.deps.productService.getAllProducts();
    const matched = products.find(
      (product) =>
        product.type === ADD_ON_PRODUCT_TYPE &&
        product.tickets.some((ticket) => ticket.id === addonOptionId),
    );
    if (!matched) {
      throw new Error("Add-on not found for the provided addonOptionId");
    }
    return matched.productId;
  }

  /**
   * Validates {@link makePayment} input, throwing {@link InvalidInputError}
   * before any network call. Exposed so a caller can pre-flight a dry-run
   * without executing the charge; `makePayment` runs it internally.
   */
  validateMakePaymentInput(input: MakePaymentInput): void {
    if (
      !input.paymentSourceId ||
      (!input.paymentSourceId.startsWith(PAYMENT_SOURCE_PREFIX) &&
        !ALLOWED_PAYMENT_SOURCE_IDS.includes(input.paymentSourceId))
    ) {
      throw new InvalidInputError(
        "paymentSourceId is required and must start with 'ps_' or be one of " +
          "'cash/cash', 'custom/other', 'custom/voucher'",
        { field: "paymentSourceId", code: CODE_INVALID_PAYMENT_SOURCE },
      );
    }
    assertAmount(input.amount);
    assertCurrency(input.currency);
    assertIdempotencyKey(input.idempotencyKey);
    assertBookingId(input.bookingId);
  }

  /**
   * Validates {@link refund} input, throwing {@link InvalidInputError} before any
   * network call. Exposed for dry-run pre-flight; `refund` runs it internally.
   */
  validateRefundInput(input: RefundInput): void {
    if (!input.paymentId || !input.paymentId.startsWith(PAYMENT_ID_PREFIX)) {
      throw new InvalidInputError("paymentId is required and must start with 'pmt_'", {
        field: "paymentId",
        code: CODE_INVALID_PAYMENT_ID,
      });
    }
    assertAmount(input.amount);
    assertCurrency(input.currency);
    assertIdempotencyKey(input.idempotencyKey);
    assertBookingId(input.bookingId);
  }

  /**
   * Validates {@link create} input, throwing {@link InvalidInputError} before any
   * network call. Exposed for dry-run pre-flight; `create` runs it internally.
   * Does not perform the reseller-channel membership check (that needs a network
   * read) — `create` does that separately.
   */
  validateCreateInput(input: CreateBookingInput): void {
    assertValidCreateInput(input);
  }

  private async fetchPaginated(
    query: string,
    baseParams: {
      startDateTime?: string;
      endDateTime?: string;
      timeslotId?: string;
      searchBy?: BookingTimeRangeSearch["searchBy"];
      productId?: string;
      email?: string;
      searchString?: string;
    },
    includeGuests: boolean,
    includePriceBreakdown: boolean,
    includeAddons = false,
  ): Promise<Booking[]> {
    const bookings: Booking[] = [];
    let after: string | null = null;

    for (;;) {
      const body: GraphQLBody<BookingsResponse> =
        await this.client.request<BookingsResponse>(
          SALES_ENDPOINT,
          query,
          buildBookingsVariables({ ...baseParams, pageSize: this.pageSize, after }),
        );

      const sales = body.data?.sales;
      for (const edge of sales?.edges ?? []) {
        // A purchase-date search returns every sale type in the range, which
        // includes SoldItem (`SI-…`) nodes; skip them so they do not become
        // empty bookings.
        if (!isBookingSaleNode(edge.node)) {
          continue;
        }
        bookings.push(
          fromBookingNode(edge.node, includeGuests, includePriceBreakdown, includeAddons),
        );
      }

      const pageInfo = sales?.pageInfo;
      if (pageInfo?.hasNextPage && pageInfo.endCursor) {
        after = pageInfo.endCursor;
      } else {
        break;
      }
    }

    return bookings;
  }
}

function assertAmount(amount: string): void {
  if (!amount || Number.isNaN(Number(amount))) {
    throw new InvalidInputError("amount is required and must be a valid number", {
      field: "amount",
      code: CODE_INVALID_AMOUNT,
    });
  }
}

function assertCurrency(currency: string): void {
  if (!currency || !CURRENCY_CODE_REGEX.test(currency)) {
    throw new InvalidInputError("currency is required and must be a 3-letter uppercase code", {
      field: "currency",
      code: CODE_INVALID_CURRENCY,
    });
  }
}

function assertIdempotencyKey(idempotencyKey: string): void {
  if (!idempotencyKey) {
    throw new InvalidInputError("idempotencyKey is required", {
      field: "idempotencyKey",
      code: CODE_IDEMPOTENCY_REQUIRED,
    });
  }
}

/** Throws unless `bookingId` is a valid booking db id (`b_…`) or display id (`B-…`). */
function assertBookingId(bookingId: string): void {
  if (!(BOOKING_DB_ID_REGEX.test(bookingId) || BOOKING_DISPLAY_ID_REGEX.test(bookingId))) {
    throw new InvalidInputError(ERROR_INVALID_BOOKING_ID, {
      field: "bookingId",
      code: CODE_INVALID_BOOKING_ID,
    });
  }
}

/**
 * Normalizes/validates the optional `searchBy`. Returns the resolved value
 * (defaulting to purchase date); throws {@link InvalidInputError} for an
 * unknown enum value.
 */
function assertSearchBy(
  searchBy: BookingTimeRangeSearch["searchBy"],
): NonNullable<BookingTimeRangeSearch["searchBy"]> {
  if (searchBy === undefined) {
    return SEARCH_BY_PURCHASE_DATE;
  }
  if (searchBy !== SEARCH_BY_PURCHASE_DATE && searchBy !== SEARCH_BY_ACTIVITY_DATE) {
    throw new InvalidInputError(
      `searchBy must be "${SEARCH_BY_PURCHASE_DATE}" or "${SEARCH_BY_ACTIVITY_DATE}"`,
      { field: "searchBy", code: CODE_INVALID_SEARCH_BY },
    );
  }
  return searchBy;
}

/** Throws unless `customStatus` is a non-empty (non-whitespace) string. */
function assertCustomStatus(customStatus: string): void {
  if (typeof customStatus !== "string" || customStatus.trim().length === 0) {
    throw new Error(ERROR_CUSTOM_STATUS_REQUIRED);
  }
}

/** Throws unless `value` is a non-empty (non-whitespace) string, naming `field`. */
function assertNonEmptyString(value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${field} is required and must be a non-empty string`);
  }
}

/** Throws unless `orderId` is a valid order db id (`o_…`) or display id (`O-…`). */
function assertOrderId(orderId: string): void {
  if (!(ORDER_DB_ID_REGEX.test(orderId) || ORDER_DISPLAY_ID_REGEX.test(orderId))) {
    throw new InvalidInputError(ERROR_INVALID_ORDER_ID, {
      field: "orderId",
      code: CODE_INVALID_ORDER_ID,
    });
  }
}

/** Throws {@link InvalidInputError} `MISSING_REQUIRED_FIELD` naming `field`. */
function missingRequired(message: string, field: string): InvalidInputError {
  return new InvalidInputError(message, { field, code: CODE_MISSING_REQUIRED });
}

/**
 * Validates a new booking's guest contact fields. `name` is required; `email`,
 * `phone`, and `country`, when present and non-empty, must match their formats.
 */
function assertValidGuest(guest: CreateBookingInput["guest"]): void {
  if (!guest || !guest.name) {
    throw missingRequired("guest name is required", "guest.name");
  }
  if (guest.email && !GUEST_EMAIL_REGEX.test(guest.email)) {
    throw new InvalidInputError("guest email is invalid", {
      field: "guest.email",
      code: CODE_INVALID_EMAIL,
    });
  }
  if (guest.phone && !GUEST_PHONE_REGEX.test(guest.phone)) {
    throw new InvalidInputError("guest phone is invalid", {
      field: "guest.phone",
      code: CODE_INVALID_PHONE,
    });
  }
  if (guest.country && !GUEST_COUNTRY_REGEX.test(guest.country)) {
    throw new InvalidInputError("guest country must be a 2-letter country code", {
      field: "guest.country",
      code: CODE_INVALID_COUNTRY,
    });
  }
}

function assertValidCreateInput(input: CreateBookingInput): void {
  if (!input.activityId) throw missingRequired("activityId is required", "activityId");
  if (!input.availabilityTimeId) {
    throw missingRequired("availabilityTimeId is required", "availabilityTimeId");
  }
  if (!input.tickets || input.tickets.length === 0) {
    throw missingRequired("at least one ticket is required", "tickets");
  }
  if (input.tickets.some((ticket) => !ticket.resourceOptionId || !(ticket.quantity > 0))) {
    throw new InvalidInputError(
      "each ticket requires a resourceOptionId and a positive quantity",
      { field: "tickets", code: CODE_MISSING_REQUIRED },
    );
  }
  assertValidGuest(input.guest);
  if (input.markAsPaid && !input.idempotencyKey) {
    throw new InvalidInputError("idempotencyKey is required when markAsPaid is set", {
      field: "idempotencyKey",
      code: CODE_IDEMPOTENCY_REQUIRED,
    });
  }
  if (input.parentOrderId) {
    assertOrderId(input.parentOrderId);
    if (resolvePromoCode(input)) {
      throw new InvalidInputError(ERROR_PROMO_CODE_WITH_PARENT_ORDER, {
        field: "promoCode",
        code: CODE_PROMO_WITH_PARENT_ORDER,
      });
    }
    if (input.resellerId) {
      throw new InvalidInputError(ERROR_RESELLER_WITH_PARENT_ORDER, {
        field: "resellerId",
        code: CODE_RESELLER_WITH_PARENT_ORDER,
      });
    }
  }
}

/**
 * Returns the booking's promo code trimmed of surrounding whitespace, or `""`
 * when none was supplied (`null`/`undefined`/empty/whitespace-only). A non-empty
 * result is applied to the `createQuoteV2` quote.
 */
function resolvePromoCode(input: CreateBookingInput): string {
  return (input.promoCode ?? "").trim();
}

function parseQuantity(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }
  const str = String(value).trim();
  if (!/^\d+$/.test(str)) {
    return null;
  }
  const num = parseInt(str, 10);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return num;
}

/**
 * Builds the `bookingQuotes` cancellation payload for `updateQuoteV2`. Selects
 * up to `quantity` options across the booking where the item and the option are
 * both still `CONFIRMED` and `optionId === addonOptionId`, grouped by booking
 * item. Each selected option becomes a CANCELED itemOptions entry (by its
 * `optionRefid`); the parent add-on is marked CANCELED only when every one of
 * its options ends up canceled.
 */
function buildCancellation(
  items: AddonItem[],
  addonOptionId: string,
  quantity: number,
): { bookingQuotes: Array<Record<string, unknown>>; canceledCount: number } {
  let budget = quantity;
  // bookingQuoteRefid -> (itemRefid -> { item, canceledOptionRefids })
  const byBookingQuote = new Map<
    string,
    Map<string, { item: AddonItem; canceledOptionRefids: string[] }>
  >();

  for (const item of items) {
    if (budget <= 0) break;
    for (const opt of item.addonItemOptions) {
      if (budget <= 0) break;
      // Only cancel options that are themselves still confirmed — an item can
      // hold a mix of already-canceled and confirmed options for the same
      // optionId, and we must skip the canceled ones.
      if (
        opt.itemReservationStatus !== RESERVATION_STATUS_CONFIRMED ||
        opt.optionReservationStatus !== RESERVATION_STATUS_CONFIRMED ||
        opt.optionId !== addonOptionId
      ) {
        continue;
      }

      let itemMap = byBookingQuote.get(item.bookingQuoteRefid);
      if (!itemMap) {
        itemMap = new Map();
        byBookingQuote.set(item.bookingQuoteRefid, itemMap);
      }
      let entry = itemMap.get(opt.itemRefid);
      if (!entry) {
        entry = { item, canceledOptionRefids: [] };
        itemMap.set(opt.itemRefid, entry);
      }
      entry.canceledOptionRefids.push(opt.optionRefid);
      budget -= 1;
    }
  }

  const canceledCount = quantity - budget;

  const bookingQuotes = Array.from(byBookingQuote.entries()).map(
    ([bookingQuoteRefid, itemMap]) => ({
      refid: bookingQuoteRefid,
      addons: Array.from(itemMap.entries()).map(
        ([itemRefid, { item, canceledOptionRefids }]) => {
          const canceledSet = new Set(canceledOptionRefids);
          const itemOptions = canceledOptionRefids.map((refid) => ({
            reservationStatus: ADDON_OPTION_STATUS_CANCELED,
            refid,
          }));

          // Mark the add-on canceled only if every option ends up canceled.
          const allCanceled = item.addonItemOptions.every(
            (o) =>
              o.optionReservationStatus === ADDON_OPTION_STATUS_CANCELED ||
              canceledSet.has(o.optionRefid),
          );

          const addon: Record<string, unknown> = { itemOptions, refid: itemRefid };
          if (allCanceled) {
            addon.reservationStatus = ADDON_OPTION_STATUS_CANCELED;
          }
          return addon;
        },
      ),
    }),
  );

  return { bookingQuotes, canceledCount };
}
