/**
 * @copyright Thomas Foster
 *
 * Type-level tests for `Query`: `fields` checks field names and values
 * against the record type, ordering and text operators take only fields of
 * the right kind, and a filter for one record type is not a filter for
 * another; dotted paths reach nested structs, and `exists` takes a field
 * embedding related records and a filter over their type. Checked by the package's `check` task (tsconfig.test.json); the
 * expect-error directives are the assertions. Never executed.
 *
 * @module tests/Query.types
 */

import * as Option from "effect/Option";
import { type Edtf, Query } from "@thomasfosterau/effect-ext";

interface Person {
  readonly name: string;
  readonly age: number;
  readonly nickname: Option.Option<string>;
  readonly tags: ReadonlyArray<string>;
  readonly address: {
    readonly city: string;
    readonly geo: Option.Option<{ readonly lat: number }>;
  };
  readonly pets: ReadonlyArray<{ readonly kind: string }>;
}

interface Order {
  readonly total: number;
}

const firstFields = Query.fields<Person>();

interface Term {
  readonly holder: string;
  readonly valid: Option.Option<Edtf.Period>;
  readonly born: Edtf.Date;
}

const secondFields = Query.fields<Term>();
declare const date: Edtf.Date;

export const heldOn = secondFields.asAt("valid", date, "certainly");
export const bornBefore = secondFields.relates("born", "before", "possibly", date);

// @ts-expect-error -- relates takes only date and period fields
export const relatesString = secondFields.relates("holder", "before", "possibly", date);

// @ts-expect-error -- asAt takes only period fields
export const asAtDate = secondFields.asAt("born", date, "certainly");

export const byName = firstFields.eq("name", "Ada");
export const byNickname = firstFields.gt("nickname", "A");
export const hasNickname = firstFields.isSome("nickname");

// @ts-expect-error -- isSome takes only Option fields
export const someOnString = firstFields.isSome("name");
export const byTags = firstFields.eq("tags", ["a"]);

// @ts-expect-error -- not a field of Person
export const unknownField = firstFields.eq("email", "x");

// @ts-expect-error -- age is a number
export const wrongValue = firstFields.eq("age", "36");

// @ts-expect-error -- an array is not ordered
export const unorderedField = firstFields.lt("tags", ["a"]);

// @ts-expect-error -- age is not a string field
export const textOnNumber = firstFields.contains("age", "3");

// @ts-expect-error -- an array cannot be a sort key
export const sortByTags = firstFields.asc("tags");

// @ts-expect-error -- a Person filter does not filter Orders
export const crossed: Query.Filter<Order> = byName;

// The match-everything filter fits any record type.
export const anything: Query.Filter<Order> = Query.all;

// @ts-expect-error -- combinators keep one record type
export const mixed = Query.and(byName, Query.fields<Order>().gt("total", 1));

// Dotted paths reach nested structs, through an Option, with the leaf's type.
export const byCity = firstFields.eq("address.city", "Hobart");
export const byLatitude = firstFields.gt("address.geo.lat", 0);
export const hasGeo = firstFields.isSome("address.geo");

// @ts-expect-error -- city is a string
export const wrongNestedValue = firstFields.eq("address.city", 1);

// @ts-expect-error -- not a path into Person
export const unknownPath = firstFields.eq("address.zip", "7000");

// @ts-expect-error -- arrays are not descended into
export const intoArray = firstFields.eq("pets.kind", "cat");

// @ts-expect-error -- latitude is not a string
export const textOnNestedNumber = firstFields.contains("address.geo.lat", "4");

export const sortByCity = firstFields.asc("address.city");

// `exists` takes an embedding field and a filter over the related type.
const pet = Query.fields<{ readonly kind: string }>();
export const catOwners = firstFields.exists("pets", pet.eq("kind", "cat"));

// @ts-expect-error -- a Person filter is not a filter over pets
export const wrongRelated = firstFields.exists("pets", firstFields.eq("name", "Ada"));

// @ts-expect-error -- age embeds no related records
export const notARelationship = firstFields.exists("age", Query.all);

// The untyped `exists` fits any record type, and combines with typed filters.
export const untyped: Query.Filter<Order> = Query.exists("lines", Query.all);
export const combined: Query.Filter<Person> = Query.and(byName, Query.exists("friends", byName));
