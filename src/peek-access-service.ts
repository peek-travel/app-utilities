/**
 * Authenticated root entry point to the Peek backoffice GraphQL gateway.
 *
 * Configure one instance per install with everything needed to authenticate and
 * reach the gateway. The access service owns the shared, authenticated
 * transport (it mints and caches tokens on demand) and hands out per-resource
 * service objects — e.g. {@link PeekAccessService.getProductService} — that
 * carry the resource-specific business logic.
 */
import { AccountUserService } from "./internal/peek/account-users/account-user-service.js";
import { AvailabilityService } from "./internal/peek/availability/availability-service.js";
import { BookingService } from "./internal/peek/bookings/booking-service.js";
import { CustomQuestionService } from "./internal/peek/custom-questions/custom-question-service.js";
import { DailyNoteService } from "./internal/peek/daily-notes/daily-note-service.js";
import {
  createTokenManager,
  requireNonEmpty,
  resolveBaseApiUrl,
  DEFAULT_RETRY_DELAYS_MS,
  type BaseAccessServiceConfig,
} from "./access-service-config.js";
import {
  resolveAccessOptions,
  type ResolvedAccessOptions,
} from "./access-options.js";
import { GraphQLClient } from "./internal/peek/graphql-client.js";
import {
  mapPeekTokenUser,
  verifyPeekJwt,
  type RawPeekTokenUser,
} from "./internal/peek/peek-auth-token.js";
import { MembershipService } from "./internal/peek/memberships/membership-service.js";
import { ResellerService } from "./internal/peek/resellers/reseller-service.js";
import { ResourcePoolService } from "./internal/peek/resource-pools/resource-pool-service.js";
import { ReviewService } from "./internal/peek/reviews/review-service.js";
import { TimeslotService } from "./internal/peek/timeslots/timeslot-service.js";
import {
  ProductService,
  type ProductServiceOptions,
} from "./internal/peek/products/product-service.js";
import { PromoCodeService } from "./internal/peek/promo-codes/promo-code-service.js";
import { PricingService } from "./internal/peek/pricing/pricing-service.js";
import { SeatmapService } from "./internal/peek/seatmaps/seatmap-service.js";
import { StandaloneAddOnSalesService } from "./internal/peek/standalone-addon-sales/standalone-addon-sales-service.js";
import {
  V2_EXTENDABLE_SLUG,
  peekApiEndpoints,
} from "./internal/peek/gateway-endpoints.js";
import { noopLogger } from "./logger.js";
import type { PeekAuthTokenClaims } from "./models/peek/auth-token.js";
import type { AvailabilityTimesQuery } from "./models/peek/availability-time.js";
import type {
  BookingReadOptions,
  BookingTimeRangeSearch,
  CreateBookingInput,
  NoteMode,
} from "./models/peek/booking.js";
import type { MakePaymentInput, RefundInput } from "./models/peek/booking-payment.js";
import type { MembershipPurchaseInput } from "./models/peek/membership.js";
import type { CreatePromoCodeInput } from "./models/peek/promo-code.js";
import type {
  ClearOverridesInput,
  CreateEngineInput,
  UpdateEngineInput,
  UpsertOverridesInput,
} from "./models/peek/pricing.js";
import type { ResourcePoolMode } from "./models/peek/resource-pool.js";
import type { GuideAssignment, TimeslotFilter } from "./models/peek/timeslot.js";
import type { AddAddonInput } from "./internal/peek/bookings/booking-service.js";

/** Default backoffice GraphQL gateway base URL (v1). */
const DEFAULT_BASE_URL = "https://apps.peekapis.com/backoffice-gql";
/**
 * Registry **URL prefix** for `"v2"` — the host plus `installations-api` path,
 * **without** the app slug. It is NOT a complete `apiUrl`: a v2 `apiUrl` is this
 * prefix followed by the install's app slug, i.e.
 * `https://apps.peek.com/installations-api/<app-slug>` (the same shape the
 * install webhook's `api.url` has). A developer who lacks a webhook `apiUrl` can
 * build one from this prefix themselves; v2 never applies it automatically.
 */
