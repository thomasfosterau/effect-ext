/**
 * Branded strings with one canonical spelling, built from a single function
 * that normalises any accepted spelling to it. The brand's check is that
 * normalising changes nothing, so two values are equal exactly when they are
 * `===`.
 *
 * @internal
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";

/** What a canonical string is; `expected` finishes "Expected …" and "not …". */
export interface Definition {
  readonly title: string;
  readonly description: string;
  readonly expected: string;
  /** The canonical spelling of an accepted input, and `None` for any other. */
  readonly normalize: (input: string) => Option.Option<string>;
}

/** The brand identifier parameter of `Schema.brand<B>`, which refuses a union or a plain `string`. */
type Key<B extends string> = Parameters<typeof Schema.brand<B>>[0];

/** The schema of the canonical spelling itself. */
export const canonical = <const B extends string>(
  brand: Key<B>,
  { title, description, expected, normalize }: Definition,
): Schema.brand<Schema.String, B> =>
  Schema.String.check(
    Schema.makeFilter((value: string) => Option.contains(normalize(value), value), {
      identifier: brand,
      title,
      description,
      expected: `${expected} in canonical form`,
    }),
  ).pipe(Schema.brand<B>(brand));

/** The codec from any accepted spelling to the canonical one; encoding is the identity. */
export const fromString = <const B extends string>(
  schema: Schema.brand<Schema.String, B>,
  { expected, normalize }: Definition,
): Schema.Codec<Schema.brand<Schema.String, B>["Type"], string> =>
  Schema.String.pipe(
    Schema.decodeTo(schema, {
      decode: SchemaGetter.transformEffect((input: string) =>
        Effect.mapError(
          Effect.fromOption(normalize(input)),
          () => new SchemaIssue.InvalidValue({ message: `not ${expected}` }, input),
        ),
      ),
      encode: SchemaGetter.passthrough(),
    }),
  );
