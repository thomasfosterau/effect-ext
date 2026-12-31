/**
 * The schema compiler behind `AsyncApi`: merging structurally equal
 * definitions, naming a class's wire shape after the class, following
 * references and reading a discriminant.
 *
 * @module tests/asyncapi/compile
 */

import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  compileSchemas,
  discriminant,
  keyAllocator,
  resolveSchema,
  sanitizeKey,
} from "../../src/internal/asyncapi/compile.ts";

describe("compileSchemas", () => {
  it("compiles nothing to nothing", () => {
    expect(compileSchemas([])).toEqual({ schemas: [], components: {} });
  });

  it("merges definitions that compile to the same schema, transitively", () => {
    const Inner = Schema.Struct({ at: Schema.DateTimeUtcFromString }).annotate({
      identifier: "Inner",
    });
    const Outer = Schema.Struct({ inner: Inner }).annotate({ identifier: "Outer" });
    const compiled = compileSchemas([Outer, Schema.Struct({ outer: Outer }), Inner]);
    expect(Record.keys(compiled.components).toSorted()).toEqual(["Inner", "Outer"]);
    expect(compiled.schemas[2]).toEqual({ $ref: "#/components/schemas/Inner" });
  });

  it("names a class's encoded side after the class unless that name is taken", () => {
    class Point extends Schema.Class<Point, { readonly brand: unique symbol }>("Point")({
      x: Schema.Finite,
    }) {}
    expect(Record.keys(compileSchemas([Point]).components)).toEqual(["Point"]);
    const Taken = Schema.String.annotate({ identifier: "Point" });
    expect(Record.keys(compileSchemas([Point, Taken]).components).toSorted()).toEqual([
      "Point",
      "PointEncoded",
    ]);
  });

  it("leaves a $ref inside data keywords alone", () => {
    const Tagged = Schema.Struct({
      value: Schema.Literal("#/components/schemas/X"),
    }).annotate({ identifier: "X" });
    const compiled = compileSchemas([Tagged, Tagged.annotate({ identifier: "Y" })]);
    expect(Record.values(compiled.components)).toHaveLength(1);
  });
});

describe("resolveSchema", () => {
  const components = {
    A: { $ref: "#/components/schemas/B" },
    B: { type: "string" },
    Loop: { $ref: "#/components/schemas/Loop" },
  };

  it("follows references to a schema", () => {
    expect(resolveSchema({ $ref: "#/components/schemas/A" }, components)).toEqual(
      Option.some({ type: "string" }),
    );
  });

  it("gives up on a loop, an outside reference or a missing key", () => {
    expect(resolveSchema({ $ref: "#/components/schemas/Loop" }, components)).toEqual(Option.none());
    expect(resolveSchema({ $ref: "https://example.com/s" }, components)).toEqual(Option.none());
    expect(resolveSchema({ $ref: "#/components/schemas/Missing" }, components)).toEqual(
      Option.none(),
    );
  });
});

describe("discriminant", () => {
  it("reads a single string from _tag or type, by const or enum", () => {
    expect(discriminant({ properties: { _tag: { const: "A" } } }, {})).toEqual(Option.some("A"));
    expect(discriminant({ properties: { type: { enum: ["b"] } } }, {})).toEqual(Option.some("b"));
  });

  it("reads none from anything else", () => {
    expect(discriminant({ properties: { type: { enum: ["a", "b"] } } }, {})).toEqual(Option.none());
    expect(discriminant({ properties: { type: { enum: [] } } }, {})).toEqual(Option.none());
    expect(discriminant({ properties: { type: { enum: [1] } } }, {})).toEqual(Option.none());
    expect(discriminant({ properties: { type: { type: "string" } } }, {})).toEqual(Option.none());
    expect(discriminant({ type: "string" }, {})).toEqual(Option.none());
  });
});

describe("keys", () => {
  it("sanitises a key to AsyncAPI's alphabet", () => {
    expect(sanitizeKey("a b/c.d-e_f")).toBe("a_b_c.d-e_f");
    expect(sanitizeKey("")).toBe("_");
  });

  it("allocates the first free suffix", () => {
    const allocate = keyAllocator();
    expect([allocate("x"), allocate("x"), allocate("x"), allocate("y")]).toEqual([
      "x",
      "x_2",
      "x_3",
      "y",
    ]);
  });
});