const V2_FALLBACK_URL_PREFIX = "https://apps.peek.com/installations-api";
/**
 * Thrown from the constructor when `mode` is missing or not one of the valid
 * connection generations. Doubles as the migration note for installs that
 * relied on the previous (removed) optional default of `"v1"`.
 */
const ERROR_MODE_REQUIRED =
  'PeekAccessService: "mode" is required and must be "v1" or "v2". Existing ' +
  'installs used the previous default of "v1" — pass mode: "v1" for the fastest ' +
  'update. Note: "v1" is deprecated and will be removed; migrate to "v2" and ' +
  "pass the install webhook's apiUrl.";
/**
 * Thrown when `"v2"` mode is selected without an `apiUrl`. The registry
 * connection always needs the install's full URL — there is no silent default.
 */
const ERROR_V2_API_URL_REQUIRED =
  'PeekAccessService: mode "v2" requires an "apiUrl" — the per-install URL ' +
  "delivered on the install webhook (api.url) and persisted per install. If you " +
  "do not have one yet, append your app slug to the registry prefix and pass " +
  `that, e.g. "${V2_FALLBACK_URL_PREFIX}/<app-slug>" (the trailing app-slug ` +
  "segment is required — the prefix alone is not a valid apiUrl).";
interface RawPeekTokenPayload {
  sub: string;
  display_version: string;
  user?: RawPeekTokenUser | null;
}

/**
 * Configuration for a {@link PeekAccessService} instance. Extends the shared
 * {@link BaseAccessServiceConfig} (install/auth/transport fields) with the
 * Peek-specific extras below.
 */
export interface PeekAccessServiceConfig extends BaseAccessServiceConfig {
  /**
   * API gateway key, sent as the `pk-api-key` header. Required in `"v1"` mode
   * (unless an `apiUrl` is supplied); not used in `"v2"`.
   */
  gatewayKey?: string;

  /**
   * Which connection generation to use. **Required — choose explicitly.**
   *
   * This field used to be optional, and omitting it meant `"v1"`. It is now
   * mandatory so that updating the package forces a deliberate choice instead of
   * silently keeping the old behaviour. If your install used the previous
   * default, the fastest no-behaviour-change update is to pass `mode: "v1"`.
   *
   * - `"v2"` — **use this going forward.** Routes through the app-registry
   *   installations API. It **requires** the install's **`apiUrl`**: the
   *   per-install base URL delivered on the install webhook (`api.url`), which you
   *   persist and pass as `apiUrl`. The constructor throws if it is missing —
   *   there is no silent default. If you do not have a webhook `apiUrl` yet, build
   *   one by appending your **app slug** to the registry prefix and pass that
   *   yourself — `https://apps.peek.com/installations-api/<app-slug>` (same shape
   *   as the webhook's `api.url`; the trailing app-slug segment is required, the
   *   prefix alone is not a valid URL). Treat it as a transitional bridge and
   *   prefer the webhook URL. No `gatewayKey` is needed (the registry
   *   authenticates on the JWT alone).
   * - `"v1"` — **deprecated; will be removed.** The legacy backoffice GraphQL
   *   gateway; requires `gatewayKey`. Retained only so existing installs can
   *   update with no immediate behaviour change. Migrate to `"v2"`.
   */
  mode: "v1" | "v2";
  /** Page size for cursor-paginated item options. Default: 50. */
  itemOptionsPageSize?: number;
}

