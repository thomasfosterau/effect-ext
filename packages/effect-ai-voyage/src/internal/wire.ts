/**
 * Wire-format definitions for Voyage AI's `/v1/embeddings`,
 * `/v1/contextualizedembeddings`, `/v1/multimodalembeddings` and `/v1/rerank` endpoints.
 *
 * Request payloads are hand-built plain objects (typed by the `*Request`
 * interfaces here) rather than encoded through a schema — the provider
 * constructs them field-by-field and sends them as JSON. Only the response
 * bodies get Effect `Schema`s, because those are the untrusted inputs that
 * must be decoded and validated before the models convert them into Effect
 * AI / effect-ext response shapes.
 *
 * Optional response fields are modelled leniently (`Schema.optional` +
 * `Schema.NullOr`) so that a newly-added Voyage field never fails decoding of
 * an otherwise-valid response — the mapping layer reads the fields it knows
 * and ignores the rest.
 *
 * @module internal/wire
 *
 * @copyright Thomas Foster
 */

import * as Schema from "effect/Schema";

// ── Requests ──────────────────────────────────────────────────────────

/**
 * The retrieval-aware input type. Voyage prepends a prompt for asymmetric
 * retrieval — embed stored documents with `"document"` and search queries
 * with `"query"`. Omitted embeds the text as-is.
 */
export type InputType = "query" | "document";

/** The numeric type of returned embeddings. `binary` / `ubinary` pack eight dimensions per value. */
export type OutputDtype = "float" | "int8" | "uint8" | "binary" | "ubinary";

/** The full `/v1/embeddings` request body. */
export interface EmbeddingRequest {
  readonly model: string;
  /** One string or a batch of strings to embed. */
  readonly input: string | ReadonlyArray<string>;
  readonly input_type?: InputType;
  /**
   * The Matryoshka output dimension. Only the models that advertise multiple
   * dimensions honour it; omit to take the model's native default.
   */
  readonly output_dimension?: number;
  /** Numeric type of the returned embeddings; Voyage defaults to `"float"`. */
  readonly output_dtype?: OutputDtype;
  /** Whether to truncate over-length inputs rather than error. */
  readonly truncation?: boolean;
}

/** The `/v1/contextualizedembeddings` request body: each input is one document's chunks. */
export interface ContextualizedEmbeddingRequest {
  readonly model: string;
  readonly inputs: ReadonlyArray<ReadonlyArray<string>>;
  readonly input_type?: InputType;
  readonly output_dimension?: number;
  readonly output_dtype?: OutputDtype;
}

/** One part of a multimodal input. The `*_base64` parts are `data:` URLs. */
export type MultimodalContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: string }
  | { readonly type: "image_base64"; readonly image_base64: string }
  | { readonly type: "video_url"; readonly video_url: string }
  | { readonly type: "video_base64"; readonly video_base64: string };

/** The `/v1/multimodalembeddings` request body. One request may not mix URL and base64 parts. */
export interface MultimodalEmbeddingRequest {
  readonly model: string;
  readonly inputs: ReadonlyArray<{ readonly content: ReadonlyArray<MultimodalContent> }>;
  readonly input_type?: InputType;
  readonly output_dimension?: number;
  readonly truncation?: boolean;
}

/** The full `/v1/rerank` request body. */
export interface RerankRequest {
  readonly model: string;
  readonly query: string;
  readonly documents: ReadonlyArray<string>;
  /** Return at most this many of the highest-scoring documents. */
  readonly top_k?: number;
  /** Whether to echo the document text back in each result. */
  readonly return_documents?: boolean;
  /** Whether to truncate over-length inputs rather than error. */
  readonly truncation?: boolean;
}

// ── Shared ────────────────────────────────────────────────────────────

/**
 * Token accounting Voyage reports on both endpoints. Left lenient — a
 * missing or newly-added counter never fails an otherwise-valid response.
 */
const Usage = Schema.Struct({
  total_tokens: Schema.optional(Schema.Finite),
});

// ── Embeddings response ───────────────────────────────────────────────

/** One embedding entry in an `/v1/embeddings` response. */
const EmbeddingDatum = Schema.Struct({
  object: Schema.optional(Schema.String),
  /** The embedding vector. Required — a datum without it is not usable. */
  embedding: Schema.Array(Schema.Finite),
  /** Position of this embedding in the request's `input` array. */
  index: Schema.optional(Schema.Finite),
});

/** The decoded body of a `/v1/embeddings` response. */
export const EmbeddingResponse = Schema.Struct({
  object: Schema.optional(Schema.String),
  data: Schema.Array(EmbeddingDatum),
  model: Schema.optional(Schema.String),
  usage: Schema.optional(Schema.NullOr(Usage)),
});

/** Decoded embeddings response type. */
export type EmbeddingResponse = typeof EmbeddingResponse.Type;

/** One document's chunk embeddings in a `/v1/contextualizedembeddings` response. */
const ContextualizedDocument = Schema.Struct({
  object: Schema.optional(Schema.String),
  data: Schema.Array(EmbeddingDatum),
  /** Position of this document in the request's `inputs` array. */
  index: Schema.optional(Schema.Finite),
});

/** The decoded body of a `/v1/contextualizedembeddings` response. */
export const ContextualizedEmbeddingResponse = Schema.Struct({
  object: Schema.optional(Schema.String),
  data: Schema.Array(ContextualizedDocument),
  model: Schema.optional(Schema.String),
  usage: Schema.optional(Schema.NullOr(Usage)),
});

/** Decoded contextualized embeddings response type. */
export type ContextualizedEmbeddingResponse = typeof ContextualizedEmbeddingResponse.Type;

// ── Multimodal embeddings response ────────────────────────────────────

/** The decoded body of a `/v1/multimodalembeddings` response. */
export const MultimodalEmbeddingResponse = Schema.Struct({
  object: Schema.optional(Schema.String),
  data: Schema.Array(EmbeddingDatum),
  model: Schema.optional(Schema.String),
  usage: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        text_tokens: Schema.optional(Schema.NullOr(Schema.Finite)),
        image_pixels: Schema.optional(Schema.NullOr(Schema.Finite)),
        video_pixels: Schema.optional(Schema.NullOr(Schema.Finite)),
        total_tokens: Schema.optional(Schema.NullOr(Schema.Finite)),
      }),
    ),
  ),
});

/** Decoded multimodal embeddings response type. */
export type MultimodalEmbeddingResponse = typeof MultimodalEmbeddingResponse.Type;

// ── Rerank response ───────────────────────────────────────────────────

/** One reranked document entry in a `/v1/rerank` response. */
const RerankDatum = Schema.Struct({
  /** Index of this document in the request's `documents` array. */
  index: Schema.Finite,
  /** Relevance of the document to the query; higher is more relevant. */
  relevance_score: Schema.Finite,
  document: Schema.optional(Schema.NullOr(Schema.String)),
});

/** The decoded body of a `/v1/rerank` response. */
export const RerankResponse = Schema.Struct({
  object: Schema.optional(Schema.String),
  data: Schema.Array(RerankDatum),
  model: Schema.optional(Schema.String),
  usage: Schema.optional(Schema.NullOr(Usage)),
});

/** Decoded rerank response type. */
export type RerankResponse = typeof RerankResponse.Type;
