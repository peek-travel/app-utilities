import { describe, expect, it } from "vitest";

import { BookingService } from "../../../src/internal/peek/bookings/booking-service.js";
import {
  GraphQLClient,
  type GraphQLClientOptions,
} from "../../../src/internal/peek/graphql-client.js";
import { peekApiEndpoints } from "../../../src/internal/peek/gateway-endpoints.js";
import type { ProductService } from "../../../src/internal/peek/products/product-service.js";
import { ResellerService } from "../../../src/internal/peek/resellers/reseller-service.js";
import type { AccessOptions } from "../../../src/access-options.js";
import { InvalidInputError, PiiAccessDisabledError } from "../../../src/errors.js";
import { noopLogger } from "../../../src/logger.js";
import type { Product } from "../../../src/models/peek/product.js";
import type { CustomQuestion } from "../../../src/models/peek/custom-question.js";

interface RecordedCall {
  query: string;
  variables: Record<string, unknown>;
}

type Handler = (query: string, variables: Record<string, unknown>) => unknown;

function makeService(
  handler: Handler,
  addOnProducts: Product[] = [],
  accessOptions: AccessOptions = { fullCustomerAccess: true },
  customQuestions: CustomQuestion[] = [],
  integrator?: string,
): {
  service: BookingService;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    calls.push({ query: body.query as string, variables: body.variables });
    return { status: 200, ok: true, text: async () => JSON.stringify(handler(body.query, body.variables)) } as unknown as Response;
  }) as unknown as typeof fetch;

  const options: GraphQLClientOptions = {
    baseApiUrl: "https://gw.test/gql/app-1",
    endpoints: peekApiEndpoints(false),
    gatewayKey: "gw-key",
    getToken: () => "tok",
    retryDelaysMs: [],
    logger: noopLogger,
    fetchFn,
  };
  const productService = {
    getAllProducts: async () => addOnProducts,
    getCustomQuestions: async () => customQuestions,
  } as unknown as ProductService;
  const client = new GraphQLClient(options);
  return {
    service: new BookingService(
      client,
      { productService, resellerService: new ResellerService(client) },
      { accessOptions, integrator },
    ),
    calls,
  };
}

function listing(nodes: object[], pageInfo = { hasNextPage: false, endCursor: null }) {
  return { data: { sales: { pageInfo, edges: nodes.map((node) => ({ node })) } } };
}

const NODE = {
  id: "b_1",
  displayId: "B-1",
  operatorNotes: "old",
  reservationStatus: "CONFIRMED",
  checkinStatus: "NONE",
  returnStatus: "NONE",
};

describe("BookingService.getById", () => {
  it("normalizes the id, filters by it, and converts", async () => {
    const { service, calls } = makeService(() => listing([NODE]));
    const booking = await service.getById("B-ABC123");

    expect(booking?.bookingId).toBe("b_1");
    const filter = (calls[0]!.variables.filter as { bookingFilter: { ids: string[] } });
    expect(filter.bookingFilter.ids).toEqual(["b_abc123"]);
  });

  it("returns null when not found", async () => {
    const { service } = makeService(() => listing([]));
    expect(await service.getById("b_missing")).toBeNull();
  });

  it("returns null when the matched node is not a booking", async () => {
    const { service } = makeService(() =>
      listing([{ __typename: "SoldItem", id: "si_1", displayId: "SI-1" }]),
    );
    expect(await service.getById("b_1")).toBeNull();
  });
});

describe("BookingService booking-id validation", () => {
  // A valid id reaches the client; an empty listing just yields null.
  it.each(["b_abc123", "B-123ABC"])("accepts a valid booking id: %s", async (id) => {
    const { service } = makeService(() => listing([]));
    expect(await service.getById(id)).toBeNull();
  });

  // Rejected: no prefix, mismatched case/separator, an order id, or empty.
  it.each(["abc123", "B_abc123", "o-Ab123", "o_abc123", ""])(
    "rejects an invalid booking id: %s",
    async (id) => {
      const { service } = makeService(() => listing([]));
      await expect(service.getById(id)).rejects.toThrow(/valid booking id/);
    },
  );
});

describe("BookingService search", () => {
  it("paginates a time-range search and builds purchase-date filter", async () => {
    let page = 0;
    const { service, calls } = makeService(() => {
      page += 1;
      return page === 1
        ? listing([NODE], { hasNextPage: true, endCursor: "c1" })
        : listing([{ ...NODE, id: "b_2" }]);
    });

    const bookings = await service.searchByTimeRange({
      start: "2026-01-01T00:00:00Z",
      end: "2026-01-29T00:00:00Z",
      productId: "act-1",
      email: "a@x.com",
    });

    expect(bookings.map((b) => b.bookingId)).toEqual(["b_1", "b_2"]);
    const filter = calls[0]!.variables.filter as {
      purchasedAtRangeUtc: string;
      primaryGuestEmail: string;
      bookingFilter: { activityIds: string[] };
    };
    expect(filter.purchasedAtRangeUtc).toBe("[2026-01-01T00:00:00,2026-01-29T00:00:00]");
    expect(filter.primaryGuestEmail).toBe("a@x.com");
    expect(filter.bookingFilter.activityIds).toEqual(["act-1"]);
    expect(calls[1]!.variables.after).toBe("c1");
  });

  it("skips non-booking (SoldItem / empty) nodes in a purchase-date search", async () => {
    // A purchase-date search returns every sale type in the range. A SoldItem
    // arrives as { __typename: "SoldItem" }, and a legacy mismatch as {} — both
    // must be dropped, not converted into empty bookings.
    const { service } = makeService(() =>
      listing([NODE, { __typename: "SoldItem", id: "si_1", displayId: "SI-1" }, {}]),
    );

    const bookings = await service.searchByTimeRange({
      start: "2026-07-01T00:00:00Z",
      end: "2026-07-28T00:00:00Z",
      searchBy: "purchaseDate",
    });

    expect(bookings).toHaveLength(1);
    expect(bookings[0]!.bookingId).toBe("b_1");
  });

  it("selects __typename on the sales node", async () => {
    const { service, calls } = makeService(() => listing([NODE]));
    await service.searchByTimeRange({ start: "2026-01-01T00:00:00Z", end: "2026-01-29T00:00:00Z" });
    expect(calls[0]!.query).toContain("__typename");
  });

  it("throws (before any request) when the time range exceeds 28 days", async () => {
    const { service, calls } = makeService(() => listing([]));
    await expect(
      service.searchByTimeRange({ start: "2026-01-01T00:00:00Z", end: "2026-01-30T00:00:00Z" }),
    ).rejects.toThrow(/must not exceed 28 days/);
    expect(calls).toHaveLength(0);
  });

  it("allows a range of exactly 28 days", async () => {
    const { service, calls } = makeService(() => listing([]));
    await service.searchByTimeRange({
      start: "2026-01-01T00:00:00Z",
      end: "2026-01-29T00:00:00Z",
    });
    expect(calls).toHaveLength(1);
  });

  it("uses overlapsRange for activityDate searches", async () => {
    const { service, calls } = makeService(() => listing([]));
    await service.searchByTimeRange({
      start: "2026-01-01",
      end: "2026-01-02",
      searchBy: "activityDate",
    });
    const filter = calls[0]!.variables.filter as { bookingFilter: { overlapsRange: string } };
    expect(filter.bookingFilter.overlapsRange).toBe("[2026-01-01T00:00:00,2026-01-02T00:00:00]");
  });

  it("supports a search-string-only filter with no booking filter", async () => {
    const { service, calls } = makeService(() => listing([]));
    await service.searchByTimeRange({
      start: "2026-01-01",
      end: "2026-01-02",
      searchString: "ada",
    });
    const filter = calls[0]!.variables.filter as {
      searchString: string;
      bookingFilter?: unknown;
    };
    expect(filter.searchString).toBe("ada");
    expect(filter.bookingFilter).toBeUndefined();
  });

  it("filters by timeslot", async () => {
    const { service, calls } = makeService(() => listing([NODE]));
    await service.searchByTimeslot("act-1|ts-1");
    const filter = calls[0]!.variables.filter as { bookingFilter: { timeslotRefid: string } };
    expect(filter.bookingFilter.timeslotRefid).toBe("act-1|ts-1");
  });
});

