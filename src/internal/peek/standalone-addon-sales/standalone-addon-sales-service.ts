/**
 * Read operations for `SoldItem` sales — standalone retail/POS items, booking
 * add-ons, and charges (display id `SI-…`). These are a separate `Sale` type
 * from `Booking`, so they are read here rather than via {@link BookingService}.
 *
 * Obtain an instance via {@link PeekAccessService.getStandaloneAddOnSalesService}.
 */
import { SALES_ENDPOINT } from "../gateway-endpoints.js";
import type { GraphQLBody, GraphQLClient } from "../graphql-client.js";
import type { StandaloneAddOnSale } from "../../../models/peek/standalone-addon-sale.js";
import { assertSearchRangeWithinLimit } from "../search-date-range.js";
import { fromSoldItemNode } from "./standalone-addon-sale-converter.js";
import {
  buildStandaloneAddOnSalesQuery,
  buildStandaloneAddOnSalesVariables,
  type StandaloneAddOnSalesResponse,
} from "./standalone-addon-sale-queries.js";

/** Default page size for cursor-paginated `SoldItem` sales. */
const DEFAULT_PAGE_SIZE = 50;

/** Parameters for a {@link StandaloneAddOnSalesService.searchByTimeRange} read. */
export interface StandaloneAddOnTimeRangeSearch {
  /** Inclusive start, ISO-8601 (matches the BookingService time-range input). */
  start: string;
  /**
   * Inclusive end, ISO-8601. The span from `start` to `end` must not exceed
   * {@link MAX_SEARCH_RANGE_DAYS} days (same cap as `BookingService`).
   */
  end: string;
}

/**
 * Reads `SoldItem` sales (standalone retail/POS, booking add-ons, and charges)
 * by purchase-date range. Primary-guest PII is requested only when the service
 * was created with `fullCustomerAccess`.
 */
export class StandaloneAddOnSalesService {
  private readonly pageSize: number;

  constructor(
    private readonly client: GraphQLClient,
    private readonly fullCustomerAccess: boolean,
    pageSize: number = DEFAULT_PAGE_SIZE,
  ) {
    this.pageSize = pageSize;
  }

  /**
   * Returns every standalone retail/POS and add-on item sale **purchased** in
   * the range, paging through all results. A standalone sale has
   * `forBookingId === null`; an add-on carries the parent `B-…` — partition
   * client-side if you need them split.
   *
   * Throws when `start`/`end` are not valid datetimes or the span exceeds
   * {@link MAX_SEARCH_RANGE_DAYS} days — validated before any request.
   *
   * @example
   * ```ts
   * const sales = await peek
   *   .getStandaloneAddOnSalesService()
   *   .searchByTimeRange({ start: "2026-01-01T00:00:00Z", end: "2026-02-01T00:00:00Z" });
   * const standalone = sales.filter((s) => s.forBookingId === null);
   * ```
   */
  async searchByTimeRange(
    input: StandaloneAddOnTimeRangeSearch,
  ): Promise<StandaloneAddOnSale[]> {
    assertSearchRangeWithinLimit(input.start, input.end);
    const query = buildStandaloneAddOnSalesQuery(this.fullCustomerAccess);
    const results: StandaloneAddOnSale[] = [];
    let after: string | null = null;

    do {
      const body: GraphQLBody<StandaloneAddOnSalesResponse> =
        await this.client.request<StandaloneAddOnSalesResponse>(
          SALES_ENDPOINT,
          query,
          buildStandaloneAddOnSalesVariables({
            startDateTime: input.start,
            endDateTime: input.end,
            after,
            pageSize: this.pageSize,
          }),
        );
      const sales = body.data?.sales;
      for (const edge of sales?.edges ?? []) {
        results.push(fromSoldItemNode(edge.node));
      }
      after = sales?.pageInfo?.hasNextPage ? sales.pageInfo.endCursor : null;
    } while (after);

    return results;
  }
}