/**
 * Authenticated root entry point to the Peek backoffice GraphQL gateway.
 *
 * Construct one instance per install, then call the `get<Resource>Service()`
 * accessors to reach the resource-specific operations. Each accessor returns a
 * memoized service bound to the shared, authenticated transport — the access
 * service mints and caches a short-lived JWT on demand.
 *
 * @example Configure once, then call resource services
 * ```ts
 * import { PeekAccessService, type Product } from "@peektravel/app-utilities";
 *
 * // "v2" (recommended) — registry connection, targeted by the install
 * // webhook's apiUrl; no gatewayKey needed:
 * const peek = new PeekAccessService({
 *   installId: "install-123",            // JWT subject
 *   jwtSecret: process.env.PEEK_INTERNAL_SECRET!, // signs the JWT
 *   issuer: process.env.APP_NAME!,        // JWT issuer
 *   mode: "v2",                           // connection generation (required)
 *   apiUrl: install.apiUrl,               // persisted from the install webhook
 * });
 *
 * // "v1" (deprecated) — legacy gateway; the fastest update for installs that
 * // relied on the old default:
 * //   new PeekAccessService({ installId, jwtSecret, issuer, appId, gatewayKey, mode: "v1" })
 *
 * const products: Product[] = await peek.getProductService().getAllProducts();
 * const booking = await peek.getBookingService().getById("b_abc123");
 * ```
 *
 * @throws {Error} from the constructor when `mode` is missing or not `"v1"`/
 * `"v2"`; when `"v2"` is selected without an `apiUrl`; or when any required
 * config field is empty (`installId`, `jwtSecret`, `issuer`, and — in `"v1"`
 * mode without an `apiUrl` — `appId` and `gatewayKey`).
 */
export class PeekAccessService {
  private readonly client: GraphQLClient;
  private readonly productServiceOptions: ProductServiceOptions;
  private readonly accessOptions: ResolvedAccessOptions;
  private readonly jwtSecret: string;
  private readonly issuer: string;
  private productService?: ProductService;
  private accountUserService?: AccountUserService;
  private resourcePoolService?: ResourcePoolService;
  private timeslotService?: TimeslotService;
  private resellerService?: ResellerService;
  private promoCodeService?: PromoCodeService;
  private pricingService?: PricingService;
  private dailyNoteService?: DailyNoteService;
  private availabilityService?: AvailabilityService;
  private membershipService?: MembershipService;
  private readonly bookingServices = new Map<string, BookingService>();
  private reviewService?: ReviewService;
  private customQuestionService?: CustomQuestionService;
  private seatmapService?: SeatmapService;
  private standaloneAddOnSalesService?: StandaloneAddOnSalesService;

  constructor(config: PeekAccessServiceConfig) {
    const hasApiUrl = !!config.apiUrl;
    // `mode` is mandatory and must be chosen explicitly — a JS caller that omits
    // it (the TS type already forbids that) gets a loud, actionable error rather
    // than silently falling back to the old `"v1"` behaviour.
    if (config.mode !== "v1" && config.mode !== "v2") {
      throw new Error(ERROR_MODE_REQUIRED);
    }
    const isV2 = config.mode === "v2";
    requireNonEmpty(config.installId, "installId", "PeekAccessService");
    requireNonEmpty(config.jwtSecret, "jwtSecret", "PeekAccessService");
    requireNonEmpty(config.issuer, "issuer", "PeekAccessService");
    // v2 (the registry connection) always needs the install's `apiUrl` — there is
    // no silent default base URL.
    if (isV2 && !hasApiUrl) throw new Error(ERROR_V2_API_URL_REQUIRED);
    // Legacy v1 without an `apiUrl` builds `<baseUrl>/<appId>/sales`, so it needs
    // both the app-id path segment and the `pk-api-key` gateway key. With an
    // `apiUrl` it authenticates on the JWT alone, like v2.
    if (!isV2 && !hasApiUrl) {
      requireNonEmpty(config.appId ?? "", "appId", "PeekAccessService");
      requireNonEmpty(config.gatewayKey ?? "", "gatewayKey", "PeekAccessService");
    }

    this.jwtSecret = config.jwtSecret;
    this.issuer = config.issuer;

    const logger = config.logger ?? noopLogger;
    const tokens = createTokenManager(config);

    // Registry modes (an app-endpoint `apiUrl`, or legacy v2) route the `sales`
    // endpoint through the `peek_backoffice_api-v1` slug; the legacy v1 gateway
    // has no slug. `apiUrl` is the base directly (its own slug stripped back off);
    // otherwise the base is `baseUrl/appId`.
    // v2 always carries an `apiUrl` (asserted above); v1 may also carry a
    // registry `apiUrl`. Either way an `apiUrl` means registry-slug routing.
    const useRegistrySlug = hasApiUrl;
    const baseApiUrl = hasApiUrl
      ? resolveBaseApiUrl(config.apiUrl!, V2_EXTENDABLE_SLUG, "PeekAccessService")
      : `${config.baseUrl ?? DEFAULT_BASE_URL}/${config.appId}`;
    this.client = new GraphQLClient({
      baseApiUrl,
      endpoints: peekApiEndpoints(useRegistrySlug),
      gatewayKey: config.gatewayKey,
      getToken: () => tokens.getToken(),
      retryDelaysMs: config.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS,
      logger,
      fetchFn: config.fetch ?? globalThis.fetch,
    });

    this.productServiceOptions = {
      itemOptionsPageSize: config.itemOptionsPageSize,
    };
    this.accessOptions = resolveAccessOptions(config.accessOptions);
  }