describe("BookingService input validation (InvalidInputError)", () => {
  const svc = () => makeService(() => listing([])).service;

  it("searchByTimeRange rejects an unknown searchBy before any request", async () => {
    const { service, calls } = makeService(() => listing([]));
    await expect(
      service.searchByTimeRange({
        start: "2026-01-01",
        end: "2026-01-10",
        searchBy: "foo" as never,
      }),
    ).rejects.toMatchObject({ name: "InvalidInputError", code: "INVALID_SEARCH_BY" });
    expect(calls).toHaveLength(0);
  });

  it("validateMakePaymentInput throws INVALID_CURRENCY for a bad currency", () => {
    let thrown: unknown;
    try {
      svc().validateMakePaymentInput({
        bookingId: "b_1",
        paymentSourceId: "custom/other",
        amount: "10.00",
        currency: "usd",
        idempotencyKey: "k",
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(InvalidInputError);
    expect((thrown as InvalidInputError).code).toBe("INVALID_CURRENCY");
    expect((thrown as InvalidInputError).field).toBe("currency");
  });

  it("validateRefundInput throws INVALID_PAYMENT_ID for a bad payment id", () => {
    expect(() =>
      svc().validateRefundInput({
        bookingId: "b_1",
        paymentId: "x",
        amount: "10.00",
        currency: "USD",
        idempotencyKey: "k",
      }),
    ).toThrow(InvalidInputError);
  });

  it("validateCreateInput throws INVALID_EMAIL for a malformed guest email", () => {
    let thrown: unknown;
    try {
      svc().validateCreateInput({
        activityId: "a",
        availabilityTimeId: "t",
        tickets: [{ resourceOptionId: "r", quantity: 1 }],
        guest: { name: "Sam", email: "not-an-email" },
      });
    } catch (e) {
      thrown = e;
    }
    expect((thrown as InvalidInputError).code).toBe("INVALID_EMAIL");
  });

  it("validateCreateInput throws MISSING_REQUIRED_FIELD when activityId is missing", () => {
    expect(() =>
      svc().validateCreateInput({
        activityId: "",
        availabilityTimeId: "t",
        tickets: [{ resourceOptionId: "r", quantity: 1 }],
        guest: { name: "Sam" },
      }),
    ).toThrow(InvalidInputError);
  });
});

describe("BookingService.getGuests", () => {
  it("returns the merged guests", async () => {
    const { service } = makeService(() => ({
      data: {
        sales: {
          edges: [
            {
              node: {
                displayId: "B-1",
                id: "b_1",
                primaryGuest: { id: "g1" },
                bookingGuests: [{ id: "g1" }, { id: "g2" }],
              },
            },
          ],
        },
      },
    }));
    const guests = await service.getGuests("b_1");
    expect(guests.map((g) => g.id)).toEqual(["g1", "g2"]);
  });
});

describe("BookingService.getPaymentsOnFile", () => {
  it("aggregates and normalizes the booking id", async () => {
    const { service, calls } = makeService(() => ({
      data: {
        sales: {
          edges: [
            {
              node: {
                order: {
                  id: "o_1",
                  paymentSources: [{ description: "Visa", id: "ps-1", type: "CARD" }],
                  payments: [],
                },
              },
            },
          ],
        },
      },
    }));
    const result = await service.getPaymentsOnFile("B-ABC123");
    expect(result).toEqual({ bookingId: "b_abc123", orderId: "o_1", paymentsOnFile: [
      { description: "Visa", id: "ps-1", type: "CARD" },
    ] });
    expect(calls[0]!.query).toContain("paymentSources");
  });
});

describe("BookingService.appendNote", () => {
  it("appends to existing notes", async () => {
    const { service, calls } = makeService((query) =>
      query.includes("updateOperatorNotesForBooking")
        ? { data: { updateOperatorNotesForBooking: { booking: { operatorNotes: "x" } } } }
        : listing([NODE]),
    );

    const booking = await service.appendNote("b_1", "new");
    expect(booking?.notes).toBe("old\nnew");
    const mutationCall = calls.find((c) => c.query.includes("updateOperatorNotesForBooking"));
    expect((mutationCall!.variables.input as { operatorNotes: string }).operatorNotes).toBe("old\nnew");
  });

  it("overwrites notes when requested", async () => {
    const { service, calls } = makeService((query) =>
      query.includes("updateOperatorNotesForBooking")
        ? { data: { updateOperatorNotesForBooking: { booking: {} } } }
        : listing([NODE]),
    );

    const booking = await service.appendNote("b_1", "fresh", "overwrite");
    expect(booking?.notes).toBe("fresh");
    const mutationCall = calls.find((c) => c.query.includes("updateOperatorNotesForBooking"));
    expect((mutationCall!.variables.input as { operatorNotes: string }).operatorNotes).toBe("fresh");
  });

  it("returns null and skips the mutation when the booking is missing", async () => {
    const { service, calls } = makeService(() => listing([]));
    expect(await service.appendNote("b_1", "x")).toBeNull();
    expect(calls.every((c) => !c.query.includes("updateOperatorNotesForBooking"))).toBe(true);
  });
});

describe("BookingService.setCheckinStatus", () => {
  it("sends a timestamp when checking in and refetches", async () => {
    const { service, calls } = makeService((query) =>
      query.includes("updateBookingCheckIn")
        ? { data: { updateBookingCheckIn: { booking: { checkinStatus: "CHECKED_IN" } } } }
        : listing([NODE]),
    );

    const booking = await service.setCheckinStatus("b_1", true);
    expect(booking?.bookingId).toBe("b_1");
    const mutationCall = calls.find((c) => c.query.includes("updateBookingCheckIn"));
    const checkedInAt = (mutationCall!.variables.input as { checkedInAt: string | null }).checkedInAt;
    expect(typeof checkedInAt).toBe("string");
  });

  it("sends null when checking out", async () => {
    const { service, calls } = makeService((query) =>
      query.includes("updateBookingCheckIn")
        ? { data: { updateBookingCheckIn: { booking: {} } } }
        : listing([NODE]),
    );

    await service.setCheckinStatus("b_1", false);
    const mutationCall = calls.find((c) => c.query.includes("updateBookingCheckIn"));
    expect((mutationCall!.variables.input as { checkedInAt: string | null }).checkedInAt).toBeNull();
  });
});

describe("BookingService.getMetaData", () => {
  const META_NODE = {
    id: "b_1",
    displayId: "B-1",
    fieldResponses: [
      {
        fieldLocation: {
          field: { id: "f1", name: "Booking URL", slug: "integrators:bob:booking_url", type: "URL" },
          prompt: { label: "URL", hint: null, isRequired: false },
        },
        refid: "r1",
        value: { __typename: "UrlFieldResponseValue", url: "https://x" },
      },
      {
        fieldLocation: { field: { id: "f2", name: "Other", slug: "integrators:joe:other", type: "SHORT_TEXT" }, prompt: null },
        refid: "r2",
        value: { __typename: "ShortTextFieldResponseValue", shortText: "nope" },
      },
    ],
  };

  it("filters to the integrator, strips the prefix, and returns the envelope", async () => {
    const { service, calls } = makeService(
      () => ({ data: { sales: { edges: [{ node: META_NODE }] } } }),
      [],
      { fullCustomerAccess: true },
      [],
      "bob",
    );

    const result = await service.getMetaData("B-ABC123");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      slug: "booking_url",
      value: { kind: "url", url: "https://x" },
    });
    // Filters by the exact booking id.
    const filter = calls[0]!.variables.filter as { bookingFilter: { ids: string[] } };
    expect(filter.bookingFilter.ids).toEqual(["b_abc123"]);
    expect(calls[0]!.query).toContain("fieldResponses");
  });

  it("returns an empty list when nothing matches the integrator", async () => {
    const { service } = makeService(
      () => ({ data: { sales: { edges: [{ node: META_NODE }] } } }),
      [],
      { fullCustomerAccess: true },
      [],
      "nobody",
    );
    expect(await service.getMetaData("b_1")).toEqual([]);
  });

  it("returns an empty list when the booking is not found", async () => {
    const { service } = makeService(() => ({ data: { sales: { edges: [] } } }), [], { fullCustomerAccess: true }, [], "bob");
    expect(await service.getMetaData("b_1")).toEqual([]);
  });

  it("omits guest identity value fields from the query when PII is off", async () => {
    const { service, calls } = makeService(
      () => ({ data: { sales: { edges: [] } } }),
      [],
      { fullCustomerAccess: false },
      [],
      "bob",
    );
    await service.getMetaData("b_1");
    const query = calls[0]!.query.replace(/\s+/g, " ");
    expect(query).toContain("... on GuestFieldResponseValue { notes waiverSigned }");
    expect(query).not.toContain("dateOfBirth");
  });

  it("throws on an invalid booking id before any request", async () => {
    const { service, calls } = makeService(() => ({}), [], { fullCustomerAccess: true }, [], "bob");
    await expect(service.getMetaData("nope")).rejects.toThrow(/valid booking id/);
    expect(calls).toHaveLength(0);
  });
});

describe("BookingService setMetaData*", () => {
  const SUCCESS = {
    data: {
      upsertBookingFieldResponses: {
        __typename: "UpsertBookingFieldResponsesSuccess",
        bookingId: "b_1",
        message: "ok",
      },
    },
  };

  function svc(handler: Handler = () => SUCCESS) {
    return makeService(handler, [], { fullCustomerAccess: true }, [], "bob");
  }
  function inputOf(calls: RecordedCall[]) {
    return calls[0]!.variables.input as {
      bookingId: string;
      integrator: string;
      fieldResponses: Array<Record<string, unknown>>;
    };
  }

  it("setMetaDataGuest sends the guest field with integrator + normalized id", async () => {
    const { service, calls } = svc();
    const result = await service.setMetaDataGuest("B-ABC123", [
      { name: "Tyler A", email: "t@test.com", dateOfBirth: "2010-06-21", waiverSigned: true, notes: "Minor" },
    ]);
    expect(result).toEqual({ success: true, bookingId: "b_1", message: "ok" });
    const input = inputOf(calls);
    expect(input).toMatchObject({ bookingId: "b_abc123", integrator: "bob" });
    expect(input.fieldResponses[0]).toEqual({
      fieldName: "guest",
      guests: [
        { name: "Tyler A", email: "t@test.com", dateOfBirth: "2010-06-21", waiverSigned: true, notes: "Minor" },
      ],
    });
    expect(calls[0]!.query).toContain("upsertBookingFieldResponses");
  });

  it("setMetaDataGuest omits optional guest fields when not provided", async () => {
    const { service, calls } = svc();
    await service.setMetaDataGuest("b_1", [{ name: "A", email: "a@b.co" }]);
    expect(inputOf(calls).fieldResponses[0]!.guests).toEqual([{ name: "A", email: "a@b.co" }]);
  });

  it("setMetaDataGuest rejects empty list / missing name or email before any request", async () => {
    const { service, calls } = svc();
    await expect(service.setMetaDataGuest("b_1", [])).rejects.toThrow(/at least one guest/);
    await expect(service.setMetaDataGuest("b_1", [{ name: "", email: "a@b.co" }])).rejects.toThrow(/guest name/);
    await expect(service.setMetaDataGuest("b_1", [{ name: "A", email: " " }])).rejects.toThrow(/guest email/);
    expect(calls).toHaveLength(0);
  });

  it("setMetaDataAttachment sends attachments and validates each", async () => {
    const { service, calls } = svc();
    await service.setMetaDataAttachment("b_1", [
      { name: "Signed Waiver", attachmentUrl: "https://files.example.com/waiver.pdf" },
    ]);
    expect(inputOf(calls).fieldResponses[0]).toEqual({
      fieldName: "attachment",
      attachments: [{ name: "Signed Waiver", attachmentUrl: "https://files.example.com/waiver.pdf" }],
    });
    const empty = svc();
    await expect(empty.service.setMetaDataAttachment("b_1", [])).rejects.toThrow(/at least one attachment/);
    const bad = svc();
    await expect(bad.service.setMetaDataAttachment("b_1", [{ name: "x", attachmentUrl: "" }])).rejects.toThrow(
      /attachmentUrl/,
    );
    expect(bad.calls).toHaveLength(0);
  });

  it("setMetaDataManifestUrl sends the url field and rejects empty", async () => {
    const { service, calls } = svc();
    await service.setMetaDataManifestUrl("b_1", "https://manifests.example.com/b_1");
    expect(inputOf(calls).fieldResponses[0]).toEqual({
      fieldName: "manifest_url",
      url: "https://manifests.example.com/b_1",
    });
    await expect(svc().service.setMetaDataManifestUrl("b_1", "")).rejects.toThrow(/url/);
  });

  it("maps the four shortText setters to the right fieldName + shortText", async () => {
    const cases = [
      ["setMetaDataReservationId", "reservation_id", "RES-99812"],
      ["setMetaDataBookingStatus", "booking_status", "CONFIRMED"],
      ["setMetaDataAssignedProduct", "assigned_product", "Zipline Tour - 2pm"],
      ["setMetaDataAssignedEmployee", "assigned_employee", "Dana Guide"],
    ] as const;
    for (const [method, fieldName, value] of cases) {
      const { service, calls } = svc();
      await (service[method] as (id: string, v: string) => Promise<unknown>)("b_1", value);
      expect(inputOf(calls).fieldResponses[0]).toEqual({ fieldName, shortText: value });
    }
  });

  it("shortText setters reject empty values before any request", async () => {
    const methods = [
      "setMetaDataReservationId",
      "setMetaDataBookingStatus",
      "setMetaDataAssignedProduct",
      "setMetaDataAssignedEmployee",
    ] as const;
    for (const method of methods) {
      const { service, calls } = svc();
      await expect(
        (service[method] as (id: string, v: string) => Promise<unknown>)("b_1", "  "),
      ).rejects.toThrow(/non-empty string/);
      expect(calls).toHaveLength(0);
    }
  });

  it("setMetaDataInsurancePurchased sends a boolean and rejects non-boolean", async () => {
    const { service, calls } = svc();
    await service.setMetaDataInsurancePurchased("b_1", true);
    expect(inputOf(calls).fieldResponses[0]).toEqual({ fieldName: "insurance_purchased", boolean: true });
    await expect(
      svc().service.setMetaDataInsurancePurchased("b_1", "yes" as unknown as boolean),
    ).rejects.toThrow(/boolean/);
  });

  it("maps BookingNotFoundError and GenericError results to success=false", async () => {
    const notFound = svc(() => ({
      data: { upsertBookingFieldResponses: { __typename: "BookingNotFoundError", bookingId: "b_1", message: "nope" } },
    }));
    expect(await notFound.service.setMetaDataManifestUrl("b_1", "https://x")).toEqual({
      success: false,
      bookingId: "b_1",
      message: "nope",
    });
    const generic = svc(() => ({
      data: { upsertBookingFieldResponses: { __typename: "GenericError", message: "boom" } },
    }));
    expect(await generic.service.setMetaDataManifestUrl("b_1", "https://x")).toEqual({
      success: false,
      bookingId: "b_1",
      message: "boom",
    });
  });

  it("validates the booking id for a setter before any request", async () => {
    const { service, calls } = svc();
    await expect(service.setMetaDataManifestUrl("nope", "https://x")).rejects.toThrow(/valid booking id/);
    expect(calls).toHaveLength(0);
  });

  it("defaults the integrator to the service default (empty) when none is set", async () => {
    const { service, calls } = makeService(() => SUCCESS, [], { fullCustomerAccess: true }, []);
    await service.setMetaDataManifestUrl("b_1", "https://x");
    expect(inputOf(calls).integrator).toBe("");
  });
});

describe("BookingService.updateCustomStatus", () => {
  it("sends the normalized id + status and returns true when the gateway confirms it", async () => {
    const { service, calls } = makeService(() => ({
      data: { updateOperatorStatusForBooking: { booking: { operatorStatus: "Hello World" } } },
    }));

    const ok = await service.updateCustomStatus("B-ABC123", "Hello World");
    expect(ok).toBe(true);
    const input = calls[0]!.variables.input as { id: string; operatorStatus: string };
    expect(input.id).toBe("b_abc123");
    expect(input.operatorStatus).toBe("Hello World");
    expect(calls[0]!.query).toContain("updateOperatorStatusForBooking");
  });

  it("returns false when the stored status differs from the requested one", async () => {
    const { service } = makeService(() => ({
      data: { updateOperatorStatusForBooking: { booking: { operatorStatus: "Something else" } } },
    }));
    expect(await service.updateCustomStatus("b_1", "Hello World")).toBe(false);
  });

  it("returns false when the mutation returns no booking", async () => {
    const { service } = makeService(() => ({ data: { updateOperatorStatusForBooking: null } }));
    expect(await service.updateCustomStatus("b_1", "Hello World")).toBe(false);
  });

  it("works without fullCustomerAccess (not a PII-gated operation)", async () => {
    const { service } = makeService(
      () => ({
        data: { updateOperatorStatusForBooking: { booking: { operatorStatus: "Hello World" } } },
      }),
      [],
      { fullCustomerAccess: false },
    );
    expect(await service.updateCustomStatus("b_1", "Hello World")).toBe(true);
  });

  it("throws on an invalid booking id before any request", async () => {
    const { service, calls } = makeService(() => ({}));
    await expect(service.updateCustomStatus("nope", "Hello World")).rejects.toThrow(
      /valid booking id/,
    );
    expect(calls).toHaveLength(0);
  });

  it("throws on an empty or whitespace-only custom status before any request", async () => {
    const { service, calls } = makeService(() => ({}));
    await expect(service.updateCustomStatus("b_1", "")).rejects.toThrow(/non-empty string/);
    await expect(service.updateCustomStatus("b_1", "   ")).rejects.toThrow(/non-empty string/);
    expect(calls).toHaveLength(0);
  });
});

describe("BookingService.cancel", () => {
  it("cancels with a default note and returns the status", async () => {
    const { service, calls } = makeService(() => ({
      data: {
        cancelBooking: {
          booking: { id: "b_1", displayId: "B-1", reservationStatus: "CANCELED" },
        },
      },
    }));

    const result = await service.cancel("B-ABC123");
    expect(result).toEqual({ id: "b_1", displayId: "B-1", reservationStatus: "CANCELED" });
    const input = calls[0]!.variables.input as { bookingId: string; notes: string };
    expect(input.bookingId).toBe("b_abc123");
    expect(input.notes).toBe("Canceled");
  });

  it("throws when the mutation returns no booking", async () => {
    const { service } = makeService(() => ({ data: { cancelBooking: null } }));
    await expect(service.cancel("b_1")).rejects.toThrow(/No booking data/);
  });
});

const PAYMENTS_RESP = {
  data: {
    sales: {
      edges: [
        {
          node: {
            order: {
              id: "o_1",
              paymentSources: [{ description: "Visa", id: "ps_1", type: "CARD" }],
              payments: [
                {
                  id: "pmt_1",
                  paymentSource: { id: "ps_1" },
                  appliedAt: "2026-01-02T10:00:00Z",
                  currentAmount: { amount: "10", currency: "USD" },
                  refundableAmount: { amount: "10", currency: "USD" },
                },
              ],
            },
          },
        },
      ],
    },
  },
};

function financeHandler(mutationKeyword: string, mutationResponse: unknown): Handler {
  return (query) =>
    query.includes("paymentSources")
      ? PAYMENTS_RESP
      : query.includes(mutationKeyword)
        ? mutationResponse
        : {};
}

describe("BookingService.makePayment", () => {
  const validInput = {
    bookingId: "b_1",
    paymentSourceId: "ps_1",
    amount: "10",
    currency: "USD",
    idempotencyKey: "key-1",
  };

  it("charges and returns the transaction id", async () => {
    const { service, calls } = makeService(
      financeHandler("applyPaymentToOrder", {
        data: { applyPaymentToOrder: { transactionId: "tx-1", errors: null } },
      }),
    );

    const result = await service.makePayment({ ...validInput, customerMessage: "thanks" });
    expect(result).toEqual({
      transactionId: "tx-1",
      bookingId: "b_1",
      orderId: "o_1",
      amount: "10",
      currency: "USD",
      paymentSourceId: "ps_1",
    });
    const input = calls.find((c) => c.query.includes("applyPaymentToOrder"))!.variables.input;
    expect(input).toMatchObject({
      amount: { amount: "10", currency: "USD" },
      orderId: "o_1",
      paymentSourceId: "ps_1",
      idempotencyKey: "key-1",
      customerMessage: "Charge initiated via API (thanks)",
      scopedTo: ["b_1"],
    });
  });

  it("throws when the booking is not found", async () => {
    const { service } = makeService(() => ({ data: { sales: { edges: [] } } }));
    await expect(service.makePayment(validInput)).rejects.toThrow(/Booking not found/);
  });

  it("throws when the payment source does not exist", async () => {
    const { service } = makeService(financeHandler("applyPaymentToOrder", {}));
    await expect(
      service.makePayment({ ...validInput, paymentSourceId: "ps_other" }),
    ).rejects.toThrow(/paymentSourceId not found/);
  });

  it("throws when Peek returns payment errors", async () => {
    const { service } = makeService(
      financeHandler("applyPaymentToOrder", {
        data: { applyPaymentToOrder: { transactionId: null, errors: [{ code: "X", detail: "declined", value: null }] } },
      }),
    );
    await expect(service.makePayment(validInput)).rejects.toThrow(/Payment failed: declined/);
  });

  it.each([
    [{ ...validInput, paymentSourceId: "bad" }, /paymentSourceId is required/],
    [{ ...validInput, amount: "abc" }, /amount is required/],
    [{ ...validInput, currency: "usd" }, /currency is required/],
    [{ ...validInput, idempotencyKey: "" }, /idempotencyKey is required/],
    [{ ...validInput, bookingId: "x-1" }, /bookingId is required/],
  ])("rejects invalid input (%#)", async (input, pattern) => {
    const { service } = makeService(() => ({}));
    await expect(service.makePayment(input)).rejects.toThrow(pattern);
  });
});

describe("BookingService.refund", () => {
  const validInput = {
    bookingId: "b_1",
    paymentId: "pmt_1",
    amount: "10",
    currency: "USD",
    idempotencyKey: "key-1",
  };

  it("refunds and returns the transaction id", async () => {
    const { service, calls } = makeService(
      financeHandler("applyRefundToOrder", {
        data: { applyRefundToOrder: { transactionId: "rf-1", errors: null } },
      }),
    );

    const result = await service.refund(validInput);
    expect(result).toMatchObject({ transactionId: "rf-1", orderId: "o_1", paymentId: "pmt_1" });
    const input = calls.find((c) => c.query.includes("applyRefundToOrder"))!.variables.input;
    expect(input).toMatchObject({ orderId: "o_1", paymentId: "pmt_1", scopedTo: ["b_1"] });
  });

  it("throws when the payment id does not exist", async () => {
    const { service } = makeService(financeHandler("applyRefundToOrder", {}));
    await expect(
      service.refund({ ...validInput, paymentId: "pmt_other" }),
    ).rejects.toThrow(/paymentId not found/);
  });

  it("throws when the booking is not found", async () => {
    const { service } = makeService(() => ({ data: { sales: { edges: [] } } }));
    await expect(service.refund(validInput)).rejects.toThrow(/Booking not found/);
  });

  it("throws when Peek returns refund errors", async () => {
    const { service } = makeService(
      financeHandler("applyRefundToOrder", {
        data: { applyRefundToOrder: { transactionId: null, errors: [{ code: "X", detail: "nope", value: null }] } },
      }),
    );
    await expect(service.refund(validInput)).rejects.toThrow(/Refund failed: nope/);
  });

  it("rejects an invalid payment id", async () => {
    const { service } = makeService(() => ({}));
    await expect(service.refund({ ...validInput, paymentId: "bad" })).rejects.toThrow(
      /paymentId is required/,
    );
  });
});

describe("BookingService.createInvoiceLink", () => {
  const bookingWithOrder = { ...NODE, order: { id: "o_1" } };

  it("resolves the order and returns the invoice url", async () => {
    const { service, calls } = makeService((query) =>
      query.includes("createInvoiceLink")
        ? { data: { createInvoiceLink: { invoiceLink: { status: "OK", url: "https://inv/1" }, errors: null } } }
        : listing([bookingWithOrder]),
    );

    const result = await service.createInvoiceLink("B-1");
    expect(result).toEqual({ bookingId: "b_1", orderId: "o_1", invoiceLink: "https://inv/1" });
    const input = calls.find((c) => c.query.includes("createInvoiceLink"))!.variables.input;
    expect(input).toEqual({ orderId: "o_1" });
  });

  it("throws when the booking has no order", async () => {
    const { service } = makeService(() => listing([]));
    await expect(service.createInvoiceLink("b_1")).rejects.toThrow(/Booking not found/);
  });

  it("throws when no url is returned", async () => {
    const { service } = makeService((query) =>
      query.includes("createInvoiceLink")
        ? { data: { createInvoiceLink: { invoiceLink: null, errors: [{ code: "X", detail: "no", value: null }] } } }
        : listing([bookingWithOrder]),
    );
    await expect(service.createInvoiceLink("b_1")).rejects.toThrow(/Failed to create invoice link/);
  });

  it("throws when the booking id is blank", async () => {
    const { service } = makeService(() => ({}));
    await expect(service.createInvoiceLink("  ")).rejects.toThrow(/bookingId is required/);
  });
});

// ---- Add-on fixtures + helpers -------------------------------------------

const ADDON: Product = {
  productId: "item-1",
  name: "Safety Gear",
  type: "ADD-ON",
  color: "#FFFFFF",
  tickets: [{ id: "opt-1", name: "Helmet" }],
};

const ADDON_MONEY = { amount: "10.00", currency: "USD", formatted: "$10.00" };

/** Builds a sales add-on item option node. */
function optionNode(overrides: Record<string, unknown> = {}) {
  return {
    refid: "or-1",
    reservationStatus: "CONFIRMED",
    price: ADDON_MONEY,
    itemOptionSnapshot: { id: "opt-1", name: "Helmet" },
    itemSnapshot: { id: "item-1", name: "Safety Gear" },
    ...overrides,
  };
}

/** Builds a sales add-on item node. */
function itemNode(options: object[], overrides: Record<string, unknown> = {}) {
  return {
    id: "it-1",
    refid: "ir-1",
    reservationStatus: "CONFIRMED",
    value: { total: ADDON_MONEY },
    options,
    ...overrides,
  };
}

/** Builds a sales add-on booking node. */
function addonBookingNode(items: object[], overrides: Record<string, unknown> = {}) {
  return {
    id: "b_1",
    displayId: "B-1",
    refid: "bq-1",
    reservationStatus: "CONFIRMED",
    order: { id: "o_1", displayId: "O-1" },
    items,
    ...overrides,
  };
}

/** Wraps booking nodes into a sales add-ons query response. */
function salesAddons(nodes: object[]) {
  return {
    data: {
      sales: {
        pageInfo: { hasNextPage: false, endCursor: null },
        edges: nodes.map((node) => ({ node })),
      },
    },
  };
}

describe("BookingService.addAddon", () => {
  function addonHandler(
    listResponse: unknown,
    overrides: Partial<Record<string, unknown>> = {},
  ): Handler {
    return (query) => {
      if (query.includes("createQuoteFromOrder")) {
        return (
          overrides.createQuote ?? {
            data: {
              createQuoteFromOrder: {
                errors: null,
                quote: { id: "q-1", saleQuotes: [{ refid: "sq-1", reservationStatus: "CONFIRMED" }] },
              },
            },
          }
        );
      }
      if (query.includes("updateQuoteV2")) {
        return overrides.updateQuote ?? { data: { updateQuoteV2: { errors: null, quote: { id: "q-1" } } } };
      }
      if (query.includes("amendOrder")) {
        return overrides.amend ?? { data: { amendOrder: { errors: null, order: { id: "o_1" } } } };
      }
      return listResponse;
    };
  }

  it("derives the order id, reuses an existing refid, and returns updated add-ons", async () => {
    // The add-on is already on the booking (item-1 / refid ir-1), so addAddon
    // reuses ir-1 instead of minting a new add-on refid.
    const list = salesAddons([addonBookingNode([itemNode([optionNode()])])]);
    const { service, calls } = makeService(addonHandler(list), [ADDON]);

    const result = await service.addAddon("B-1", { addonOptionId: "opt-1", quantity: "2" });

    expect(result.updatedBookingAddons).toEqual({
      bookingId: "b_1",
      displayId: "B-1",
      orderId: "o_1",
      addons: [
        {
          addonId: "item-1",
          addonName: "Safety Gear",
          total: ADDON_MONEY,
          addonOptions: [{ addonOptionId: "opt-1", addonOptionName: "Helmet", quantity: 1 }],
        },
      ],
    });

    expect(calls.find((c) => c.query.includes("createQuoteFromOrder"))!.variables.input).toEqual({
      orderId: "o_1",
      quoteInput: {},
    });

    const updateInput = calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: {
        bookingQuotes: Array<{
          refid: string;
          addons: Array<{ itemId: string; refid: string; itemOptions: Array<{ itemOptionId: string }> }>;
        }>;
      };
    };
    const bq = updateInput.quoteInput.bookingQuotes[0]!;
    expect(bq.refid).toBe("sq-1");
    expect(bq.addons[0]!.itemId).toBe("item-1");
    expect(bq.addons[0]!.refid).toBe("ir-1"); // reused existing item refid
    expect(bq.addons[0]!.itemOptions).toHaveLength(2);
    expect(bq.addons[0]!.itemOptions[0]!.itemOptionId).toBe("opt-1");

    expect(calls.find((c) => c.query.includes("amendOrder"))!.variables.input).toEqual({
      quoteId: "q-1",
      orderId: "o_1",
    });
  });

  it("mints a fresh add-on refid when the item is not already on the booking", async () => {
    const list = salesAddons([addonBookingNode([])]);
    const { service, calls } = makeService(addonHandler(list), [ADDON]);

    await service.addAddon("B-1", { addonOptionId: "opt-1", quantity: "1" });

    const updateInput = calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<{ addons: Array<{ refid: string }> }> };
    };
    const refid = updateInput.quoteInput.bookingQuotes[0]!.addons[0]!.refid;
    expect(refid).not.toBe("ir-1");
    expect(refid).toHaveLength(36); // uuid
  });

  it("accepts the deprecated addonId alias", async () => {
    const list = salesAddons([addonBookingNode([])]);
    const { service, calls } = makeService(addonHandler(list), [ADDON]);

    await service.addAddon("B-1", { addonId: "opt-1", quantity: "1" });
    expect(calls.some((c) => c.query.includes("amendOrder"))).toBe(true);
  });

  it("throws when the addon option id is missing", async () => {
    const { service } = makeService(addonHandler(salesAddons([addonBookingNode([])])), [ADDON]);
    await expect(service.addAddon("b_1", { addonOptionId: " ", quantity: "1" })).rejects.toThrow(
      /addonOptionId is required/,
    );
  });

  it.each(["0", "abc", "-1"])("rejects invalid quantity %s", async (quantity) => {
    const { service } = makeService(addonHandler(salesAddons([addonBookingNode([])])), [ADDON]);
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity })).rejects.toThrow(
      /positive integer/,
    );
  });

  it("throws when the add-on cannot be matched", async () => {
    const { service } = makeService(addonHandler(salesAddons([addonBookingNode([])])), []);
    await expect(service.addAddon("b_1", { addonOptionId: "opt-x", quantity: "1" })).rejects.toThrow(
      /Add-on not found/,
    );
  });

  it("throws when the booking is not found", async () => {
    const { service } = makeService(addonHandler(salesAddons([])), [ADDON]);
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /Booking not found/,
    );
  });

  it("throws when more than one booking matches", async () => {
    const list = salesAddons([addonBookingNode([]), addonBookingNode([])]);
    const { service } = makeService(addonHandler(list), [ADDON]);
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /Expected exactly one booking/,
    );
  });

  it("throws when the quote cannot be created", async () => {
    const list = salesAddons([addonBookingNode([])]);
    const { service } = makeService(
      addonHandler(list, { createQuote: { data: { createQuoteFromOrder: { errors: null, quote: null } } } }),
      [ADDON],
    );
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /Failed to create quote from order/,
    );
  });

  it("throws when the quote has no sale quote refid", async () => {
    const list = salesAddons([addonBookingNode([])]);
    const { service } = makeService(
      addonHandler(list, {
        createQuote: { data: { createQuoteFromOrder: { errors: null, quote: { id: "q-1", saleQuotes: [] } } } },
      }),
      [ADDON],
    );
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /Failed to create quote from order/,
    );
  });

  it("throws when the quote update fails", async () => {
    const list = salesAddons([addonBookingNode([])]);
    const { service } = makeService(
      addonHandler(list, { updateQuote: { data: { updateQuoteV2: { errors: [{ code: "X", detail: "no", value: null }], quote: null } } } }),
      [ADDON],
    );
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /Failed to update quote with add-on/,
    );
  });

  it("throws when the order amend fails", async () => {
    const list = salesAddons([addonBookingNode([])]);
    const { service } = makeService(
      addonHandler(list, { amend: { data: { amendOrder: { errors: null, order: null } } } }),
      [ADDON],
    );
    await expect(service.addAddon("b_1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /Failed to amend order with add-on/,
    );
  });
});

