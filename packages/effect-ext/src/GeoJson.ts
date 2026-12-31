/**
 * GeoJSON ([RFC 7946](https://www.rfc-editor.org/rfc/rfc7946)): a schema for
 * each geometry, `Feature` and `FeatureCollection`. They check structure, not
 * geography: a ring's winding order and a longitude's range are accepted as
 * written.
 *
 * @since 0.16.0
 */
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

/**
 * The media type a GeoJSON document is served with.
 *
 * @since 0.16.0
 * @category constants
 */
export const MEDIA_TYPE = "application/geo+json";

/**
 * A position: longitude, latitude and, optionally, altitude in metres. Further
 * elements are kept, as the RFC discourages but does not forbid them.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * console.log(Schema.decodeUnknownSync(GeoJson.Position)([144.96, -37.81])) // [144.96, -37.81]
 * console.log(Schema.is(GeoJson.Position)([144.96])) // false
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const Position = Schema.TupleWithRest(Schema.Tuple([Schema.Finite, Schema.Finite]), [
  Schema.Finite,
]);

/**
 * A {@link Position}.
 *
 * @since 0.16.0
 * @category models
 */
export type Position = typeof Position.Type;

/**
 * A closed ring: four or more positions, the last equal to the first.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const ring = [[0, 0], [1, 0], [1, 1], [0, 0]]
 * console.log(Schema.is(GeoJson.LinearRing)(ring)) // true
 * console.log(Schema.is(GeoJson.LinearRing)(ring.slice(0, 3))) // false
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const LinearRing = Schema.Array(Position).check(
  Schema.isMinLength(4),
  Schema.makeFilter((ring: ReadonlyArray<Position>) => Equal.equals(ring.at(0), ring.at(-1)), {
    identifier: "closedRing",
    title: "a closed ring",
    description: "a ring whose last position equals its first",
  }),
);

/**
 * A {@link LinearRing}.
 *
 * @since 0.16.0
 * @category models
 */
export type LinearRing = typeof LinearRing.Type;

/**
 * A bounding box: every axis' lowest values, then every axis' highest. West is
 * greater than east in a box that crosses the antimeridian.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * console.log(Schema.is(GeoJson.BoundingBox)([140.9, -39.2, 150, -33.9])) // true
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const BoundingBox = Schema.Union([
  Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
  Schema.Tuple([
    Schema.Finite,
    Schema.Finite,
    Schema.Finite,
    Schema.Finite,
    Schema.Finite,
    Schema.Finite,
  ]),
]);

/**
 * A {@link BoundingBox}.
 *
 * @since 0.16.0
 * @category models
 */
export type BoundingBox = typeof BoundingBox.Type;

const bbox = { bbox: Schema.optionalKey(BoundingBox) };
const lineCoordinates = Schema.Array(Position).check(Schema.isMinLength(2));
const polygonCoordinates = Schema.Array(LinearRing);

/**
 * A single position.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const point = GeoJson.Point.make({ coordinates: [144.96, -37.81] })
 * console.log(point.type) // "Point"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const Point = Schema.Struct({ type: Schema.tag("Point"), coordinates: Position, ...bbox });

/**
 * A {@link Point}.
 *
 * @since 0.16.0
 * @category models
 */
export type Point = typeof Point.Type;

/**
 * Several positions.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const multiPoint = GeoJson.MultiPoint.make({ coordinates: [[0, 0], [1, 1]] })
 * console.log(multiPoint.type) // "MultiPoint"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const MultiPoint = Schema.Struct({
  type: Schema.tag("MultiPoint"),
  coordinates: Schema.Array(Position),
  ...bbox,
});

/**
 * A {@link MultiPoint}.
 *
 * @since 0.16.0
 * @category models
 */
export type MultiPoint = typeof MultiPoint.Type;

/**
 * A line through two or more positions.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const lineString = GeoJson.LineString.make({ coordinates: [[0, 0], [1, 1]] })
 * console.log(lineString.type) // "LineString"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const LineString = Schema.Struct({
  type: Schema.tag("LineString"),
  coordinates: lineCoordinates,
  ...bbox,
});

/**
 * A {@link LineString}.
 *
 * @since 0.16.0
 * @category models
 */
export type LineString = typeof LineString.Type;

/**
 * Several lines.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const multiLineString = GeoJson.MultiLineString.make({ coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] })
 * console.log(multiLineString.type) // "MultiLineString"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const MultiLineString = Schema.Struct({
  type: Schema.tag("MultiLineString"),
  coordinates: Schema.Array(lineCoordinates),
  ...bbox,
});

/**
 * A {@link MultiLineString}.
 *
 * @since 0.16.0
 * @category models
 */
export type MultiLineString = typeof MultiLineString.Type;

