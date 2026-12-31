/**
 * @copyright Thomas Foster
 *
 * The bounded list-input schemas (`src/Bounded.ts`), ported from the
 * applications:
 *
 * - pagination — preferenceflow `packages/models/tests/inputs.test.ts` (the
 *   defaulted window) and website / gardeneria `ListInput` (the required
 *   window, `requiredPagination`), plus the pagination cases of website /
 *   gardeneria `packages/models/tests/sort.test.ts` (the `?sort=` grammar is
 *   effect-jsonapi's, not ported here);
 * - `IdList` — gardeneria `packages/models/tests/publications-model.test.ts`.
 *
 * The "FlatQuery parity" cases pin the behaviour effect-jsonapi's
 * `FlatQuery` (main, 2026-09-25) has for the same exports, so its interim
 * copies can move here as an import change.
 *
 * @module tests/Bounded
 */

import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Record from "effect/Record";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Bounded } from "@thomasfosterau/effect-ext";

const firstText = "00000000-0000-4000-8000-000000000000";
const secondText = "00000000-0000-4000-8000-000000000001";

const accepts = (schema: Schema.Codec<unknown, unknown>, value: Schema.Json): boolean =>
  Exit.isSuccess(Schema.decodeExit(schema)(value));

const message = (schema: Schema.Codec<unknown, unknown>, value: Schema.Json): string =>
  Exit.match(Schema.decodeExit(schema)(value), {
    onFailure: (cause) => String(cause),
    onSuccess: () => "",
  });

describe("NonNegative", () => {
  it("allows zero and rejects negatives and non-finite values", () => {
    expect(accepts(Bounded.NonNegative, 0)).toBe(true);
    expect(accepts(Bounded.NonNegative, 2.5)).toBe(true);
    expect(accepts(Bounded.NonNegative, -1)).toBe(false);
    expect(accepts(Bounded.NonNegative, Number.POSITIVE_INFINITY)).toBe(false);
    expect(accepts(Bounded.NonNegative, Number.NaN)).toBe(false);
  });
});

describe("pageLimit / PageOffset", () => {
  // preferenceflow caps its lists at 100, website and gardeneria at 1000.
  it.each([
    [100, 101],
    [1000, 1001],
  ] as const)("caps a limit at the caller's maxLimit (%i)", (cap, over) => {
    expect(accepts(Bounded.pageLimit(cap), cap)).toBe(true);
    expect(accepts(Bounded.pageLimit(cap), over)).toBe(false);
  });

  it("rejects a zero, negative, fractional or non-finite limit", () => {
    const Limit = Bounded.pageLimit(1000);
    expect(accepts(Limit, 0)).toBe(false);
    expect(accepts(Limit, -1)).toBe(false);
    expect(accepts(Limit, 2.5)).toBe(false);
    expect(accepts(Limit, Number.POSITIVE_INFINITY)).toBe(false);
    expect(accepts(Limit, Number.NaN)).toBe(false);
  });

  it("reports a non-finite window as not an integer, as FlatQuery does", () => {
    expect(message(Bounded.pageLimit(1000), Number.POSITIVE_INFINITY)).toContain(
      "Expected an integer",
    );
    expect(message(Bounded.PageOffset, Number.NaN)).toContain("Expected an integer");
    expect(message(Bounded.PageOffset, 0.5)).toContain("Expected an integer");
    expect(message(Bounded.PageOffset, "0")).toContain("Expected number");
    // The annotation stays on the page window: `Schema.Finite` itself and
    // `NonNegative` keep their own message.
    expect(message(Bounded.NonNegative, Number.NaN)).toContain("Expected a finite number");
  });

  it("rejects a negative, fractional, non-finite or string offset", () => {
    expect(accepts(Bounded.PageOffset, 0)).toBe(true);
    expect(accepts(Bounded.PageOffset, -1)).toBe(false);
    expect(accepts(Bounded.PageOffset, 0.5)).toBe(false);
    expect(accepts(Bounded.PageOffset, Number.POSITIVE_INFINITY)).toBe(false);
    expect(accepts(Bounded.PageOffset, "0")).toBe(false);
  });

  it("has no default page cap", () => {
    // packages/effect-ext/AGENTS.md: a page cap is a parameter, never a default.
    expect(Record.keys(Bounded)).not.toContain("PageLimit");
    expect(Record.keys(Bounded)).not.toContain("MAX_PAGE_LIMIT");
  });
});