describe("BookingService.listAddons", () => {
  function listHandler(nodes: object[]): Handler {
    return () => salesAddons(nodes);
  }

  it("groups live options by add-on item with a quantity count", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([optionNode({ refid: "or-1" }), optionNode({ refid: "or-2" })]),
      ]),
    ];
    const { service } = makeService(listHandler(nodes));

    const result = await service.listAddons("B-1");
    expect(result.bookingId).toBe("b_1");
    expect(result.orderId).toBe("o_1");
    expect(result.addons).toEqual([
      {
        addonId: "item-1",
        addonName: "Safety Gear",
        total: ADDON_MONEY,
        addonOptions: [{ addonOptionId: "opt-1", addonOptionName: "Helmet", quantity: 2 }],
      },
    ]);
  });

  it("drops canceled options and omits fully-canceled add-ons", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([optionNode({ refid: "or-1", reservationStatus: "CANCELED" })]),
      ]),
    ];
    const { service } = makeService(listHandler(nodes));

    const result = await service.listAddons("B-1");
    expect(result.addons).toEqual([]);
  });

  it("uses the booking-level fallback when there are no items", async () => {
    const { service } = makeService(listHandler([addonBookingNode([])]));
    const result = await service.listAddons("B-1");
    expect(result).toEqual({ bookingId: "b_1", displayId: "B-1", orderId: "o_1", addons: [] });
  });

  it("requires a booking id", async () => {
    const { service } = makeService(listHandler([addonBookingNode([])]));
    await expect(service.listAddons("  ")).rejects.toThrow(/bookingId is required/);
  });
});