  /**
   * Verifies a Peek auth token issued by the app registry and returns the
   * decoded claims.
   *
   * Validates the HMAC signature (using this service's `jwtSecret`), the token
   * expiry, the `"app_registry_v2"` issuer, and the `"Joken"` audience. Pass the
   * raw `x-peek-auth` request header value — a leading `Bearer ` prefix, if
   * present, is stripped for you. Throws from the `jsonwebtoken` library on any
   * failure — callers should catch to distinguish error kinds:
   *
   * - `JsonWebTokenError` — signature invalid, wrong issuer/audience, or token
   *   malformed
   * - `TokenExpiredError` — past `exp`
   * - `NotBeforeError` — before `nbf`
   *
   * Claim *extraction* is defensive: once the signature verifies, a token with
   * no `user` block yields `claims.user === null`, and any individual user field
   * that is absent or a sentinel (`""`, `"null"`) is normalized to `null`. This
   * method never throws on a shape problem — only on a verification failure.
   *
   * @throws {JsonWebTokenError} signature invalid or token malformed
   * @throws {TokenExpiredError} token has expired
   * @throws {NotBeforeError} token not yet valid
   */
  verifyPeekAuthToken(token: string): PeekAuthTokenClaims {
    const payload = verifyPeekJwt<RawPeekTokenPayload>(token, this.jwtSecret);
    return {
      installId: payload.sub,
      displayVersion: payload.display_version,
      user: mapPeekTokenUser(payload.user),
    };
  }

  /**
   * Returns the {@link ProductService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getProductService(): ProductService {
    if (!this.productService) {
      this.productService = new ProductService(
        this.client,
        this.productServiceOptions,
      );
    }
    return this.productService;
  }

  /**
   * Returns the {@link AccountUserService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getAccountUserService(): AccountUserService {
    if (!this.accountUserService) {
      this.accountUserService = new AccountUserService(this.client);
    }
    return this.accountUserService;
  }

  /**
   * Returns the {@link ResourcePoolService} for this install, bound to the
   * shared authenticated transport. The instance is created lazily and reused.
   */
  getResourcePoolService(): ResourcePoolService {
    if (!this.resourcePoolService) {
      this.resourcePoolService = new ResourcePoolService(this.client);
    }
    return this.resourcePoolService;
  }

  /**
   * Returns the {@link TimeslotService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused; its
   * guide assignment composes the resource-pool and account-user services.
   */
  getTimeslotService(): TimeslotService {
    if (!this.timeslotService) {
      this.timeslotService = new TimeslotService(this.client, {
        resourcePoolService: this.getResourcePoolService(),
        accountUserService: this.getAccountUserService(),
      });
    }
    return this.timeslotService;
  }