describe("pagination — defaulted window", () => {
  const PaginationInput = Schema.Struct(Bounded.pagination({ maxLimit: 100 }));
  const decode = Schema.decodeUnknownSync(PaginationInput);

  it("defaults offset and limit when omitted", () => {
    expect(decode({})).toEqual({ offset: 0, limit: Bounded.DEFAULT_PAGE_LIMIT });
    expect(Bounded.DEFAULT_PAGE_LIMIT).toBe(50);
  });

  it("accepts a bounded window", () => {
    expect(decode({ offset: 200, limit: 100 })).toEqual({ offset: 200, limit: 100 });
  });

  it("rejects an unbounded, zero, negative or fractional window", () => {
    expect(() => decode({ limit: 101 })).toThrow(Schema.SchemaError);
    expect(() => decode({ limit: 0 })).toThrow(Schema.SchemaError);
    expect(() => decode({ limit: 2.5 })).toThrow(Schema.SchemaError);
    expect(() => decode({ offset: -1 })).toThrow(Schema.SchemaError);
    expect(() => decode({ offset: 0.5 })).toThrow(Schema.SchemaError);
  });

  it("honours a caller-chosen default", () => {
    const Twenty = Schema.Struct(
      Bounded.pagination({ maxLimit: 1000, defaultLimit: Option.some(20) }),
    );
    expect(Schema.decodeSync(Twenty)({})).toEqual({ offset: 0, limit: 20 });
    expect(accepts(Twenty, { limit: 1000 })).toBe(true);
    expect(accepts(Twenty, { limit: 1001 })).toBe(false);
  });

  it("merges alongside a list input's own filters", () => {
    const List = Schema.Struct({
      ...Bounded.pagination({ maxLimit: 100 }),
      slug: Schema.optional(Schema.String),
    });
    expect(Schema.decodeSync(List)({ limit: 10, slug: "a-slug" })).toEqual({
      offset: 0,
      limit: 10,
      slug: "a-slug",
    });
  });
});

describe("requiredPagination — the required window", () => {
  // website / gardeneria `ListInput`: the bracket-paginated wire query always
  // carries both keys, so the decoded input has no defaults (SEC-INPUT-003).
  const List = Schema.Struct(Bounded.requiredPagination({ maxLimit: 1000 }));

  it("requires both keys", () => {
    expect(accepts(List, {})).toBe(false);
    expect(accepts(List, { limit: 10 })).toBe(false);
    expect(accepts(List, { offset: 0 })).toBe(false);
    expect(Schema.decodeSync(List)({ offset: 0, limit: 10 })).toEqual({
      offset: 0,
      limit: 10,
    });
  });

  it("still bounds both keys", () => {
    expect(accepts(List, { offset: 0, limit: 1001 })).toBe(false);
    expect(accepts(List, { offset: -1, limit: 10 })).toBe(false);
  });
});