describe("BookingService.getAddonItems", () => {
  function listHandler(nodes: object[]): Handler {
    return () => salesAddons(nodes);
  }

  it("returns detailed items before grouping, keeping canceled options", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([
          optionNode({ refid: "or-1" }),
          optionNode({ refid: "or-2", reservationStatus: "CANCELED" }),
        ]),
      ]),
    ];
    const { service } = makeService(listHandler(nodes));

    const items = await service.getAddonItems("B-1");

    expect(items).toEqual([
      {
        bookingId: "b_1",
        displayId: "B-1",
        orderId: "o_1",
        total: ADDON_MONEY,
        bookingQuoteRefid: "bq-1",
        bookingQuoteReservationStatus: "CONFIRMED",
        addonItemOptions: [
          {
            itemId: "item-1",
            optionId: "opt-1",
            itemName: "Safety Gear",
            optionName: "Helmet",
            optionRefid: "or-1",
            optionReservationStatus: "CONFIRMED",
            itemReservationStatus: "CONFIRMED",
            itemRefid: "ir-1",
          },
          {
            itemId: "item-1",
            optionId: "opt-1",
            itemName: "Safety Gear",
            optionName: "Helmet",
            optionRefid: "or-2",
            optionReservationStatus: "CANCELED",
            itemReservationStatus: "CONFIRMED",
            itemRefid: "ir-1",
          },
        ],
      },
    ]);
  });

  it("requires a booking id", async () => {
    const { service } = makeService(listHandler([addonBookingNode([])]));
    await expect(service.getAddonItems("  ")).rejects.toThrow(/bookingId is required/);
  });

  it("throws when the booking is not found", async () => {
    const { service } = makeService(listHandler([]));
    await expect(service.getAddonItems("B-1")).rejects.toThrow(/Booking not found/);
  });

  it("throws when more than one booking matches", async () => {
    const { service } = makeService(listHandler([addonBookingNode([]), addonBookingNode([])]));
    await expect(service.getAddonItems("B-1")).rejects.toThrow(/Expected exactly one booking/);
  });
});

