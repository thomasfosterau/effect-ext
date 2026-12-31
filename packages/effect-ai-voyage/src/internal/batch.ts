/**
 * Splitting a batch into requests and putting the results back together,
 * shared by the embedding models.
 *
 * @module internal/batch
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import type * as Wire from "./wire";

/** The most inputs one Voyage embeddings request may carry. */
export const MAX_INPUTS_PER_REQUEST = 1000;

/**
 * A deliberately high token estimate for some text, so a batch sized by it
 * stays under the model's real per-request token limit: Voyage's tokenizers
 * average about four characters a token on English text, and this counts
 * one token per three characters.
 */
export const estimateTokens = (input: string): number => Math.ceil(input.length / 3) + 1;

/** The sum of the counts that were reported, or `None` when none was. */
export const totalOf = (counts: ReadonlyArray<Option.Option<number>>): Option.Option<number> => {
  const reported = Array.getSomes(counts);
  return Array.isReadonlyArrayNonEmpty(reported)
    ? Option.some(Array.reduce(reported, 0, (sum, count) => sum + count))
    : Option.none();
};

/** Sorts entries by their reported `index`; entries without one keep their arrival order. */
export const sortByIndex = <A>(
  entries: ReadonlyArray<A>,
  index: (entry: A) => Option.Option<number>,
): Array<A> =>
  Array.map(
    Array.sort(
      entries.map((entry, arrivalOrder) => ({
        entry,
        order: Option.getOrElse(index(entry), () => arrivalOrder),
      })),
      Order.mapInput(Order.Number, (item: { readonly order: number }) => item.order),
    ),
    ({ entry }) => entry,
  );

/** A response's vectors in the request's input order, whatever order Voyage reports them in. */
export const inInputOrder = (body: {
  readonly data: ReadonlyArray<Wire.EmbeddingResponse["data"][number]>;
}): Array<Array<number>> =>
  sortByIndex(body.data, (datum) => Option.fromNullishOr(datum.index)).map((datum) => [
    ...datum.embedding,
  ]);
