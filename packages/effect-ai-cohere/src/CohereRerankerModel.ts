/**
 * `CohereRerankerModel` — the Cohere implementation of effect-ext's
 * `RerankerModel` service over Cohere's `/v2/rerank` endpoint (via
 * {@link CohereClient}). It scores and reorders candidate documents against a
 * query.
 *
 * The pinned model (`rerank-v5.0-pro`) lives here as the single source of truth.
 * The abstraction's `make` validates and normalises the provider results (see
 * `@thomasfosterau/effect-ext/RerankerModel`), so this module only maps
 * Cohere's wire response into the provider-response contract. Cohere bills
 * reranking in search units; they are reported as `usage.inputTokens`.
 *
 * @module CohereRerankerModel
 *
 * @copyright Thomas Foster
 */

import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Layer from "effect/Layer";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import { annotateCurrentSpan } from "@thomasfosterau/effect-ext/AiProvider";
import { CohereClient } from "./CohereClient";

/** Cohere's reranker model. A single constant so rotation is one edit. */
export const RERANK_MODEL = "rerank-v5.0-pro";

/** Configuration for constructing a {@link CohereRerankerModel}. */
export interface Options {
  /**
   * The reranker model id.
   *
   * @default "rerank-v5.0-pro"
   */
  readonly model?: string;
}

/**
 * Constructs a `RerankerModel.Service` backed by {@link CohereClient}.
 *
 * @see {@link layer} for providing the service as a `Layer`
 */
export const make = (
  options?: Options,
): Effect.Effect<RerankerModel.Service, never, CohereClient> =>
  Effect.gen(function* () {
    const client = yield* CohereClient;
    const model = options?.model ?? RERANK_MODEL;
    return yield* RerankerModel.make({
      rerank: ({ query, documents, topN }) =>
        client
          .rerank({
            model,
            query,
            documents,
            ...(topN !== undefined ? { top_n: topN } : undefined),
          })
          .pipe(
            Effect.tap(() =>
              annotateCurrentSpan({
                provider: { name: "cohere" },
                operation: { name: "rerank" },
                request: { model },
              }),
            ),
            Effect.map((response) => ({
              results: response.results.map((entry) => ({
                index: entry.index,
                relevanceScore: entry.relevance_score,
              })),
              usage: {
                inputTokens: response.meta?.billed_units?.search_units,
              },
              metadata: Predicate.isString(response.id)
                ? { cohere: { id: response.id } }
                : undefined,
            })),
          ),
    });
  });

/**
 * Provides {@link CohereRerankerModel} as a `RerankerModel` layer, drawing
 * {@link CohereClient} from another layer.
 */
export const layer = (
  options?: Options,
): Layer.Layer<RerankerModel.RerankerModel, never, CohereClient> =>
  Layer.effect(RerankerModel.RerankerModel, make(options));
