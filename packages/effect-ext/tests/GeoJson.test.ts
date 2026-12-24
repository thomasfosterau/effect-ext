import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { GeoJson } from "@thomasfosterau/effect-ext";

const square = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 0],
];
const accepts = Schema.is(GeoJson.GeoJson);

const nested = (geometry: Schema.Json) => ({
  type: "GeometryCollection",
  geometries: [{ type: "GeometryCollection", geometries: [geometry] }],
});
const boxed = (bbox: ReadonlyArray<number>) => ({
  type: "FeatureCollection",
  features: [],
  bbox,
});
const polygon = (ring: ReadonlyArray<ReadonlyArray<number>>) => ({
  type: "Polygon",
  coordinates: [ring],
});

describe("GeoJson", () => {
  it("keeps a position's altitude and every coordinate exactly", () => {
    const line = {
      type: "LineString",
      coordinates: [
        [144.963_321_234_567, -37.813_619_876_543, 31],
        [-0, 1e-7],
      ],
    };
    expect(Schema.decodeUnknownOption(GeoJson.GeoJson)(line)).toEqual(Option.some(line));
  });

  it("refuses coordinates nested at another type's depth", () => {
    expect(accepts({ type: "Polygon", coordinates: square })).toBe(false);
    expect(accepts({ type: "Point", coordinates: [[0, 0]] })).toBe(false);
    expect(accepts({ type: "MultiPolygon", coordinates: [square] })).toBe(false);
  });

  it("refuses a short position, a one-position line and non-finite numbers", () => {
    expect(accepts({ type: "Point", coordinates: [1] })).toBe(false);
    expect(accepts({ type: "Point", coordinates: [Number.NaN, 0] })).toBe(false);
    expect(accepts({ type: "LineString", coordinates: [[0, 0]] })).toBe(false);
  });

  it("needs a ring of four positions, closed on every axis", () => {
    expect(accepts(polygon(square))).toBe(true);
    expect(accepts(polygon(square.slice(1)))).toBe(false);
    expect(accepts(polygon([...square, [0, 1]]))).toBe(false);
    expect(
      accepts(
        polygon([
          [0, 0, 5],
          [1, 0, 5],
          [1, 1, 5],
          [0, 0, 6],
        ]),
      ),
    ).toBe(false);
  });

  it("nests geometry collections", () => {
    expect(accepts(nested({ type: "Point", coordinates: [0, 0] }))).toBe(true);
    expect(accepts(nested({ type: "Point", coordinates: [] }))).toBe(false);
  });

  it("requires a feature's geometry and properties, either of which may be null", () => {
    expect(accepts({ type: "Feature", geometry: null, properties: null, id: 7 })).toBe(true);
    expect(accepts({ type: "Feature", properties: null })).toBe(false);
    expect(accepts({ type: "Feature", geometry: null })).toBe(false);
  });

  it("reads a bounding box of two or three axes", () => {
    expect(accepts(boxed([177, -20, -178, -16]))).toBe(true);
    expect(accepts(boxed([0, 0, 0, 1, 1, 1]))).toBe(true);
    expect(accepts(boxed([0, 0, 0, 1, 1]))).toBe(false);
  });

  it("drops members the RFC does not define", () => {
    const point = { type: "Point", coordinates: [0, 0], name: "origin" };
    expect(Schema.decodeUnknownOption(GeoJson.GeoJson)(point)).toEqual(
      Option.some({ type: "Point", coordinates: [0, 0] }),
    );
  });
});