/**
 * An area: its exterior ring, then a ring for each hole.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const polygon = GeoJson.Polygon.make({ coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] })
 * console.log(polygon.type) // "Polygon"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const Polygon = Schema.Struct({
  type: Schema.tag("Polygon"),
  coordinates: polygonCoordinates,
  ...bbox,
});

/**
 * A {@link Polygon}.
 *
 * @since 0.16.0
 * @category models
 */
export type Polygon = typeof Polygon.Type;

/**
 * Several areas.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const multiPolygon = GeoJson.MultiPolygon.make({ coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] })
 * console.log(multiPolygon.type) // "MultiPolygon"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const MultiPolygon = Schema.Struct({
  type: Schema.tag("MultiPolygon"),
  coordinates: Schema.Array(polygonCoordinates),
  ...bbox,
});

/**
 * A {@link MultiPolygon}.
 *
 * @since 0.16.0
 * @category models
 */
export type MultiPolygon = typeof MultiPolygon.Type;

/**
 * A geometry of any type; collections nest.
 *
 * @since 0.16.0
 * @category models
 */
export type Geometry =
  | Point
  | MultiPoint
  | LineString
  | MultiLineString
  | Polygon
  | MultiPolygon
  | GeometryCollection;

/**
 * A {@link GeometryCollection}.
 *
 * @since 0.16.0
 * @category models
 */
export interface GeometryCollection {
  readonly type: "GeometryCollection";
  readonly geometries: ReadonlyArray<Geometry>;
  readonly bbox?: BoundingBox;
}

/**
 * Several geometries as one, which may be of different types.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const collection = Schema.decodeUnknownSync(GeoJson.GeometryCollection)({
 *   type: "GeometryCollection",
 *   geometries: [{ type: "Point", coordinates: [0, 0] }],
 * })
 * console.log(collection.geometries.length) // 1
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const GeometryCollection = Schema.Struct({
  type: Schema.tag("GeometryCollection"),
  geometries: Schema.Array(Schema.suspend((): Schema.Codec<Geometry> => Geometry)),
  ...bbox,
});

/**
 * Any geometry. `Geometry.match` and `Geometry.cases` take one apart by `type`.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const vertices = GeoJson.Geometry.match({
 *   Point: () => 1,
 *   MultiPoint: ({ coordinates }) => coordinates.length,
 *   LineString: ({ coordinates }) => coordinates.length,
 *   MultiLineString: ({ coordinates }) => coordinates.flat().length,
 *   Polygon: ({ coordinates }) => coordinates.flat().length,
 *   MultiPolygon: ({ coordinates }) => coordinates.flat(2).length,
 *   GeometryCollection: () => 0,
 * })
 * console.log(vertices({ type: "Point", coordinates: [0, 0] })) // 1
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const Geometry = Schema.Union([
  Point,
  MultiPoint,
  LineString,
  MultiLineString,
  Polygon,
  MultiPolygon,
  GeometryCollection,
]).pipe(Schema.toTaggedUnion("type"));

/**
 * A geometry and what is known about it. An unlocated feature's `geometry` is
 * `null`.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const feature = Schema.decodeUnknownSync(GeoJson.Feature)({
 *   type: "Feature",
 *   geometry: { type: "Point", coordinates: [144.96, -37.81] },
 *   properties: { name: "Melbourne" },
 * })
 * console.log(feature.properties?.["name"]) // "Melbourne"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const Feature = Schema.Struct({
  type: Schema.tag("Feature"),
  geometry: Schema.NullOr(Geometry),
  properties: Schema.NullOr(Schema.JsonObject),
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
  ...bbox,
});

/**
 * A {@link Feature}.
 *
 * @since 0.16.0
 * @category models
 */
export type Feature = typeof Feature.Type;

/**
 * A list of features.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const features = GeoJson.FeatureCollection.make({ features: [] })
 * console.log(features.type) // "FeatureCollection"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const FeatureCollection = Schema.Struct({
  type: Schema.tag("FeatureCollection"),
  features: Schema.Array(Feature),
  ...bbox,
});

/**
 * A {@link FeatureCollection}.
 *
 * @since 0.16.0
 * @category models
 */
export type FeatureCollection = typeof FeatureCollection.Type;

/**
 * Any GeoJSON document. Members the RFC does not define are dropped.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { GeoJson } from "@thomasfosterau/effect-ext"
 *
 * const document = Schema.decodeUnknownSync(Schema.fromJsonString(GeoJson.GeoJson))(
 *   '{"type":"Point","coordinates":[0,0]}',
 * )
 * console.log(document.type) // "Point"
 * ```
 *
 * @since 0.16.0
 * @category schemas
 */
export const GeoJson = Schema.Union([...Geometry.members, Feature, FeatureCollection]);

/**
 * A {@link GeoJson}.
 *
 * @since 0.16.0
 * @category models
 */
export type GeoJson = typeof GeoJson.Type;
