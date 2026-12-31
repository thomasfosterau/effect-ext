/**
 * Defines the provider-neutral service for reranking documents.
 *
 * A `RerankerModel` scores and reorders candidate documents against a query —
 * the sibling of `LanguageModel` and `EmbeddingModel` from `effect/ai`
 * (which has no reranker module yet). This module also includes the response
 * and usage models, provider contracts, and a constructor that adapts a
 * provider rerank implementation into the service.
 *
 * The shape deliberately mirrors `EmbeddingModel`: providers supply one
 * `rerank` function through {@link make}, provider results are validated (every
 * index in range, no duplicates, no more results than requested) and normalised
 * to descending relevance order, and provider failures stay represented as
 * `AiError` values.
 *
 * **Gotchas**
 *
 * - `rerank` with an empty `documents` array returns an empty response without
 *   invoking the provider.
 * - Result `index` values refer to positions in the caller's input `documents`
 *   array; results are returned sorted by descending `relevanceScore`
 *   regardless of provider ordering.
 *
 * @since 0.1.0
 */

import * as Order from "effect/Order";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { AiError, Response } from "effect/ai";

/**
 * Brand carried by every `RerankerModel` service built with {@link make}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export const TypeId = "~@thomasfosterau/effect-ext/RerankerModel";

/**
 * The type of {@link TypeId}.
 *
 * @category type IDs
 *
 * @since 0.11.0
 */
export type TypeId = typeof TypeId;

/**
 * Service tag for reranker model operations.
 *
 * **When to use**
 *
 * Use to retrieve or provide the reranker model service for an `Effect` program
 * that reorders documents by relevance to a query.
 *
 * @see {@link Service} for the service contract provided by this tag
 * @see {@link make} for constructing a reranker model service from a provider
 *
 * @category services
 *
 * @since 0.1.0
 */
export class RerankerModel extends Context.Service<RerankerModel, Service>()(
  "@thomasfosterau/effect-ext/RerankerModel",
) {}

/**
 * Represents token usage metadata for a rerank operation.
 *
 * **Details**
 *
 * `inputTokens` is `undefined` when the provider does not report usage or when
 * the empty input short-circuit bypassed the provider.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class RerankerUsage extends Schema.Class<RerankerUsage, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/RerankerModel/RerankerUsage",
)({
  inputTokens: Schema.optional(Schema.Finite),
}) {}

/**
 * One reranked document: its position in the caller's input plus the provider's
 * relevance score.
 *
 * @category models
 *
 * @since 0.1.0
 */
export class RerankedDocument extends Schema.Class<
  RerankedDocument,
  { readonly brand: unique symbol }
>("@thomasfosterau/effect-ext/RerankerModel/RerankedDocument")({
  /** Index of the document in the caller's input `documents` array. */
  index: Schema.Int,
  /** Provider relevance score for the query; higher is more relevant. */
  relevanceScore: Schema.Finite,
  /** The caller's `id` for the document, when it gave one. */
  id: Schema.optional(Schema.String),
}) {}

/**
 * Response for one rerank request.
 *
 * **Details**
 *
 * `results` is sorted by descending `relevanceScore` and contains at most
 * `topN` entries when it was set.
 *
 * @see {@link RerankedDocument} for individual reranked documents
 * @see {@link RerankerUsage} for token usage metadata
 *
 * @category models
 *
 * @since 0.1.0
 */
export class RerankResponse extends Schema.Class<RerankResponse, { readonly brand: unique symbol }>(
  "@thomasfosterau/effect-ext/RerankerModel/RerankResponse",
)({
  results: Schema.Array(RerankedDocument),
  usage: RerankerUsage,
  /** Provider-specific response metadata (request ids and the like), keyed by provider. */
  metadata: Schema.optional(Response.ProviderMetadata),
}) {}

/**
 * One candidate document: its text, or its text with the caller's own `id`,
 * which the matching {@link RerankedDocument} carries back.
 *
 * @category options
 *
 * @since 0.11.0
 */
export type RerankDocument = string | { readonly text: string; readonly id?: string };

const documentText = (document: RerankDocument): string =>
  Predicate.isString(document) ? document : document.text;

const documentId = (document: RerankDocument | undefined): string | undefined =>
  document === undefined || Predicate.isString(document) ? undefined : document.id;

/**
 * Caller-facing input options for a rerank request.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface RerankOptions {
  /** The query to rank the documents against. */
  readonly query: string;
  /** Candidate documents, referenced by index in the results. */
  readonly documents: ReadonlyArray<RerankDocument>;
  /** Return at most this many results (all documents when omitted). */
  readonly topN?: number;
}

/**
 * Provider input options for rerank requests.
 *
 * @category options
 *
 * @since 0.1.0
 */
export interface ProviderOptions {
  readonly query: string;
  readonly documents: ReadonlyArray<string>;
  readonly topN?: number;
}

/**
 * Provider response contract consumed by {@link make}.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface ProviderResponse {
  readonly results: ReadonlyArray<{
    readonly index: number;
    readonly relevanceScore: number;
  }>;
  readonly usage: { readonly inputTokens: number | undefined };
  readonly metadata?: Response.ProviderMetadata | undefined;
}

/**
 * Defines the service interface for reranker operations.
 *
 * @category models
 *
 * @since 0.1.0
 */
export interface Service {
  readonly [TypeId]: TypeId;
  readonly rerank: (options: RerankOptions) => Effect.Effect<RerankResponse, AiError.AiError>;
}