describe("BookingService.getById includeAddons", () => {
  it("selects items and embeds grouped addons when includeAddons is true", async () => {
    const node = {
      ...NODE,
      items: [itemNode([optionNode({ refid: "or-1" }), optionNode({ refid: "or-2" })])],
    };
    const { service, calls } = makeService(() => listing([node]));

    const booking = await service.getById("B-1", { includeAddons: true });

    expect(calls[0]!.query).toContain("items {");
    expect(booking?.addons).toEqual([
      {
        addonId: "item-1",
        addonName: "Safety Gear",
        total: ADDON_MONEY,
        addonOptions: [{ addonOptionId: "opt-1", addonOptionName: "Helmet", quantity: 2 }],
      },
    ]);
  });

  it("excludes a canceled add-on option (matches listAddons grouping)", async () => {
    const node = {
      ...NODE,
      items: [itemNode([optionNode({ refid: "or-1", reservationStatus: "CANCELED" })])],
    };
    const { service } = makeService(() => listing([node]));

    const booking = await service.getById("B-1", { includeAddons: true });
    expect(booking?.addons).toEqual([]);
  });

  it("omits the items selection and leaves addons undefined when not requested", async () => {
    const { service, calls } = makeService(() => listing([NODE]));

    const booking = await service.getById("B-1");

    expect(calls[0]!.query).not.toContain("items {");
    expect(booking?.addons).toBeUndefined();
  });
});

describe("BookingService.removeAddon", () => {
  function removeHandler(
    nodes: object[],
    overrides: Partial<Record<string, unknown>> = {},
  ): Handler {
    return (query) => {
      if (query.includes("createQuoteFromOrder")) {
        return (
          overrides.createQuote ?? {
            data: { createQuoteFromOrder: { errors: null, quote: { id: "q-1", saleQuotes: [] } } },
          }
        );
      }
      if (query.includes("updateQuoteV2")) {
        return { data: { updateQuoteV2: { errors: null, quote: { id: "q-1" } } } };
      }
      if (query.includes("amendOrder")) {
        return { data: { amendOrder: { errors: null, order: { id: "o_1" } } } };
      }
      return salesAddons(nodes);
    };
  }

  it("cancels one confirmed option, leaving the add-on confirmed", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([optionNode({ refid: "or-1" }), optionNode({ refid: "or-2" })]),
      ]),
    ];
    const { service, calls } = makeService(removeHandler(nodes));

    await service.removeAddon("B-1", { addonOptionId: "opt-1", quantity: "1" });

    const updateInput = calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: {
        bookingQuotes: Array<{
          refid: string;
          addons: Array<{ refid: string; reservationStatus?: string; itemOptions: Array<{ refid: string; reservationStatus: string }> }>;
        }>;
      };
    };
    const bq = updateInput.quoteInput.bookingQuotes[0]!;
    expect(bq.refid).toBe("bq-1");
    expect(bq.addons[0]!.refid).toBe("ir-1");
    expect(bq.addons[0]!.reservationStatus).toBeUndefined(); // or-2 still live
    expect(bq.addons[0]!.itemOptions).toEqual([{ reservationStatus: "CANCELED", refid: "or-1" }]);
  });

  it("cancels the whole add-on when every option is removed", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([optionNode({ refid: "or-1" }), optionNode({ refid: "or-2" })]),
      ]),
    ];
    const { service, calls } = makeService(removeHandler(nodes));

    await service.removeAddon("B-1", { addonOptionId: "opt-1", quantity: "2" });

    const updateInput = calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<{ addons: Array<{ reservationStatus?: string }> }> };
    };
    expect(updateInput.quoteInput.bookingQuotes[0]!.addons[0]!.reservationStatus).toBe("CANCELED");
  });

  it("cancels across multiple booking items", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([optionNode({ refid: "or-1" })], { id: "it-1", refid: "ir-1" }),
        itemNode([optionNode({ refid: "or-2" })], { id: "it-2", refid: "ir-2" }),
      ]),
    ];
    const { service, calls } = makeService(removeHandler(nodes));

    await service.removeAddon("B-1", { addonOptionId: "opt-1", quantity: "2" });

    const updateInput = calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<{ addons: Array<{ refid: string }> }> };
    };
    const refids = updateInput.quoteInput.bookingQuotes[0]!.addons.map((a) => a.refid).sort();
    expect(refids).toEqual(["ir-1", "ir-2"]);
  });

  it("skips already-canceled options when selecting what to cancel", async () => {
    const nodes = [
      addonBookingNode([
        itemNode([
          optionNode({ refid: "or-1", reservationStatus: "CANCELED" }),
          optionNode({ refid: "or-2" }),
        ]),
      ]),
    ];
    const { service, calls } = makeService(removeHandler(nodes));

    await service.removeAddon("B-1", { addonOptionId: "opt-1", quantity: "1" });

    const updateInput = calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<{ addons: Array<{ itemOptions: Array<{ refid: string }> }> }> };
    };
    expect(updateInput.quoteInput.bookingQuotes[0]!.addons[0]!.itemOptions).toEqual([
      { reservationStatus: "CANCELED", refid: "or-2" },
    ]);
  });

  it("throws when no matching confirmed option is found", async () => {
    const nodes = [addonBookingNode([itemNode([optionNode({ reservationStatus: "CANCELED" })])])];
    const { service } = makeService(removeHandler(nodes));
    await expect(service.removeAddon("B-1", { addonOptionId: "opt-1", quantity: "1" })).rejects.toThrow(
      /No confirmed add-on option/,
    );
  });

  it("validates the addon option id and quantity", async () => {
    const { service } = makeService(removeHandler([addonBookingNode([])]));
    await expect(service.removeAddon("B-1", { quantity: "1" })).rejects.toThrow(
      /addonOptionId is required/,
    );
    await expect(service.removeAddon("B-1", { addonOptionId: "opt-1", quantity: "x" })).rejects.toThrow(
      /positive integer/,
    );
  });
});

