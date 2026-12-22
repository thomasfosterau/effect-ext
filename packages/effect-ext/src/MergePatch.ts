/**
 * JSON Merge Patch ([RFC 7396](https://www.rfc-editor.org/rfc/rfc7396)): a patch
 * shaped like the document it changes, where an absent member is left alone,
 * `null` removes a member and anything else replaces it.
 *
 * @copyright Thomas Foster
 * @since 0.14.0
 */
import * as Eq from "effect/Equal";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import type * as Schema from "effect/Schema";

type JsonObject = R.ReadonlyRecord<string, Schema.Json>;

const isObject = (value: Schema.Json): value is JsonObject => P.isObject(value);

const empty: JsonObject = {};

/**
 * Applies a merge patch to a document, returning the new document.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { MergePatch } from "@thomasfosterau/effect-ext"
 *
 * assert.deepStrictEqual(
 *   MergePatch.apply({ title: "Hello", tags: ["a"] }, { title: null, tags: ["b"] }),
 *   { tags: ["b"] },
 * )
 * ```
 *
 * @since 0.14.0
 * @category combinators
 */
export const apply = (target: Schema.Json, patch: Schema.Json): Schema.Json =>
  isObject(patch)
    ? R.reduce(patch, isObject(target) ? target : empty, (result, value, key) =>
        value === null
          ? R.remove(result, key)
          : R.set(result, key, apply(Option.getOrNull(R.get(result, key)), value)),
      )
    : patch;

/** The patch between two objects: `null` for each member removed, and a patch for each that changed. */
const diffObjects = (from: JsonObject, to: JsonObject): Option.Option<Schema.Json> => {
  const removed = R.map(
    R.filter(from, (_, key) => !R.has(to, key)),
    () => null,
  );
  const changed = R.filter(to, (value, key) => !Eq.equals(R.get(from, key), Option.some(value)));
  return Option.map(
    Option.all(
      R.map(changed, (value, key) =>
        value === null ? Option.none() : diff(Option.getOrNull(R.get(from, key)), value),
      ),
    ),
    (patches) => ({ ...removed, ...patches }),
  );
};

/**
 * The merge patch that turns `from` into `to`, or `Option.none()` when there is
 * none: `null` in a patch means “remove”, so a patch can’t set a member to `null`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { Option } from "effect"
 * import { MergePatch } from "@thomasfosterau/effect-ext"
 *
 * assert.deepStrictEqual(
 *   MergePatch.diff({ title: "Hello", draft: true }, { title: "Hi" }),
 *   Option.some({ title: "Hi", draft: null }),
 * )
 * assert.deepStrictEqual(MergePatch.diff({ a: 1 }, { a: null }), Option.none())
 * ```
 *
 * @since 0.14.0
 * @category constructors
 */
export const diff = (from: Schema.Json, to: Schema.Json): Option.Option<Schema.Json> =>
  isObject(to) ? diffObjects(isObject(from) ? from : empty, to) : Option.some(to);
