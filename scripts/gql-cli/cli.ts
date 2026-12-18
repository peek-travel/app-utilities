/**
 * Command-line harness for exercising the Peek access-service calls against a
 * live gateway. It is a **developer test tool**, not part of the published
 * package — it lives outside `src/` and is never bundled.
 *
 * Auth model (see the folder README): the gateway only checks two headers,
 * `pk-api-key` (the gateway key) and `X-Peek-Auth: Bearer <token>`. All config —
 * gateway key, app id, base url, and the bearer token — lives in a gitignored
 * `.env`. The token changes/expires; when `PEEK_AUTH_TOKEN` is unset the harness
 * prompts for it (hidden input) at call time. Because the token is supplied
 * directly, this harness skips the JWT-minting machinery in `PeekAccessService`
 * and builds the internal `GraphQLClient` itself, then wires the real resource
 * services onto it — so it exercises the exact same service + converter code a
 * consumer would.
 *
 * Usage:
 *   run.sh <functionName> [param1] [param2] ...
 *   run.sh help
 *   run.sh help <functionName>
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { GraphQLClient } from "../../src/internal/peek/graphql-client.js";
import { resolveBaseApiUrl, requireNonEmpty } from "../../src/access-service-config.js";
import {
  V2_EXTENDABLE_SLUG,
  peekApiEndpoints,
} from "../../src/internal/peek/gateway-endpoints.js";
import {
  AccountUserService,
  AvailabilityService,
  BookingService,
  CustomQuestionService,
  DailyNoteService,
  MembershipService,
  PricingService,
  ProductService,
  PromoCodeService,
  ResellerService,
  ResourcePoolService,
  ReviewService,
  SeatmapService,
  StandaloneAddOnSalesService,
  TimeslotService,
  noopLogger,
  type Logger,
} from "../../src/index.js";
import type {
  AddAddonInput,
  AvailabilityTimesQuery,
  BookingReadOptions,
  BookingTimeRangeSearch,
  ClearOverridesInput,
  CreateBookingInput,
  CreateEngineInput,
  CreatePromoCodeInput,
  GuideAssignment,
  MakePaymentInput,
  MembershipPurchaseInput,
  NoteMode,
  RefundInput,
  ResourcePoolMode,
  SeatmapBlockAssignment,
  StandaloneAddOnTimeRangeSearch,
  SetMetaDataAttachmentInput,
  SetMetaDataGuestInput,
  TimeslotFilter,
  UpdateEngineInput,
  UpsertOverridesInput,
} from "../../src/index.js";

/** Gateway default when `.env` sets no `PEEK_BASE_URL`/`PEEK_API_URL`. */
const DEFAULT_BASE_URL = "https://apps.peekapis.com/backoffice-gql";

// ─── Auth token resolution ───────────────────────────────────────────────────

/**
 * Reads a secret from the terminal without echoing it. Falls back to reading a
 * piped line when stdin is not a TTY (`echo "$TOKEN" | run.sh …`).
 */