describe("BookingService.create", () => {
  const validCreate = {
    activityId: "act-1",
    availabilityTimeId: "avail-1",
    tickets: [{ resourceOptionId: "r1", quantity: 2 }],
    guest: { name: "Ada", email: "ada@example.com" },
  };

  const orderSale = {
    id: "b_1",
    displayId: "B-1",
    balance: { total: { amount: "100.00", currency: "USD", formatted: "$100.00" } },
  };

  function createHandler(overrides: Partial<Record<string, unknown>> = {}): Handler {
    return (query) => {
      if (query.includes("channels")) {
        return overrides.channels ?? { data: { channels: [] } };
      }
      if (query.includes("createQuoteV2")) {
        return overrides.quote ?? { data: { createQuoteV2: { errors: null, quote: { id: "q-1" } } } };
      }
      if (query.includes("createOrderFromQuote")) {
        return (
          overrides.order ?? {
            data: { createOrderFromQuote: { errors: null, order: { id: "o_1", sales: [orderSale] } } }
          }
        );
      }
      if (query.includes("applyPaymentToOrder")) {
        return overrides.payment ?? { data: { applyPaymentToOrder: { transactionId: "tx-1", errors: null } } };
      }
      return {};
    };
  }

  it("creates a booking via quote then order", async () => {
    const { service, calls } = makeService(createHandler());

    const result = await service.create({ ...validCreate, operatorNotes: "VIP" });
    expect(result).toEqual({
      orderId: "o_1",
      bookingId: "b_1",
      displayId: "B-1",
      balanceAmount: "100.00",
      balanceCurrency: "USD",
      balanceFormatted: "$100.00",
    });

    const quoteInput = (calls.find((c) => c.query.includes("createQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<Record<string, unknown>>; source?: unknown };
    }).quoteInput;
    const bq = quoteInput.bookingQuotes[0] as {
      activityId: string;
      availabilityTimeId: string;
      tickets: Array<{ resourceOptionId: string }>;
      skipCustomerEmail: boolean;
      operatorNotes: string;
      guest: Record<string, unknown>;
    };
    expect(bq.activityId).toBe("act-1");
    expect(bq.availabilityTimeId).toBe("avail-1");
    expect(bq.tickets).toHaveLength(2);
    expect(bq.tickets[0]!.resourceOptionId).toBe("r1");
    expect(bq.skipCustomerEmail).toBe(false);
    expect(bq.operatorNotes).toBe("VIP");
    expect(bq.guest).toMatchObject({ name: "Ada", email: "ada@example.com", optinMarketing: false });
    expect(quoteInput.source).toBeUndefined();
    expect(calls.find((c) => c.query.includes("createOrderFromQuote"))!.variables.input).toEqual({
      quoteId: "q-1",
    });
    expect(calls.every((c) => !c.query.includes("applyPaymentToOrder"))).toBe(true);
  });

  function quoteTickets(calls: RecordedCall[]) {
    const quoteInput = (calls.find((c) => c.query.includes("createQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<{ tickets: Array<Record<string, unknown>> }> };
    }).quoteInput;
    return quoteInput.bookingQuotes[0]!.tickets;
  }

  it("splits listPrice across tickets in the activity currency", async () => {
    const product = { productId: "act-1", currency: "EUR" } as unknown as Product;
    const { service, calls } = makeService(createHandler(), [product]);

    await service.create({
      ...validCreate,
      tickets: [{ resourceOptionId: "r1", quantity: 3 }],
      listPrice: "10.00",
    });

    expect(quoteTickets(calls).map((t) => t.price)).toEqual([
      { amount: "3.33", currency: "EUR" },
      { amount: "3.33", currency: "EUR" },
      { amount: "3.34", currency: "EUR" },
    ]);
  });

  it("distributes the list price across multiple ticket lines in order", async () => {
    const product = { productId: "act-1", currency: "EUR" } as unknown as Product;
    const { service, calls } = makeService(createHandler(), [product]);

    await service.create({
      ...validCreate,
      tickets: [
        { resourceOptionId: "r1", quantity: 2 },
        { resourceOptionId: "r2", quantity: 1 },
      ],
      listPrice: "10.00",
    });

    expect(quoteTickets(calls)).toEqual([
      expect.objectContaining({ resourceOptionId: "r1", price: { amount: "3.33", currency: "EUR" } }),
      expect.objectContaining({ resourceOptionId: "r1", price: { amount: "3.33", currency: "EUR" } }),
      expect.objectContaining({ resourceOptionId: "r2", price: { amount: "3.34", currency: "EUR" } }),
    ]);
  });

  it("falls back to USD when the activity currency can't be resolved", async () => {
    const { service, calls } = makeService(createHandler(), []); // no products

    await service.create({ ...validCreate, listPrice: "10" }); // validCreate has quantity 2

    expect(quoteTickets(calls).map((t) => t.price)).toEqual([
      { amount: "5.00", currency: "USD" },
      { amount: "5.00", currency: "USD" },
    ]);
  });

  it("omits the ticket price when no listPrice is given", async () => {
    const { service, calls } = makeService(createHandler());
    await service.create(validCreate);
    expect(quoteTickets(calls).every((t) => t.price === undefined)).toBe(true);
  });

  it("throws on an invalid listPrice before any network call", async () => {
    const { service, calls } = makeService(createHandler());
    await expect(service.create({ ...validCreate, listPrice: "abc" })).rejects.toThrow(
      /positive number/,
    );
    expect(calls).toHaveLength(0);
  });

  function quotePromoCodes(calls: RecordedCall[]) {
    const quoteInput = (calls.find((c) => c.query.includes("createQuoteV2"))!.variables.input as {
      quoteInput: { promoCodes?: Array<{ code: string; refid: string; isEnabled: boolean }> };
    }).quoteInput;
    return quoteInput.promoCodes;
  }

  it("attaches a promo code to the quote as an enabled code with a fresh refid", async () => {
    const { service, calls } = makeService(createHandler());

    await service.create({ ...validCreate, promoCode: "SAVE10" });

    const promoCodes = quotePromoCodes(calls)!;
    expect(promoCodes).toHaveLength(1);
    expect(promoCodes[0]!.code).toBe("SAVE10");
    expect(promoCodes[0]!.isEnabled).toBe(true);
    // refid is a freshly generated UUID.
    expect(promoCodes[0]!.refid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("trims surrounding whitespace from the promo code", async () => {
    const { service, calls } = makeService(createHandler());

    await service.create({ ...validCreate, promoCode: "  SAVE10  " });

    expect(quotePromoCodes(calls)![0]!.code).toBe("SAVE10");
  });

  it.each([
    ["omitted", undefined],
    ["null", null],
    ["empty", ""],
    ["whitespace-only", "   "],
  ])("sends no promoCodes when the promo code is %s", async (_label, promoCode) => {
    const { service, calls } = makeService(createHandler());

    await service.create({ ...validCreate, promoCode });

    expect(quotePromoCodes(calls)).toBeUndefined();
  });

  it("rejects a malformed guest email before any network call", async () => {
    const { service, calls } = makeService(createHandler());
    await expect(
      service.create({ ...validCreate, guest: { name: "Ada", email: "not-an-email" } }),
    ).rejects.toMatchObject({ name: "InvalidInputError", code: "INVALID_EMAIL" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a promo code combined with parentOrderId before any network call", async () => {
    const { service, calls } = makeService(createHandler());

    await expect(
      service.create({ ...validCreate, promoCode: "SAVE10", parentOrderId: "o_parent" }),
    ).rejects.toThrow(/promoCode cannot be combined with parentOrderId/);
    expect(calls).toHaveLength(0);
  });

  it("allows parentOrderId when the promo code is only whitespace", async () => {
    const { service } = makeService(amendHandler());

    await expect(
      service.create({ ...validCreate, promoCode: "   ", parentOrderId: "o_parent" }),
    ).resolves.toBeDefined();
  });

  // A channels payload carrying one channel (`chn_1`) with one agent
  // (`chnag_1`) — used to validate a supplied `resellerId`.
  const CHANNELS = {
    data: {
      channels: [
        {
          id: "chn_1",
          name: "Acme Tours",
          notes: null,
          pricingModel: "NET",
          state: "ACTIVE",
          type: "RESELLER",
          agents: { edges: [{ node: { id: "chnag_1", email: null, name: "Agent A", internalNotes: null, phone: null } }] },
        },
      ],
    },
  };

  function quoteChannelId(calls: RecordedCall[]) {
    const quoteInput = (calls.find((c) => c.query.includes("createQuoteV2"))!.variables.input as {
      quoteInput: { channelId?: string };
    }).quoteInput;
    return quoteInput.channelId;
  }

  it("sends a validated channel resellerId as quoteInput.channelId", async () => {
    const { service, calls } = makeService(createHandler({ channels: CHANNELS }));

    await service.create({ ...validCreate, resellerId: "chn_1" });

    expect(quoteChannelId(calls)).toBe("chn_1");
  });

  it("validates and sends an agent-level resellerId (chnag_…)", async () => {
    const { service, calls } = makeService(createHandler({ channels: CHANNELS }));

    await service.create({ ...validCreate, resellerId: "chnag_1" });

    expect(quoteChannelId(calls)).toBe("chnag_1");
  });

  it("throws on an unknown resellerId without creating a quote", async () => {
    const { service, calls } = makeService(createHandler({ channels: CHANNELS }));

    await expect(service.create({ ...validCreate, resellerId: "chn_nope" })).rejects.toThrow(
      /resellerId 'chn_nope' is not a known reseller channel or agent/,
    );
    expect(calls.every((c) => !c.query.includes("createQuoteV2"))).toBe(true);
  });

  it("rejects resellerId combined with parentOrderId before any network call", async () => {
    const { service, calls } = makeService(createHandler({ channels: CHANNELS }));

    await expect(
      service.create({ ...validCreate, resellerId: "chn_1", parentOrderId: "o_parent" }),
    ).rejects.toThrow(/resellerId cannot be combined with parentOrderId/);
    expect(calls).toHaveLength(0);
  });

  it("omits channelId and never queries channels when resellerId is not set", async () => {
    const { service, calls } = makeService(createHandler({ channels: CHANNELS }));

    await service.create(validCreate);

    expect(quoteChannelId(calls)).toBeUndefined();
    expect(calls.every((c) => !c.query.includes("channels"))).toBe(true);
  });

  // Handler for the amend path (createQuoteFromOrder → updateQuoteV2 →
  // amendOrder). The amended order echoes the booking-quote refid the service
  // generated (captured off the updateQuoteV2 call) back on the new Booking sale,
  // alongside an unrelated pre-existing booking, so the service must select by
  // refid rather than list position.
  function amendHandler(overrides: Partial<Record<string, unknown>> = {}): Handler {
    let bookingRefid = "";
    return (query, variables) => {
      if (query.includes("createQuoteFromOrder")) {
        return { data: { createQuoteFromOrder: { errors: null, quote: { id: "aq-1", saleQuotes: [] } } } };
      }
      if (query.includes("updateQuoteV2")) {
        const input = (variables as { input: { quoteInput: { bookingQuotes: Array<{ refid: string }> } } }).input;
        bookingRefid = input.quoteInput.bookingQuotes[0]!.refid;
        return overrides.update ?? { data: { updateQuoteV2: { errors: null, quote: { id: "aq-1" } } } };
      }
      if (query.includes("amendOrder")) {
        return (
          overrides.amend ?? {
            data: {
              amendOrder: {
                errors: null,
                order: {
                  id: "o_parent",
                  sales: [
                    // A pre-existing booking that must NOT be picked.
                    { __typename: "Booking", id: "b_old", displayId: "B-OLD", refid: "refid-old", balance: { total: { amount: "100.00", currency: "USD", formatted: "$100.00" } } },
                    { __typename: "Booking", id: "b_new", displayId: "B-NEW", refid: bookingRefid, balance: { total: { amount: "40.00", currency: "USD", formatted: "$40.00" } } },
                  ],
                },
              },
            },
          }
        );
      }
      if (query.includes("applyPaymentToOrder")) {
        return overrides.payment ?? { data: { applyPaymentToOrder: { transactionId: "tx-amend", errors: null } } };
      }
      return {};
    };
  }

  it("attaches to an existing order via the amend path, selecting the new booking by refid", async () => {
    const { service, calls } = makeService(amendHandler());

    const result = await service.create({ ...validCreate, parentOrderId: "o_parent" });

    // The new order path (createQuoteV2 → createOrderFromQuote) is never used.
    expect(calls.every((c) => !c.query.includes("createQuoteV2"))).toBe(true);
    expect(calls.every((c) => !c.query.includes("createOrderFromQuote"))).toBe(true);
    // The amend chain ran, bound to the order.
    expect(calls.find((c) => c.query.includes("createQuoteFromOrder"))!.variables.input).toEqual({
      orderId: "o_parent",
      quoteInput: {},
    });
    expect(calls.find((c) => c.query.includes("amendOrder"))!.variables.input).toEqual({
      quoteId: "aq-1",
      orderId: "o_parent",
    });

    // Resolved from the Booking whose refid matched (b_new), not list position.
    expect(result).toEqual({
      orderId: "o_parent",
      bookingId: "b_new",
      displayId: "B-NEW",
      balanceAmount: "40.00",
      balanceCurrency: "USD",
      balanceFormatted: "$40.00",
    });
  });

  it("stamps reservationStatus CONFIRMED at the booking and ticket level on the amend quote", async () => {
    const { service, calls } = makeService(amendHandler());
    await service.create({ ...validCreate, parentOrderId: "o_parent" });

    const bq = (calls.find((c) => c.query.includes("updateQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<{ reservationStatus: string; tickets: Array<{ reservationStatus: string }> }> };
    }).quoteInput.bookingQuotes[0]!;
    expect(bq.reservationStatus).toBe("CONFIRMED");
    expect(bq.tickets.every((t) => t.reservationStatus === "CONFIRMED")).toBe(true);
  });

  it("marks the amended booking paid using its own balance", async () => {
    const { service, calls } = makeService(amendHandler());
    const result = await service.create({
      ...validCreate,
      parentOrderId: "o_parent",
      markAsPaid: true,
      idempotencyKey: "k1",
    });
    expect(result.transactionId).toBe("tx-amend");
    const payInput = calls.find((c) => c.query.includes("applyPaymentToOrder"))!.variables.input;
    expect(payInput).toMatchObject({
      amount: { amount: "40.00", currency: "USD" }, // B's balance, not the order total
      orderId: "o_parent",
      scopedTo: ["b_new"],
    });
  });

  it("hard-fails when the amended order has no booking matching the refid", async () => {
    const amend = {
      data: {
        amendOrder: {
          errors: null,
          order: { id: "o_parent", sales: [{ __typename: "Booking", id: "b_old", displayId: "B-OLD", refid: "refid-old", balance: null }] },
        },
      },
    };
    const { service } = makeService(amendHandler({ amend }));
    await expect(service.create({ ...validCreate, parentOrderId: "o_parent" })).rejects.toThrow(
      /did not contain a booking matching/,
    );
  });

  it("throws when the amend order step fails", async () => {
    const amend = { data: { amendOrder: { errors: [{ code: "stale_quote", detail: "x", value: null }], order: null } } };
    const { service } = makeService(amendHandler({ amend }));
    await expect(service.create({ ...validCreate, parentOrderId: "o_parent" })).rejects.toThrow(
      /Failed to amend order/,
    );
  });

  const q = (over: Partial<CustomQuestion>): CustomQuestion => ({
    id: "cq_x",
    order: 1,
    isRequired: false,
    questionText: "Question",
    hintText: null,
    questionType: "TEXT",
    internalLabel: null,
    perGuest: false,
    defaultValue: null,
    options: [],
    ...over,
  });

  const QUESTIONS: CustomQuestion[] = [
    q({ id: "cq_check", questionText: "Adult Only?", questionType: "CHECK_BOX" }),
    q({ id: "cq_text", questionText: "Dietary Notes", questionType: "TEXT" }),
    q({
      id: "cq_pick",
      questionText: "Pickup Spot",
      questionType: "SELECT_ONE",
      options: [
        { id: "cqao_a", order: 1, value: "Option A" },
        { id: "cqao_b", order: 2, value: "Option B" },
      ],
    }),
  ];

  function bookingQuoteOf(calls: RecordedCall[]): Record<string, unknown> {
    const input = calls.find((c) => c.query.includes("createQuoteV2"))!.variables.input as {
      quoteInput: { bookingQuotes: Array<Record<string, unknown>> };
    };
    return input.quoteInput.bookingQuotes[0]!;
  }

  it("resolves custom-question answers (by id and text) onto the quote", async () => {
    const { service, calls } = makeService(createHandler(), [], undefined, QUESTIONS);

    await service.create({
      ...validCreate,
      customQuestionAnswers: [
        { questionIdOrText: "cq_text", value: "No nuts" },
        { questionIdOrText: "Adult Only?", value: "yes" }, // text match → checkbox
        { questionIdOrText: "cq_pick", value: "option b" }, // fuzzy option label
      ],
    });

    const answers = bookingQuoteOf(calls).questionAnswers as Array<Record<string, unknown>>;
    expect(answers).toHaveLength(3);
    expect(answers[0]).toMatchObject({ questionId: "cq_text", questionAnswerText: "No nuts" });
    expect(answers[1]).toMatchObject({
      questionId: "cq_check",
      isChecked: true,
      questionAnswerText: "Yes",
    });
    expect(answers[2]).toMatchObject({
      questionId: "cq_pick",
      questionAnswerOptionId: "cqao_b",
      questionAnswerText: "Option B",
    });
    // Each answer carries a fresh, unique refid.
    const refids = answers.map((a) => a.refid as string);
    expect(refids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
    expect(new Set(refids).size).toBe(3);
  });

  it("omits questionAnswers when none are supplied", async () => {
    const { service, calls } = makeService(createHandler(), [], undefined, QUESTIONS);
    await service.create({ ...validCreate });
    expect(bookingQuoteOf(calls).questionAnswers).toBeUndefined();
  });

  it("fails an unmatched question before making a quote", async () => {
    const { service, calls } = makeService(createHandler(), [], undefined, QUESTIONS);
    await expect(
      service.create({
        ...validCreate,
        customQuestionAnswers: [{ questionIdOrText: "cq_missing", value: "x" }],
      }),
    ).rejects.toThrow(/No custom question matches id/);
    expect(calls.every((c) => !c.query.includes("createQuoteV2"))).toBe(true);
  });

  it("fails an invalid checkbox value before making a quote", async () => {
    const { service, calls } = makeService(createHandler(), [], undefined, QUESTIONS);
    await expect(
      service.create({
        ...validCreate,
        customQuestionAnswers: [{ questionIdOrText: "cq_check", value: "maybe" }],
      }),
    ).rejects.toThrow(/must be yes\/no\/true\/false/);
    expect(calls.every((c) => !c.query.includes("createQuoteV2"))).toBe(true);
  });

  it("rejects a per-guest question before making a quote", async () => {
    const perGuest = [q({ id: "cq_pg", questionText: "Waiver", questionType: "TEXT", perGuest: true })];
    const { service, calls } = makeService(createHandler(), [], undefined, perGuest);
    await expect(
      service.create({
        ...validCreate,
        customQuestionAnswers: [{ questionIdOrText: "cq_pg", value: "x" }],
      }),
    ).rejects.toThrow(/not yet supported/);
    expect(calls.every((c) => !c.query.includes("createQuoteV2"))).toBe(true);
  });

  it("requireRequiredQuestions fails when a required question is unanswered", async () => {
    const required = [
      q({ id: "cq_req", questionText: "Dietary Notes", questionType: "TEXT", isRequired: true }),
    ];
    const { service, calls } = makeService(createHandler(), [], undefined, required);
    await expect(
      service.create({ ...validCreate, requireRequiredQuestions: true }),
    ).rejects.toThrow(/\(cq_req\) is required but was not answered/);
    expect(calls.every((c) => !c.query.includes("createQuoteV2"))).toBe(true);
  });

  it("requireRequiredQuestions passes when the required question is answered", async () => {
    const required = [
      q({ id: "cq_req", questionText: "Dietary Notes", questionType: "TEXT", isRequired: true }),
    ];
    const { service, calls } = makeService(createHandler(), [], undefined, required);
    await service.create({
      ...validCreate,
      requireRequiredQuestions: true,
      customQuestionAnswers: [{ questionIdOrText: "cq_req", value: "vegan" }],
    });
    const answers = bookingQuoteOf(calls).questionAnswers as Array<Record<string, unknown>>;
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ questionId: "cq_req", questionAnswerText: "vegan" });
  });

  it("requireRequiredQuestions omits questionAnswers when nothing is required or answered", async () => {
    const { service, calls } = makeService(createHandler(), [], undefined, QUESTIONS);
    await service.create({ ...validCreate, requireRequiredQuestions: true });
    expect(bookingQuoteOf(calls).questionAnswers).toBeUndefined();
  });

  // Builds a service whose productService counts getCustomQuestions calls, so we
  // can assert the fetch is skipped when acceptAllCustomQuestionIds allows it.
  function makeServiceCountingQuestions(customQuestions: CustomQuestion[]): {
    service: BookingService;
    calls: RecordedCall[];
    questionFetchCount: () => number;
  } {
    const calls: RecordedCall[] = [];
    const handler = createHandler();
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      calls.push({ query: body.query as string, variables: body.variables });
      return { status: 200, ok: true, text: async () => JSON.stringify(handler(body.query, body.variables)) } as unknown as Response;
    }) as unknown as typeof fetch;
    let fetchCount = 0;
    const productService = {
      getAllProducts: async () => [],
      getCustomQuestions: async () => {
        fetchCount += 1;
        return customQuestions;
      },
    } as unknown as ProductService;
    const client = new GraphQLClient({
      baseApiUrl: "https://gw.test/gql/app-1",
      endpoints: peekApiEndpoints(false),
      gatewayKey: "gw-key",
      getToken: () => "tok",
      retryDelaysMs: [],
      logger: noopLogger,
      fetchFn,
    });
    return {
      service: new BookingService(client, { productService, resellerService: new ResellerService(client) }, { accessOptions: { fullCustomerAccess: true } }),
      calls,
      questionFetchCount: () => fetchCount,
    };
  }

  it("acceptAllCustomQuestionIds accepts an unknown id and skips the questions fetch", async () => {
    const { service, calls, questionFetchCount } = makeServiceCountingQuestions(QUESTIONS);
    await service.create({
      ...validCreate,
      acceptAllCustomQuestionIds: true,
      customQuestionAnswers: [{ questionIdOrText: "cq_notinlist", value: "free text" }],
    });
    // Every answer was by id, so the activity's questions were never fetched.
    expect(questionFetchCount()).toBe(0);
    const answers = bookingQuoteOf(calls).questionAnswers as Array<Record<string, unknown>>;
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({
      questionId: "cq_notinlist",
      questionAnswerText: "free text",
    });
  });

  it("acceptAllCustomQuestionIds still fetches questions to resolve a by-name answer", async () => {
    const { service, calls, questionFetchCount } = makeServiceCountingQuestions(QUESTIONS);
    await service.create({
      ...validCreate,
      acceptAllCustomQuestionIds: true,
      customQuestionAnswers: [
        { questionIdOrText: "cq_unknown", value: "blind" }, // accepted as text
        { questionIdOrText: "Dietary Notes", value: "vegan" }, // needs the list
      ],
    });
    expect(questionFetchCount()).toBe(1);
    const answers = bookingQuoteOf(calls).questionAnswers as Array<Record<string, unknown>>;
    expect(answers).toHaveLength(2);
    expect(answers[0]).toMatchObject({ questionId: "cq_unknown", questionAnswerText: "blind" });
    expect(answers[1]).toMatchObject({ questionId: "cq_text", questionAnswerText: "vegan" });
  });

  it.each(["o_abc123", "O-123ABC"])("accepts a valid parentOrderId: %s", async (parentOrderId) => {
    const { service } = makeService(amendHandler());
    await expect(service.create({ ...validCreate, parentOrderId })).resolves.toBeDefined();
  });

  // Rejected: no prefix, mismatched case/separator, or a booking id.
  it.each(["ord-parent", "o-Ab123", "b_abc123"])(
    "rejects an invalid parentOrderId: %s",
    async (parentOrderId) => {
      const { service } = makeService(createHandler());
      await expect(service.create({ ...validCreate, parentOrderId })).rejects.toThrow(
        /valid order id/,
      );
    },
  );

  it("marks the booking paid with the full balance", async () => {
    const { service, calls } = makeService(createHandler());
    const result = await service.create({ ...validCreate, markAsPaid: true, idempotencyKey: "k1" });
    expect(result.transactionId).toBe("tx-1");
    const payInput = calls.find((c) => c.query.includes("applyPaymentToOrder"))!.variables.input;
    expect(payInput).toMatchObject({
      amount: { amount: "100.00", currency: "USD" },
      orderId: "o_1",
      paymentSourceId: "custom/other",
      idempotencyKey: "k1",
      customerMessage: "Marked as paid",
      scopedTo: ["b_1"],
    });
  });

  it("marks the booking paid with a partial amount", async () => {
    const { service, calls } = makeService(createHandler());
    await service.create({ ...validCreate, markAsPaid: true, markAsPaidAmount: "50", idempotencyKey: "k1" });
    const payInput = calls.find((c) => c.query.includes("applyPaymentToOrder"))!.variables.input as {
      amount: { amount: string };
    };
    expect(payInput.amount.amount).toBe("50.00");
  });

  it("throws when the quote fails", async () => {
    const { service } = makeService(createHandler({ quote: { data: { createQuoteV2: { errors: null, quote: null } } } }));
    await expect(service.create(validCreate)).rejects.toThrow(/Failed to create quote/);
  });

  it("throws when the order has errors", async () => {
    const { service } = makeService(
      createHandler({ order: { data: { createOrderFromQuote: { errors: [{ code: "X", detail: "no", value: null }], order: null } } } }),
    );
    await expect(service.create(validCreate)).rejects.toThrow(/Failed to create order from quote/);
  });

  it("throws when the order has no sales", async () => {
    const { service } = makeService(
      createHandler({ order: { data: { createOrderFromQuote: { errors: null, order: { id: "o_1", sales: [] } } } } }),
    );
    await expect(service.create(validCreate)).rejects.toThrow(/no sales found/);
  });

  it("throws when marking paid fails", async () => {
    const { service } = makeService(
      createHandler({ payment: { data: { applyPaymentToOrder: { transactionId: null, errors: [{ code: "X", detail: "no", value: null }] } } } }),
    );
    await expect(
      service.create({ ...validCreate, markAsPaid: true, idempotencyKey: "k1" }),
    ).rejects.toThrow(/Failed to mark booking as paid/);
  });

  it.each([
    [{ ...validCreate, activityId: "" }, /activityId is required/],
    [{ ...validCreate, availabilityTimeId: "" }, /availabilityTimeId is required/],
    [{ ...validCreate, tickets: [] }, /at least one ticket/],
    [{ ...validCreate, tickets: [{ resourceOptionId: "r1", quantity: 0 }] }, /positive quantity/],
    [{ ...validCreate, guest: { name: "" } }, /guest name is required/],
    [{ ...validCreate, markAsPaid: true }, /idempotencyKey is required when markAsPaid/],
  ])("rejects invalid input (%#)", async (input, pattern) => {
    const { service } = makeService(createHandler());
    await expect(service.create(input)).rejects.toThrow(pattern);
  });
});

describe("BookingService access options (fullCustomerAccess)", () => {
  const NO_PII: AccessOptions = { fullCustomerAccess: false };

  it("defaults to PII off when no access options are provided", async () => {
    // makeService defaults to fullCustomerAccess:true, so construct one directly here.
    const calls: RecordedCall[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      calls.push({ query: body.query as string, variables: body.variables });
      return { status: 200, ok: true, text: async () => JSON.stringify({}) } as unknown as Response;
    }) as unknown as typeof fetch;
    const client = new GraphQLClient({
      baseApiUrl: "https://gw.test/gql/app-1",
      endpoints: peekApiEndpoints(false),
      gatewayKey: "gw-key",
      getToken: () => "tok",
      retryDelaysMs: [],
      logger: noopLogger,
      fetchFn,
    });
    const productService = { getAllProducts: async () => [] } as unknown as ProductService;
    const service = new BookingService(client, { productService, resellerService: new ResellerService(client) });
    await expect(service.getPaymentsOnFile("b_1")).rejects.toThrow(PiiAccessDisabledError);
    expect(calls).toHaveLength(0);
  });

  it("requests no PII fields and nulls PII on the result for getById", async () => {
    const { service, calls } = makeService(() => listing([NODE]), [], NO_PII);
    const booking = await service.getById("b_1");
    const query = calls[0]!.query;
    expect(query).not.toContain("bookingPortalUrl");
    expect(query).not.toContain("primaryGuest { name");
    expect(query).not.toContain("questionAnswers");
    expect(booking?.customerName).toBe("");
    expect(booking?.customerEmail).toBeNull();
    expect(booking?.portalUrl).toBeNull();
  });

  it("returns guests without identity fields for getGuests", async () => {
    const { service, calls } = makeService(
      () => ({
        data: {
          sales: {
            edges: [
              {
                node: {
                  displayId: "B-1",
                  id: "b_1",
                  primaryGuest: { id: "g1" },
                  bookingGuests: [{ id: "g1", isParticipant: true }],
                },
              },
            ],
          },
        },
      }),
      [],
      NO_PII,
    );
    const guests = await service.getGuests("b_1");
    expect(guests[0]!.id).toBe("g1");
    expect(guests[0]!.name).toBeNull();
    expect(guests[0]!.email).toBeNull();
    expect(calls[0]!.query).not.toContain("dateOfBirth");
    expect(calls[0]!.query).not.toContain("fieldResponses");
  });

  it.each<[string, (s: BookingService) => Promise<unknown>]>([
    ["getPaymentsOnFile", (s) => s.getPaymentsOnFile("b_1")],
    [
      "makePayment",
      (s) =>
        s.makePayment({
          bookingId: "b_1",
          paymentSourceId: "ps_1",
          amount: "1.00",
          currency: "USD",
          idempotencyKey: "k",
        }),
    ],
    [
      "refund",
      (s) =>
        s.refund({
          bookingId: "b_1",
          paymentId: "pmt_1",
          amount: "1.00",
          currency: "USD",
          idempotencyKey: "k",
        }),
    ],
    ["createInvoiceLink", (s) => s.createInvoiceLink("b_1")],
    ["addAddon", (s) => s.addAddon("b_1", { addonOptionId: "io_1", quantity: "1" })],
    ["removeAddon", (s) => s.removeAddon("b_1", { addonOptionId: "io_1", quantity: "1" })],
  ])("disables %s and makes no network call when fullCustomerAccess is false", async (_op, call) => {
    const { service, calls } = makeService(() => ({}), [], NO_PII);
    await expect(call(service)).rejects.toThrow(PiiAccessDisabledError);
    expect(calls).toHaveLength(0);
  });

  it("still allows create with markAsPaid when fullCustomerAccess is false", async () => {
    const handler: Handler = (query) => {
      if (query.includes("createQuoteV2")) {
        return { data: { createQuoteV2: { errors: null, quote: { id: "q-1" } } } };
      }
      if (query.includes("createOrderFromQuote")) {
        return {
          data: {
            createOrderFromQuote: {
              errors: null,
              order: {
                id: "o_1",
                sales: [
                  {
                    id: "b_1",
                    displayId: "B-1",
                    balance: { total: { amount: "100.00", currency: "USD", formatted: "$100.00" } },
                  },
                ],
              },
            },
          },
        };
      }
      if (query.includes("applyPaymentToOrder")) {
        return { data: { applyPaymentToOrder: { transactionId: "tx-1", errors: null } } };
      }
      return {};
    };
    const { service } = makeService(handler, [], NO_PII);
    const result = await service.create({
      activityId: "act-1",
      availabilityTimeId: "avail-1",
      tickets: [{ resourceOptionId: "r1", quantity: 1 }],
      guest: { name: "Ada" },
      markAsPaid: true,
      idempotencyKey: "k1",
    });
    expect(result.transactionId).toBe("tx-1");
  });
});