  /**
   * Returns the {@link ResellerService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getResellerService(): ResellerService {
    if (!this.resellerService) {
      this.resellerService = new ResellerService(this.client);
    }
    return this.resellerService;
  }

  /**
   * Returns the {@link PromoCodeService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getPromoCodeService(): PromoCodeService {
    if (!this.promoCodeService) {
      this.promoCodeService = new PromoCodeService(this.client);
    }
    return this.promoCodeService;
  }

  /**
   * Returns the {@link PricingService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getPricingService(): PricingService {
    if (!this.pricingService) {
      this.pricingService = new PricingService(this.client);
    }
    return this.pricingService;
  }

  /**
   * Returns the {@link DailyNoteService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getDailyNoteService(): DailyNoteService {
    if (!this.dailyNoteService) {
      this.dailyNoteService = new DailyNoteService(this.client);
    }
    return this.dailyNoteService;
  }

  /**
   * Returns the {@link AvailabilityService} for this install, bound to the
   * shared authenticated transport. The instance is created lazily and reused.
   */
  getAvailabilityService(): AvailabilityService {
    if (!this.availabilityService) {
      this.availabilityService = new AvailabilityService(this.client);
    }
    return this.availabilityService;
  }

  /**
   * Returns the {@link MembershipService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getMembershipService(): MembershipService {
    if (!this.membershipService) {
      this.membershipService = new MembershipService(this.client);
    }
    return this.membershipService;
  }

  /**
   * Returns the {@link BookingService} for this install, bound to the shared
   * authenticated transport. Instances are created lazily and reused per
   * `integrator`.
   *
   * `integrator` scopes `getMetaData` results to a custom integrator id. **Do
   * not set it** unless Peek engineering created a custom integrator id for this
   * integration — omit it and the correct default is used.
   */
  getBookingService(integrator?: string): BookingService {
    const resolved = integrator ?? this.issuer;
    let service = this.bookingServices.get(resolved);
    if (!service) {
      service = new BookingService(
        this.client,
        {
          productService: this.getProductService(),
          resellerService: this.getResellerService(),
        },
        { accessOptions: this.accessOptions, integrator: resolved },
      );
      this.bookingServices.set(resolved, service);
    }
    return service;
  }

  /**
   * Returns the {@link ReviewService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getReviewService(): ReviewService {
    if (!this.reviewService) {
      this.reviewService = new ReviewService(this.client, this.accessOptions);
    }
    return this.reviewService;
  }

  /**
   * Returns the {@link CustomQuestionService} for this install, bound to the
   * shared authenticated transport. The instance is created lazily and reused.
   */
  getCustomQuestionService(): CustomQuestionService {
    if (!this.customQuestionService) {
      this.customQuestionService = new CustomQuestionService(this.client);
    }
    return this.customQuestionService;
  }

  /**
   * Returns the {@link SeatmapService} for this install, bound to the shared
   * authenticated transport. The instance is created lazily and reused.
   */
  getSeatmapService(): SeatmapService {
    if (!this.seatmapService) {
      this.seatmapService = new SeatmapService(this.client, this.accessOptions);
    }
    return this.seatmapService;
  }

  /**
   * Returns the {@link StandaloneAddOnSalesService} for this install, bound to
   * the shared authenticated transport. The instance is created lazily and
   * reused. It reads `SoldItem` sales (standalone retail/POS, booking add-ons,
   * and charges — `SI-…`), which `BookingService` never returns; primary-guest
   * PII is gated by the install's `fullCustomerAccess`.
   */
  getStandaloneAddOnSalesService(): StandaloneAddOnSalesService {
    if (!this.standaloneAddOnSalesService) {
      this.standaloneAddOnSalesService = new StandaloneAddOnSalesService(
        this.client,
        this.accessOptions.fullCustomerAccess,
      );
    }
    return this.standaloneAddOnSalesService;
  }

  // ─── Product short-forms ─────────────────────────────────────────────────

  /** All products (activities + add-ons). @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ProductService.getAllProducts}. */
  getAllProducts() { return this.getProductService().getAllProducts(); }

  /** All activity products (excludes add-ons). @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ProductService.getAllActivities}. */
  getAllActivities() { return this.getProductService().getAllActivities(); }