function promptSecret(label: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    return new Promise((resolve, reject) => {
      let data = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => (data += chunk.toString()));
      stdin.on("end", () => resolve(data.trim()));
      stdin.on("error", reject);
    });
  }
  return new Promise((resolve, reject) => {
    stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk: Buffer | string): void => {
      for (const ch of chunk.toString()) {
        const code = ch.charCodeAt(0);
        // Enter (LF/CR) or Ctrl-D (EOT) ends input.
        if (code === 10 || code === 13 || code === 4) {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (code === 3) {
          // Ctrl-C aborts.
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          reject(new Error("Aborted."));
          return;
        }
        if (code === 127 || code === 8) {
          // Backspace / delete.
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/**
 * Resolves the `X-Peek-Auth` bearer token: `PEEK_AUTH_TOKEN` from `.env`/env if
 * set, otherwise prompts for it. Prompting happens only at call time, so `help`
 * and arg errors never ask for a token.
 */
async function resolveAuthToken(): Promise<string> {
  const fromEnv = process.env.PEEK_AUTH_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const entered = (await promptSecret("X-Peek-Auth token: ")).trim();
  if (!entered) {
    throw new Error(
      "No auth token. Set PEEK_AUTH_TOKEN in .env or enter it when prompted.",
    );
  }
  return entered;
}

// ─── .env loading (no dependency) ────────────────────────────────────────────

/**
 * Reads simple `KEY=VALUE` lines from `.env` in the working directory and fills
 * any keys not already present in `process.env` (real env wins). Missing file is
 * fine — the harness just relies on the ambient environment then.
 */
function loadDotEnv(): void {
  let raw: string;
  try {
    raw = readFileSync(join(process.cwd(), ".env"), "utf8");
  } catch {
    return;
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

// ─── Service context ─────────────────────────────────────────────────────────

interface Ctx {
  products: ProductService;
  accountUsers: AccountUserService;
  resourcePools: ResourcePoolService;
  timeslots: TimeslotService;
  resellers: ResellerService;
  promoCodes: PromoCodeService;
  pricing: PricingService;
  dailyNotes: DailyNoteService;
  availability: AvailabilityService;
  memberships: MembershipService;
  bookings: BookingService;
  reviews: ReviewService;
  customQuestions: CustomQuestionService;
  seatmaps: SeatmapService;
  standaloneAddOnSales: StandaloneAddOnSalesService;
}

/** Builds the internal client with the pasted token, then wires every service. */
function buildContext(authToken: string): Ctx {
  const apiUrl = process.env.PEEK_API_URL || undefined;
  const gatewayKey = process.env.PEEK_GATEWAY_KEY || undefined;
  const appId = process.env.PEEK_APP_ID || undefined;
  const baseUrl = process.env.PEEK_BASE_URL || DEFAULT_BASE_URL;
  const fullCustomerAccess = /^(1|true|yes)$/i.test(
    process.env.PEEK_FULL_CUSTOMER_ACCESS ?? "",
  );
  const integrator = process.env.PEEK_INTEGRATOR || undefined;

  // Mirror PeekAccessService's constructor guards: without an `apiUrl` the legacy
  // v1 gateway needs both `appId` (the URL path segment) and `gatewayKey` (the
  // `pk-api-key` header). Fail fast with a clear message instead of silently
  // building a `…/undefined/sales` URL (or dropping the key) and getting an
  // opaque gateway error.
  if (!apiUrl) {
    requireNonEmpty(appId ?? "", "PEEK_APP_ID", "gql-cli");
    requireNonEmpty(gatewayKey ?? "", "PEEK_GATEWAY_KEY", "gql-cli");
  }

  const logger: Logger = process.env.PEEK_DEBUG
    ? {
        info: (m, c) => console.error(`[info] ${m}`, c ?? ""),
        warn: (m, c) => console.error(`[warn] ${m}`, c ?? ""),
        error: (m, c) => console.error(`[error] ${m}`, c ?? ""),
      }
    : noopLogger;

  // Mirror PeekAccessService's URL model: an `apiUrl` is the base directly (its
  // own routing slug stripped back off) and routes through the registry slug;
  // otherwise the base is `baseUrl/appId` on the legacy v1 gateway (no slug).
  const useRegistrySlug = !!apiUrl;
  const baseApiUrl = apiUrl
    ? resolveBaseApiUrl(apiUrl, V2_EXTENDABLE_SLUG, "gql-cli")
    : `${baseUrl}/${appId}`;
  const client = new GraphQLClient({
    baseApiUrl,
    endpoints: peekApiEndpoints(useRegistrySlug),
    gatewayKey,
    getToken: () => authToken,
    retryDelaysMs: [1000, 2000, 4000],
    logger,
    fetchFn: fetch,
  });

  const products = new ProductService(client);
  const accountUsers = new AccountUserService(client);
  const resourcePools = new ResourcePoolService(client);
  const resellers = new ResellerService(client);
  const accessOptions = { fullCustomerAccess };
  return {
    products,
    accountUsers,
    resourcePools,
    timeslots: new TimeslotService(client, {
      resourcePoolService: resourcePools,
      accountUserService: accountUsers,
    }),
    resellers,
    promoCodes: new PromoCodeService(client),
    pricing: new PricingService(client),
    dailyNotes: new DailyNoteService(client),
    availability: new AvailabilityService(client),
    memberships: new MembershipService(client),
    bookings: new BookingService(client, { productService: products, resellerService: resellers }, { accessOptions, integrator }),
    reviews: new ReviewService(client, accessOptions),
    customQuestions: new CustomQuestionService(client),
    seatmaps: new SeatmapService(client, accessOptions),
    standaloneAddOnSales: new StandaloneAddOnSalesService(client, fullCustomerAccess),
  };
}

// ─── Function registry ───────────────────────────────────────────────────────

type ParamKind = "string" | "number" | "boolean" | "json";

interface ParamSpec {
  name: string;
  kind: ParamKind;
  required: boolean;
  desc: string;
}

interface FnSpec {
  name: string;
  group: string;
  desc: string;
  /** `true` for calls blocked unless PEEK_FULL_CUSTOMER_ACCESS is on. */
  pii?: boolean;
  params: ParamSpec[];
  run: (ctx: Ctx, args: unknown[]) => Promise<unknown>;
}

const p = (
  name: string,
  kind: ParamKind,
  desc: string,
  required = true,
): ParamSpec => ({ name, kind, required, desc });

const REGISTRY: FnSpec[] = [
  // ── products ──
  { name: "getAllProducts", group: "products", desc: "Activities + add-ons, flat list.", params: [], run: (c) => c.products.getAllProducts() },
  { name: "getAllActivities", group: "products", desc: "ACTIVITY-typed products only.", params: [], run: (c) => c.products.getAllActivities() },
  { name: "getAllRentals", group: "products", desc: "RENTAL-typed products only.", params: [], run: (c) => c.products.getAllRentals() },
  { name: "getAllAddons", group: "products", desc: "Add-on products only.", params: [], run: (c) => c.products.getAllAddons() },
  { name: "getCustomQuestions", group: "products", desc: "An activity's custom questions.", params: [p("productId", "string", "Activity id")], run: (c, [id]) => c.products.getCustomQuestions(id as string) },

  // ── account users ──
  { name: "getAllAccountUsers", group: "account-users", desc: "All active account users.", params: [], run: (c) => c.accountUsers.getAll() },
  { name: "getAccountUserById", group: "account-users", desc: "One active account user by id.", params: [p("userId", "string", "Account user id")], run: (c, [id]) => c.accountUsers.getById(id as string) },

  // ── resource pools ──
  { name: "getAllResourcePools", group: "resource-pools", desc: "All resource pools.", params: [p("mode", "string", 'Optional mode (e.g. "guide")', false)], run: (c, [mode]) => c.resourcePools.getAll(mode as ResourcePoolMode | undefined) },

  // ── timeslots ──
  { name: "getTimeslotsForDay", group: "timeslots", desc: "Timeslots for an activity on a date.", params: [p("productId", "string", "Activity id"), p("date", "string", "YYYY-MM-DD"), p("filter", "string", 'Optional: all|available|... (default all)', false)], run: (c, [id, date, filter]) => c.timeslots.getForDay(id as string, date as string, filter as TimeslotFilter | undefined) },
  { name: "getTimeslotById", group: "timeslots", desc: "One timeslot by id.", params: [p("timeslotId", "string", "Timeslot id")], run: (c, [id]) => c.timeslots.getById(id as string) },
  { name: "setTimeslotAvailability", group: "timeslots", desc: "Set a timeslot's availability status.", params: [p("timeslotId", "string", "Timeslot id"), p("status", "string", "New status")], run: (c, [id, s]) => c.timeslots.setAvailability(id as string, s as string) },
  { name: "setTimeslotNotes", group: "timeslots", desc: "Set a timeslot's manifest notes.", params: [p("timeslotId", "string", "Timeslot id"), p("manifestNotes", "string", "Notes text")], run: (c, [id, n]) => c.timeslots.setNotes(id as string, n as string) },
  { name: "assignTimeslotGuide", group: "timeslots", desc: "Assign/unassign guides across timeslots.", params: [p("assignment", "json", "GuideAssignment JSON")], run: (c, [a]) => c.timeslots.assignGuide(a as GuideAssignment) },

  // ── resellers ──
  { name: "getAllChannels", group: "resellers", desc: "All reseller channels + agents.", params: [p("agentsPerChannel", "number", "Optional page size for agents", false)], run: (c, [n]) => c.resellers.getAllChannels(n as number | undefined) },

  // ── promo codes ──
  { name: "getAllPromoCodes", group: "promo-codes", desc: "All promo codes.", params: [], run: (c) => c.promoCodes.getAll() },
  { name: "createPromoCode", group: "promo-codes", desc: "Create a promo code.", params: [p("input", "json", "CreatePromoCodeInput JSON")], run: (c, [i]) => c.promoCodes.create(i as CreatePromoCodeInput) },

  // ── pricing ──
  { name: "createPricingEngine", group: "pricing", desc: "Create a pricing engine.", params: [p("input", "json", "CreateEngineInput JSON")], run: (c, [i]) => c.pricing.createEngine(i as CreateEngineInput) },
  { name: "updatePricingEngine", group: "pricing", desc: "Update a pricing engine.", params: [p("input", "json", "UpdateEngineInput JSON")], run: (c, [i]) => c.pricing.updateEngine(i as UpdateEngineInput) },
  { name: "deletePricingEngine", group: "pricing", desc: "Delete a pricing engine.", params: [p("engineId", "string", "Engine id")], run: (c, [id]) => c.pricing.deleteEngine(id as string) },
  { name: "upsertPricingOverrides", group: "pricing", desc: "Upsert pricing overrides.", params: [p("input", "json", "UpsertOverridesInput JSON")], run: (c, [i]) => c.pricing.upsertOverrides(i as UpsertOverridesInput) },
  { name: "clearPricingOverrides", group: "pricing", desc: "Clear pricing overrides.", params: [p("input", "json", "ClearOverridesInput JSON")], run: (c, [i]) => c.pricing.clearOverrides(i as ClearOverridesInput) },

  // ── daily notes ──
  { name: "getDailyNoteToday", group: "daily-notes", desc: "Today's daily note.", params: [], run: (c) => c.dailyNotes.getToday() },
  { name: "updateDailyNote", group: "daily-notes", desc: "Set today's daily note.", params: [p("note", "string", "Note text")], run: (c, [n]) => c.dailyNotes.update(n as string) },

  // ── availability ──
  { name: "getAvailabilityTimes", group: "availability", desc: "Availability times for a query.", params: [p("query", "json", "AvailabilityTimesQuery JSON")], run: (c, [q]) => c.availability.getAvailabilityTimes(q as AvailabilityTimesQuery) },

  // ── memberships ──
  { name: "getAllMemberships", group: "memberships", desc: "All memberships.", params: [], run: (c) => c.memberships.getAll() },
  { name: "purchaseMembership", group: "memberships", desc: "Purchase a membership.", params: [p("input", "json", "MembershipPurchaseInput JSON")], run: (c, [i]) => c.memberships.purchase(i as MembershipPurchaseInput) },

  // ── bookings ──
  { name: "getBookingById", group: "bookings", desc: "One booking by id.", params: [p("bookingId", "string", "Booking id"), p("options", "json", "Optional BookingReadOptions JSON", false)], run: (c, [id, o]) => c.bookings.getById(id as string, o as BookingReadOptions | undefined) },
  { name: "searchBookingsByTimeRange", group: "bookings", desc: "Bookings within a time range.", params: [p("input", "json", "BookingTimeRangeSearch JSON")], run: (c, [i]) => c.bookings.searchByTimeRange(i as BookingTimeRangeSearch) },
  { name: "searchBookingsByTimeslot", group: "bookings", desc: "Bookings on a timeslot.", params: [p("timeslotId", "string", "Timeslot id"), p("options", "json", "Optional BookingReadOptions JSON", false)], run: (c, [id, o]) => c.bookings.searchByTimeslot(id as string, o as BookingReadOptions | undefined) },
  { name: "getBookingGuests", group: "bookings", desc: "Guests on a booking.", params: [p("bookingId", "string", "Booking id")], run: (c, [id]) => c.bookings.getGuests(id as string) },
  { name: "getBookingPaymentsOnFile", group: "bookings", desc: "Payments on file for a booking.", pii: true, params: [p("bookingId", "string", "Booking id")], run: (c, [id]) => c.bookings.getPaymentsOnFile(id as string) },
  { name: "appendBookingNote", group: "bookings", desc: "Append/replace a booking note.", params: [p("bookingId", "string", "Booking id"), p("note", "string", "Note text"), p("mode", "string", 'Optional: append|replace (default append)', false)], run: (c, [id, n, m]) => c.bookings.appendNote(id as string, n as string, m as NoteMode | undefined) },
  { name: "setBookingCheckinStatus", group: "bookings", desc: "Set a booking's check-in status.", params: [p("bookingId", "string", "Booking id"), p("checkedIn", "boolean", "true|false")], run: (c, [id, b]) => c.bookings.setCheckinStatus(id as string, b as boolean) },
  { name: "cancelBooking", group: "bookings", desc: "Cancel a booking.", params: [p("bookingId", "string", "Booking id"), p("notes", "string", "Optional cancel note", false)], run: (c, [id, n]) => c.bookings.cancel(id as string, n as string | undefined) },
  { name: "makeBookingPayment", group: "bookings", desc: "Take a payment on a booking.", pii: true, params: [p("input", "json", "MakePaymentInput JSON")], run: (c, [i]) => c.bookings.makePayment(i as MakePaymentInput) },
  { name: "refundBooking", group: "bookings", desc: "Refund a booking.", pii: true, params: [p("input", "json", "RefundInput JSON")], run: (c, [i]) => c.bookings.refund(i as RefundInput) },
  { name: "createBookingInvoiceLink", group: "bookings", desc: "Create an invoice link for a booking.", pii: true, params: [p("bookingId", "string", "Booking id")], run: (c, [id]) => c.bookings.createInvoiceLink(id as string) },
  { name: "listBookingAddons", group: "bookings", desc: "Add-ons available/attached on a booking.", params: [p("bookingId", "string", "Booking id")], run: (c, [id]) => c.bookings.listAddons(id as string) },
  { name: "getBookingAddonItems", group: "bookings", desc: "Detailed add-on items on a booking (pre-grouping: refids + reservation statuses).", params: [p("bookingId", "string", "Booking id")], run: (c, [id]) => c.bookings.getAddonItems(id as string) },
  { name: "addBookingAddon", group: "bookings", desc: "Add an add-on to a booking.", pii: true, params: [p("bookingId", "string", "Booking id"), p("input", "json", "AddAddonInput JSON")], run: (c, [id, i]) => c.bookings.addAddon(id as string, i as AddAddonInput) },
  { name: "removeBookingAddon", group: "bookings", desc: "Remove an add-on from a booking.", pii: true, params: [p("bookingId", "string", "Booking id"), p("input", "json", "AddAddonInput JSON")], run: (c, [id, i]) => c.bookings.removeAddon(id as string, i as AddAddonInput) },
  { name: "createBooking", group: "bookings", desc: "Create a booking.", params: [p("input", "json", "CreateBookingInput JSON")], run: (c, [i]) => c.bookings.create(i as CreateBookingInput) },
  { name: "validateCreateInput", group: "bookings", desc: "Validate create input only (no network); throws InvalidInputError.", params: [p("input", "json", "CreateBookingInput JSON")], run: (c, [i]) => { c.bookings.validateCreateInput(i as CreateBookingInput); return Promise.resolve("valid"); } },
  { name: "validateMakePaymentInput", group: "bookings", desc: "Validate make-payment input only (no network); throws InvalidInputError.", params: [p("input", "json", "MakePaymentInput JSON")], run: (c, [i]) => { c.bookings.validateMakePaymentInput(i as MakePaymentInput); return Promise.resolve("valid"); } },
  { name: "validateRefundInput", group: "bookings", desc: "Validate refund input only (no network); throws InvalidInputError.", params: [p("input", "json", "RefundInput JSON")], run: (c, [i]) => { c.bookings.validateRefundInput(i as RefundInput); return Promise.resolve("valid"); } },
  { name: "updateCustomStatus", group: "bookings", desc: "Set a booking's operator custom status.", params: [p("bookingId", "string", "Booking id"), p("customStatus", "string", "Non-empty status text")], run: (c, [id, s]) => c.bookings.updateCustomStatus(id as string, s as string) },
  { name: "getMetaData", group: "bookings", desc: "A booking's custom-field metadata (scoped by PEEK_INTEGRATOR).", params: [p("bookingId", "string", "Booking id")], run: (c, [id]) => c.bookings.getMetaData(id as string) },
  { name: "setMetaDataGuest", group: "bookings", desc: "Upsert the guest metadata field.", params: [p("bookingId", "string", "Booking id"), p("guests", "json", "SetMetaDataGuestInput[] JSON")], run: (c, [id, g]) => c.bookings.setMetaDataGuest(id as string, g as SetMetaDataGuestInput[]) },
  { name: "setMetaDataAttachment", group: "bookings", desc: "Upsert the attachment metadata field.", params: [p("bookingId", "string", "Booking id"), p("attachments", "json", "SetMetaDataAttachmentInput[] JSON")], run: (c, [id, a]) => c.bookings.setMetaDataAttachment(id as string, a as SetMetaDataAttachmentInput[]) },
  { name: "setMetaDataManifestUrl", group: "bookings", desc: "Upsert the manifest_url metadata field.", params: [p("bookingId", "string", "Booking id"), p("url", "string", "Manifest URL")], run: (c, [id, u]) => c.bookings.setMetaDataManifestUrl(id as string, u as string) },
  { name: "setMetaDataReservationId", group: "bookings", desc: "Upsert the reservation_id metadata field.", params: [p("bookingId", "string", "Booking id"), p("reservationId", "string", "Reservation id")], run: (c, [id, r]) => c.bookings.setMetaDataReservationId(id as string, r as string) },
  { name: "setMetaDataBookingStatus", group: "bookings", desc: "Upsert the booking_status metadata field.", params: [p("bookingId", "string", "Booking id"), p("status", "string", "Status text")], run: (c, [id, s]) => c.bookings.setMetaDataBookingStatus(id as string, s as string) },
  { name: "setMetaDataAssignedProduct", group: "bookings", desc: "Upsert the assigned_product metadata field.", params: [p("bookingId", "string", "Booking id"), p("productName", "string", "Product name")], run: (c, [id, n]) => c.bookings.setMetaDataAssignedProduct(id as string, n as string) },
  { name: "setMetaDataAssignedEmployee", group: "bookings", desc: "Upsert the assigned_employee metadata field.", params: [p("bookingId", "string", "Booking id"), p("employeeName", "string", "Employee name")], run: (c, [id, n]) => c.bookings.setMetaDataAssignedEmployee(id as string, n as string) },
  { name: "setMetaDataInsurancePurchased", group: "bookings", desc: "Upsert the insurance_purchased metadata field.", params: [p("bookingId", "string", "Booking id"), p("insurancePurchased", "boolean", "true|false")], run: (c, [id, b]) => c.bookings.setMetaDataInsurancePurchased(id as string, b as boolean) },

  // ── standalone add-on sales ──
  { name: "searchStandaloneAddOnSalesByTimeRange", group: "standalone-add-on-sales", desc: "Standalone retail/POS + add-on item (SI-) sales in a purchase-date range.", params: [p("input", "json", "StandaloneAddOnTimeRangeSearch JSON")], run: (c, [i]) => c.standaloneAddOnSales.searchByTimeRange(i as StandaloneAddOnTimeRangeSearch) },

  // ── reviews ──
  { name: "getReviews", group: "reviews", desc: "Reviews for an activity.", params: [p("productId", "string", "Activity id"), p("reviewCount", "number", "Optional page size", false), p("reviewOffset", "number", "Optional offset", false)], run: (c, [id, n, o]) => c.reviews.getReviews(id as string, n as number | undefined, o as number | undefined) },

  // ── custom questions ──
  { name: "getAllCustomQuestions", group: "custom-questions", desc: "All custom questions on the account.", params: [], run: (c) => c.customQuestions.getAll() },

  // ── seatmaps ──
  { name: "getSeatmapForProduct", group: "seatmaps", desc: "Seating maps configured on an activity.", params: [p("productId", "string", "Activity id")], run: (c, [id]) => c.seatmaps.getSeatmapForProduct(id as string) },
  { name: "getSeatmapIdsForProduct", group: "seatmaps", desc: "Id + name of every seating map on an activity (no layout).", params: [p("productId", "string", "Activity id")], run: (c, [id]) => c.seatmaps.getSeatmapIdsForProduct(id as string) },
  { name: "getSeatMapAssignments", group: "seatmaps", desc: "A product's seating maps with seat occupancy over a datetime range (guest names need PEEK_FULL_CUSTOMER_ACCESS).", params: [p("productId", "string", "Activity id"), p("rangeStart", "string", "Naive start, e.g. 2026-11-06T14:00:00"), p("rangeEnd", "string", "Naive end, e.g. 2026-11-06T16:00:00")], run: (c, [id, s, e]) => c.seatmaps.getSeatMapAssignments(id as string, s as string, e as string) },
  { name: "assignableBookings", group: "seatmaps", desc: "Confirmed bookings overlapping a range with their assignable tickets (guest names need PEEK_FULL_CUSTOMER_ACCESS).", params: [p("productId", "string", "Activity id"), p("rangeStart", "string", "Naive start, e.g. 2026-11-06T14:00:00"), p("rangeEnd", "string", "Naive end, e.g. 2026-11-06T15:00:00")], run: (c, [id, s, e]) => c.seatmaps.assignableBookings(id as string, s as string, e as string) },
  { name: "assignTicketsToSeats", group: "seatmaps", desc: "Bulk-assign tickets to seats. Returns SUCCESS/PARTIAL/FAILED.", params: [p("assignments", "json", 'SeatmapBlockAssignment[] JSON, e.g. [{"assignableId":"t_A1","blockId":"csb_A1"}]')], run: (c, [a]) => c.seatmaps.assignTicketsToSeats(a as SeatmapBlockAssignment[]) },
  { name: "deleteSeatAssignments", group: "seatmaps", desc: "Delete seat assignments by id (asa_…). Returns the deleted assignments.", params: [p("assignmentIds", "json", 'assignment id strings JSON, e.g. ["asa_9kQ2mNv","asa_7hL4pXw"]')], run: (c, [a]) => c.seatmaps.deleteSeatAssignments(a as string[]) },
];

const BY_NAME = new Map(REGISTRY.map((f) => [f.name, f]));

// ─── Arg coercion + help ─────────────────────────────────────────────────────

function coerce(fn: FnSpec, raw: string[]): unknown[] {
  const required = fn.params.filter((param) => param.required).length;
  if (raw.length < required) {
    throw new Error(
      `"${fn.name}" needs ${required} param(s); got ${raw.length}. See: help ${fn.name}`,
    );
  }
  return fn.params.map((param, i) => {
    if (i >= raw.length) return undefined;
    const value = raw[i]!;
    switch (param.kind) {
      case "string":
        return value;
      case "number": {
        const n = Number(value);
        if (Number.isNaN(n)) throw new Error(`Param "${param.name}" must be a number, got "${value}".`);
        return n;
      }
      case "boolean":
        if (/^(1|true|yes)$/i.test(value)) return true;
        if (/^(0|false|no)$/i.test(value)) return false;
        throw new Error(`Param "${param.name}" must be true|false, got "${value}".`);
      case "json":
        try {
          return JSON.parse(value);
        } catch {
          throw new Error(`Param "${param.name}" must be valid JSON.`);
        }
    }
  });
}

function signature(fn: FnSpec): string {
  const parts = fn.params.map((param) =>
    param.required ? `<${param.name}>` : `[${param.name}]`,
  );
  return [fn.name, ...parts].join(" ");
}

function printHelp(): void {
  console.log("Usage: run.sh <functionName> [params...]\n");
  console.log("       run.sh help                  list all functions");
  console.log("       run.sh help <functionName>   show a function's params\n");
  console.log("Config comes from .env (PEEK_AUTH_TOKEN, PEEK_GATEWAY_KEY, PEEK_APP_ID,");
  console.log("PEEK_BASE_URL or PEEK_API_URL). PEEK_FULL_CUSTOMER_ACCESS=1 enables");
  console.log("PII-gated calls (marked [PII]). If PEEK_AUTH_TOKEN is unset you are");
  console.log("prompted for the token at call time.\n");
  let group = "";
  for (const fn of REGISTRY) {
    if (fn.group !== group) {
      group = fn.group;
      console.log(`\n${group}`);
    }
    const tag = fn.pii ? " [PII]" : "";
    console.log(`  ${signature(fn).padEnd(52)} ${fn.desc}${tag}`);
  }
}

function printFnHelp(name: string): void {
  const fn = BY_NAME.get(name);
  if (!fn) {
    console.error(`Unknown function "${name}". Run: help`);
    process.exitCode = 1;
    return;
  }
  console.log(`${signature(fn)}\n`);
  console.log(`  ${fn.desc}${fn.pii ? "  [PII — needs PEEK_FULL_CUSTOMER_ACCESS=1]" : ""}\n`);
  if (fn.params.length === 0) {
    console.log("  No parameters.");
    return;
  }
  console.log("  Parameters:");
  for (const param of fn.params) {
    const req = param.required ? "required" : "optional";
    console.log(`    ${param.name} (${param.kind}, ${req}) — ${param.desc}`);
  }
}

/** Renders a thrown error into a readable, structured object. */
function describeError(err: unknown): unknown {
  if (err instanceof Error) {
    const out: Record<string, unknown> = { name: err.name, message: err.message };
    for (const key of ["operation", "statusCode", "url", "body", "graphqlErrors"]) {
      const value = (err as unknown as Record<string, unknown>)[key];
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  return err;
}

// ─── Entry ───────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  loadDotEnv();
  const argv = process.argv.slice(2);

  if (argv.length === 0 || argv[0] === "help") {
    if (argv[0] === "help" && argv[1]) printFnHelp(argv[1]);
    else printHelp();
    return;
  }

  const [fnName, ...rest] = argv;
  const fn = BY_NAME.get(fnName!);
  if (!fn) {
    console.error(`Unknown function "${fnName}". Run: help`);
    process.exitCode = 1;
    return;
  }

  // Coerce args first so bad input fails fast without prompting for a token.
  const args = coerce(fn, rest);
  const authToken = await resolveAuthToken();
  const ctx = buildContext(authToken);
  const result = await fn.run(ctx, args);
  console.log(JSON.stringify(result ?? null, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify(describeError(err), null, 2));
  process.exitCode = 1;
});
