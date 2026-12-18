import { describe, expect, it } from "vitest";

import { PeekGraphQLError } from "../src/errors.js";

describe("PeekGraphQLError", () => {
  it("appends the first GraphQL error message to .message", () => {
    const graphqlErrors = [
      { message: 'Field "types" is not defined by type "SalesFilter"' },
      { message: "second error" },
    ];
    const error = new PeekGraphQLError(graphqlErrors);

    expect(error.message).toBe(
      'GraphQL request failed: Field "types" is not defined by type "SalesFilter"',
    );
    expect(error.graphqlErrors).toBe(graphqlErrors);
    expect(error.name).toBe("PeekGraphQLError");
  });

  it("falls back to the base message when no error detail is present", () => {
    expect(new PeekGraphQLError([]).message).toBe("GraphQL request failed");
    expect(new PeekGraphQLError([{ noMessage: true }]).message).toBe("GraphQL request failed");
    expect(new PeekGraphQLError([{ message: "   " }]).message).toBe("GraphQL request failed");
  });

  it("honors an explicit message override", () => {
    expect(new PeekGraphQLError([{ message: "ignored" }], "custom").message).toBe("custom");
  });
});