  /** All rental products. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ProductService.getAllRentals}. */
  getAllRentals() { return this.getProductService().getAllRentals(); }

  /** All add-on products. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ProductService.getAllAddons}. */
  getAllAddons() { return this.getProductService().getAllAddons(); }

  /** An activity's custom questions. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ProductService.getCustomQuestions}. */
  getCustomQuestions(productId: string) { return this.getProductService().getCustomQuestions(productId); }

  // ─── Account-user short-forms ─────────────────────────────────────────────

  /** All active account users. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link AccountUserService.getAll}. */
  getAllAccountUsers() { return this.getAccountUserService().getAll(); }

  /** Account user by id, or null. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link AccountUserService.getById}. */
  getAccountUserById(userId: string) { return this.getAccountUserService().getById(userId); }

  // ─── Resource-pool short-forms ────────────────────────────────────────────

  /** All resource pools. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ResourcePoolService.getAll}. */
  getAllResourcePools(mode?: ResourcePoolMode) { return this.getResourcePoolService().getAll(mode); }

  // ─── Timeslot short-forms ─────────────────────────────────────────────────

  /** Timeslots for an activity on a given date. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link TimeslotService.getForDay}. */
  getTimeslotsForDay(productId: string, date: string, filter?: TimeslotFilter) {
    return this.getTimeslotService().getForDay(productId, date, filter);
  }

  /** Single timeslot by id. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link TimeslotService.getById}. */
  getTimeslotById(timeslotId: string) { return this.getTimeslotService().getById(timeslotId); }

  /** Set timeslot status. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link TimeslotService.setAvailability}. */
  setTimeslotAvailability(timeslotId: string, status: string) {
    return this.getTimeslotService().setAvailability(timeslotId, status);
  }

  /** Set timeslot manifest notes. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link TimeslotService.setNotes}. */
  setTimeslotNotes(timeslotId: string, manifestNotes: string) {
    return this.getTimeslotService().setNotes(timeslotId, manifestNotes);
  }

  /** Assign or unassign guides on timeslots. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link TimeslotService.assignGuide}. */
  assignTimeslotGuide(assignment: GuideAssignment) {
    return this.getTimeslotService().assignGuide(assignment);
  }

  // ─── Reseller short-forms ─────────────────────────────────────────────────

  /** All reseller channels. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ResellerService.getAllChannels}. */
  getAllChannels(agentsPerChannel?: number) {
    return this.getResellerService().getAllChannels(agentsPerChannel);
  }

  // ─── Promo-code short-forms ───────────────────────────────────────────────

  /** All promo codes. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PromoCodeService.getAll}. */
  getAllPromoCodes() { return this.getPromoCodeService().getAll(); }

  /** Create a promo code. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PromoCodeService.create}. */
  createPromoCode(input: CreatePromoCodeInput) { return this.getPromoCodeService().create(input); }

  // ─── Pricing short-forms ──────────────────────────────────────────────────

  /** Create a pricing engine. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PricingService.createEngine}. */
  createPricingEngine(input: CreateEngineInput) { return this.getPricingService().createEngine(input); }

  /** Update a pricing engine. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PricingService.updateEngine}. */
  updatePricingEngine(input: UpdateEngineInput) { return this.getPricingService().updateEngine(input); }

  /** Delete a pricing engine (idempotent). @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PricingService.deleteEngine}. */
  deletePricingEngine(engineId: string) { return this.getPricingService().deleteEngine(engineId); }

  /** Upsert pricing overrides. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PricingService.upsertOverrides}. */
  upsertPricingOverrides(input: UpsertOverridesInput) { return this.getPricingService().upsertOverrides(input); }

  /** Clear pricing overrides for a set of activities. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link PricingService.clearOverrides}. */
  clearPricingOverrides(input: ClearOverridesInput) { return this.getPricingService().clearOverrides(input); }

  // ─── Daily-note short-forms ───────────────────────────────────────────────

  /** Today's daily note. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link DailyNoteService.getToday}. */
  getDailyNoteToday() { return this.getDailyNoteService().getToday(); }