describe("FlatQuery parity", () => {
  it("pagination decodes offset before limit, as FlatQuery does", () => {
    const decoded = Schema.decodeSync(Schema.Struct(Bounded.pagination({ maxLimit: 100 })))({});
    expect(Record.keys(decoded)).toEqual(["offset", "limit"]);
  });

  it("the id-list bound is FlatQuery's DEFAULT_MAX_ID_LIST", () => {
    expect(Bounded.DEFAULT_MAX_ID_LIST).toBe(100);
  });

  it("IdList keeps repeats by default, as FlatQuery's does", () => {
    expect(Schema.decodeSync(Bounded.IdList)(`${firstText},${firstText}`)).toEqual([
      firstText,
      firstText,
    ]);
  });

  it("IdList re-encodes to exactly the wire value it decoded", () => {
    const decoded = Schema.decodeSync(Bounded.IdList)(`${secondText},${firstText},${secondText}`);
    expect(Schema.encodeSync(Bounded.IdList)(decoded)).toBe(
      `${secondText},${firstText},${secondText}`,
    );
  });
});

describe("IdList — the filter[ids] codec", () => {
  const decode = Schema.decodeUnknownSync(Bounded.IdList);

  it("decodes a comma-separated string", () => {
    expect(decode(`${firstText},${secondText}`)).toEqual([firstText, secondText]);
  });

  it("decodes a repeated query key, which UrlParams reports as an array", () => {
    // `effect/http`'s `UrlParams.toRecord` maps a key seen once to a
    // string and a repeated key to an array; a schema accepting only one of
    // the two 400s on a perfectly ordinary request.
    expect(decode([firstText, secondText])).toEqual([firstText, secondText]);
  });

  it("refuses an empty list and a non-UUID member", () => {
    // An empty list would render as `id IN ()`, which Postgres rejects.
    expect(accepts(Bounded.IdList, "")).toBe(false);
    expect(accepts(Bounded.IdList, [])).toBe(false);
    expect(accepts(Bounded.IdList, `${firstText},nonsense`)).toBe(false);
  });

  it("is bounded, so a hostile filter cannot drive an arbitrarily wide IN", () => {
    const many = Array.from({ length: Bounded.DEFAULT_MAX_ID_LIST + 1 }, () => firstText).join(",");
    expect(accepts(Bounded.IdList, many)).toBe(false);
    const most = Array.from({ length: Bounded.DEFAULT_MAX_ID_LIST }, () => firstText).join(",");
    expect(accepts(Bounded.IdList, most)).toBe(true);
  });

  it("keeps the bound on the decoded side too, so encoding an empty list fails", () => {
    expect(Schema.is(Schema.toType(Bounded.IdList))([])).toBe(false);
    expect(Schema.is(Schema.toType(Bounded.IdList))([firstText])).toBe(true);
    expect(() => Schema.encodeUnknownSync(Bounded.IdList)([])).toThrow(Schema.SchemaError);
  });

  it("encodes back to the comma-separated wire string", () => {
    expect(Schema.encodeSync(Bounded.IdList)([firstText, secondText])).toBe(
      `${firstText},${secondText}`,
    );
  });

  it("takes a caller-chosen bound", () => {
    const Two = Bounded.idList({ maxLength: Option.some(2) });
    expect(accepts(Two, `${firstText},${secondText}`)).toBe(true);
    expect(accepts(Two, `${firstText},${secondText},${firstText}`)).toBe(false);
  });
});

describe("idList({ dedupe: Option.some(true) })", () => {
  const Deduped = Bounded.idList({ dedupe: Option.some(true) });

  it("drops repeated ids, keeping first-occurrence order", () => {
    expect(Schema.decodeSync(Deduped)(`${secondText},${firstText},${secondText}`)).toEqual([
      secondText,
      firstText,
    ]);
  });

  it("encodes the de-duplicated list back to the wire string", () => {
    expect(Schema.encodeSync(Deduped)([secondText, firstText])).toBe(`${secondText},${firstText}`);
  });

  it("checks the bound on the list as sent, before dropping repeats", () => {
    const Two = Bounded.idList({ maxLength: Option.some(2), dedupe: Option.some(true) });
    expect(accepts(Two, `${firstText},${firstText},${firstText}`)).toBe(false);
    expect(Schema.decodeSync(Two)(`${firstText},${firstText}`)).toEqual([firstText]);
  });
});