const invalidProviderResponse = (description: string): AiError.AiError =>
  AiError.make({
    module: "RerankerModel",
    method: "rerank",
    reason: new AiError.InvalidOutputError({ description }),
  });

const emptyResponse = (): RerankResponse =>
  new RerankResponse({
    results: [],
    usage: new RerankerUsage({ inputTokens: undefined }),
  });

/** Most relevant document first. */
const byRelevanceDescending: Order.Order<RerankedDocument> = Order.flip(
  Order.mapInput(Order.Number, (document: RerankedDocument) => document.relevanceScore),
);

/**
 * Validates a provider response against the request it answered and normalises
 * it to a {@link RerankResponse} sorted by descending relevance.
 */
const mapProviderResponse = (
  documents: ReadonlyArray<RerankDocument>,
  response: ProviderResponse,
  topN?: number,
): Effect.Effect<RerankResponse, AiError.AiError> => {
  const documentCount = documents.length;
  const limit = topN === undefined ? documentCount : Math.min(topN, documentCount);
  if (response.results.length > limit) {
    return Effect.fail(
      invalidProviderResponse(
        `Provider returned ${response.results.length} results but at most ${limit} were requested`,
      ),
    );
  }
  const invalid = Array.findFirst(response.results, (result, index) =>
    !Number.isInteger(result.index) || result.index < 0 || result.index >= documentCount
      ? Option.some(
          `Provider returned document index ${result.index}, expected an integer between 0 and ${documentCount - 1}`,
        )
      : Array.some(Array.take(response.results, index), (earlier) => earlier.index === result.index)
        ? Option.some(`Provider returned duplicate document index ${result.index}`)
        : Option.none(),
  );
  if (Option.isSome(invalid)) {
    return Effect.fail(invalidProviderResponse(invalid.value));
  }
  const results = Array.sort(
    response.results.map(
      (result) =>
        new RerankedDocument({
          index: result.index,
          relevanceScore: result.relevanceScore,
          id: documentId(documents[result.index]),
        }),
    ),
    byRelevanceDescending,
  );
  return Effect.succeed(
    new RerankResponse({
      results,
      usage: new RerankerUsage({ inputTokens: response.usage.inputTokens }),
      metadata: response.metadata,
    }),
  );
};

/**
 * Creates a `RerankerModel` service from a provider rerank implementation — the
 * analogue of `EmbeddingModel.make`.
 *
 * **Details**
 *
 * Provider results are interpreted against the request: every `index` must
 * identify an input document, indices must be unique, and the result count must
 * not exceed `topN` (or the document count when `topN` is unset). Violations
 * fail with `AiError.InvalidOutputError`. `rerank` with no documents returns an
 * empty response without calling the provider.
 *
 * @see {@link Service} for the service shape returned by this constructor
 * @see {@link ProviderOptions} for the input passed to the provider implementation
 * @see {@link ProviderResponse} for the provider response contract consumed by this constructor
 *
 * @category constructors
 *
 * @since 0.1.0
 */
export const make = (params: {
  readonly rerank: (options: ProviderOptions) => Effect.Effect<ProviderResponse, AiError.AiError>;
}): Effect.Effect<Service> =>
  Effect.sync(() =>
    RerankerModel.of({
      [TypeId]: TypeId,
      rerank: (options) =>
        (Array.isReadonlyArrayEmpty(options.documents)
          ? Effect.succeed(emptyResponse())
          : params
              .rerank({ ...options, documents: Array.map(options.documents, documentText) })
              .pipe(
                Effect.flatMap((response) =>
                  mapProviderResponse(options.documents, response, options.topN),
                ),
              )
        ).pipe((effect) =>
          Effect.withSpan(effect, "RerankerModel.rerank", {
            attributes: { "gen_ai.operation.name": "rerank" },
            captureStackTrace: false,
          }),
        ),
    }),
  );

/**
 * Whether `input` is a `RerankerModel` service built with {@link make}.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import { RerankerModel } from "@thomasfosterau/effect-ext";
 *
 * const model = Effect.runSync(
 *   RerankerModel.make({ rerank: () => Effect.succeed({ results: [], usage: { inputTokens: undefined } }) }),
 * );
 * assert.ok(RerankerModel.isRerankerModel(model));
 * assert.ok(!RerankerModel.isRerankerModel({}));
 * ```
 *
 * @category guards
 *
 * @since 0.11.0
 */
export const isRerankerModel = (input: unknown): input is Service =>
  Predicate.hasProperty(input, TypeId);

/**
 * Reranks documents with the current `RerankerModel` service.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import { RerankerModel } from "@thomasfosterau/effect-ext";
 *
 * const model = RerankerModel.make({
 *   rerank: ({ documents }) =>
 *     Effect.succeed({
 *       results: documents.map((_, index) => ({ index, relevanceScore: 1 / (index + 1) })),
 *       usage: { inputTokens: undefined },
 *     }),
 * });
 *
 * const response = Effect.runSync(
 *   RerankerModel.rerank({ query: "q", documents: ["a", "b"] }).pipe(
 *     Effect.provideServiceEffect(RerankerModel.RerankerModel, model),
 *   ),
 * );
 * assert.deepStrictEqual(response.results.map((result) => result.index), [0, 1]);
 * ```
 *
 * @category accessors
 *
 * @since 0.11.0
 */
export const rerank = (
  options: RerankOptions,
): Effect.Effect<RerankResponse, AiError.AiError, RerankerModel> =>
  Effect.flatMap(RerankerModel, (model) => model.rerank(options));
