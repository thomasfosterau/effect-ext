import * as Effect from "effect/Effect";
import type * as Predicate from "effect/Predicate";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** An error whose `message` says what was wrong with the value. */
interface Described {
  readonly message: string;
}

/**
 * A `Schema` from a string to an `A`, over a parser and a printer that return
 * a `Result`: a failure is an `InvalidValue` with the error's message.
 */
export const stringCodec = <A>(options: {
  readonly identifier: string;
  readonly expected: string;
  readonly is: Predicate.Refinement<unknown, A>;
  readonly decode: (input: string) => Result.Result<A, Described>;
  readonly encode: (value: A) => Result.Result<string, Described>;
}) => {
  const transformation = SchemaTransformation.transformEffect<A, string>({
    decode: (input, parseOptions) =>
      Effect.fromResult(options.decode(input)).pipe(
        Effect.mapError(
          ({ message }) => new SchemaIssue.InvalidValue({ message }, input, parseOptions),
        ),
      ),
    encode: (value, parseOptions) =>
      Effect.fromResult(options.encode(value)).pipe(
        Effect.mapError(
          ({ message }) => new SchemaIssue.InvalidValue({ message }, value, parseOptions),
        ),
      ),
  });
  return Schema.String.pipe(
    Schema.decodeTo(
      Schema.declare(options.is, {
        identifier: options.identifier,
        expected: options.expected,
        // The declared side has a JSON form of its own, so a `Query` can carry its values.
        toCodecJson: () => Schema.link<A>()(Schema.String, transformation),
      }),
      transformation,
    ),
  );
};