  /** Update today's daily note. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link DailyNoteService.update}. */
  updateDailyNote(note: string) { return this.getDailyNoteService().update(note); }

  // ─── Availability short-forms ─────────────────────────────────────────────

  /** Availability times for an activity. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link AvailabilityService.getAvailabilityTimes}. */
  getAvailabilityTimes(query: AvailabilityTimesQuery) {
    return this.getAvailabilityService().getAvailabilityTimes(query);
  }

  // ─── Membership short-forms ───────────────────────────────────────────────

  /** All memberships. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link MembershipService.getAll}. */
  getAllMemberships() { return this.getMembershipService().getAll(); }

  /** Purchase a membership. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link MembershipService.purchase}. */
  purchaseMembership(input: MembershipPurchaseInput) {
    return this.getMembershipService().purchase(input);
  }

  // ─── Booking short-forms ──────────────────────────────────────────────────

  /** Booking by id. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.getById}. */
  getBookingById(bookingId: string, options?: BookingReadOptions) {
    return this.getBookingService().getById(bookingId, options);
  }

  /** Bookings by time range. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.searchByTimeRange}. */
  searchBookingsByTimeRange(input: BookingTimeRangeSearch) {
    return this.getBookingService().searchByTimeRange(input);
  }

  /** Bookings on a timeslot. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.searchByTimeslot}. */
  searchBookingsByTimeslot(timeslotId: string, options?: BookingReadOptions) {
    return this.getBookingService().searchByTimeslot(timeslotId, options);
  }

  /** Guests on a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.getGuests}. */
  getBookingGuests(bookingId: string) { return this.getBookingService().getGuests(bookingId); }

  /** Payments on file for a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.getPaymentsOnFile}. */
  getBookingPaymentsOnFile(bookingId: string) {
    return this.getBookingService().getPaymentsOnFile(bookingId);
  }

  /** Append or overwrite operator notes. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.appendNote}. */
  appendBookingNote(bookingId: string, note: string, mode?: NoteMode) {
    return this.getBookingService().appendNote(bookingId, note, mode);
  }

  /** Set booking check-in status. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.setCheckinStatus}. */
  setBookingCheckinStatus(bookingId: string, checkedIn: boolean) {
    return this.getBookingService().setCheckinStatus(bookingId, checkedIn);
  }

  /** Cancel a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.cancel}. */
  cancelBooking(bookingId: string, notes?: string) {
    return this.getBookingService().cancel(bookingId, notes);
  }

  /** Charge a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.makePayment}. */
  makeBookingPayment(input: MakePaymentInput) { return this.getBookingService().makePayment(input); }

  /** Refund a booking payment. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.refund}. */
  refundBooking(input: RefundInput) { return this.getBookingService().refund(input); }

  /** Create an invoice link. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.createInvoiceLink}. */
  createBookingInvoiceLink(bookingId: string) {
    return this.getBookingService().createInvoiceLink(bookingId);
  }

  /** List add-ons on a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.listAddons}. */
  listBookingAddons(bookingId: string) { return this.getBookingService().listAddons(bookingId); }

  /** Add an add-on to a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.addAddon}. */
  addBookingAddon(bookingId: string, input: AddAddonInput) {
    return this.getBookingService().addAddon(bookingId, input);
  }

  /** Remove an add-on from a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.removeAddon}. */
  removeBookingAddon(bookingId: string, input: AddAddonInput) {
    return this.getBookingService().removeAddon(bookingId, input);
  }

  /** Create a booking. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link BookingService.create}. */
  createBooking(input: CreateBookingInput) { return this.getBookingService().create(input); }

  // ─── Review short-forms ───────────────────────────────────────────────────

  /** Reviews for an activity. @deprecated The access service exposes only its resource-service accessors; call the service directly instead. See {@link ReviewService.getReviews}. */
  getReviews(productId: string, reviewCount?: number, reviewOffset?: number) {
    return this.getReviewService().getReviews(productId, reviewCount, reviewOffset);
  }
}
