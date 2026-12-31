/**
 * Wire-format definitions for Cohere's v2 API — `/v2/chat` (regular and
 * streaming), `/v2/embed`, and `/v2/rerank`.
 *
 * Request payloads are hand-built plain objects (typed by the `*Request`
 * interfaces here) rather than encoded through a schema — the provider
 * constructs them field-by-field and sends them as JSON. Only the response
 * and streaming-event bodies get Effect `Schema`s, because those are the
 * untrusted inputs that must be decoded and validated before the models
 * convert them into Effect AI / effect-ext response shapes.
 *
 * Optional response fields are modelled leniently (`Schema.optional` +
 * `Schema.NullOr`, and `finish_reason` left as a free `string`) so that a
 * newly-added Cohere field or finish reason never fails decoding of an
 * otherwise-valid response — the mapping layer narrows the strings it knows
 * and defaults the rest. Cohere reports token usage under either `usage` or
 * `meta` depending on the surface, so both are decoded and the mapper reads
 * whichever is present.
 *
 * @module internal/wire
 *
 * @copyright Thomas Foster
 */

import { flow } from "effect/Function";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

// ── Chat request ──────────────────────────────────────────────────────

/** A text content block in a multi-part user message. */
export interface RequestTextPart {
  readonly type: "text";
  readonly text: string;
}

/** An image content block (data URL or remote URL) in a user message. */
export interface RequestImagePart {
  readonly type: "image_url";
  readonly image_url: { readonly url: string };
}

/** A single content block accepted inside a user message array. */
export type RequestContentPart = RequestTextPart | RequestImagePart;

/** An assistant tool call replayed back to Cohere in conversation history. */
export interface RequestToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly arguments?: string;
  };
}

/** `system` role request message. */
export interface SystemMessageRequest {
  readonly role: "system";
  readonly content: string;
}

/** `user` role request message — plain text or multi-modal content blocks. */
export interface UserMessageRequest {
  readonly role: "user";
  readonly content: string | ReadonlyArray<RequestContentPart>;
}

/** `assistant` role request message, optionally carrying tool calls. */
export interface AssistantMessageRequest {
  readonly role: "assistant";
  readonly content?: string | null;
  readonly tool_plan?: string;
  readonly tool_calls?: ReadonlyArray<RequestToolCall>;
}

/** `tool` role request message carrying one tool result. */
export interface ToolMessageRequest {
  readonly role: "tool";
  readonly tool_call_id: string;
  readonly content?: string;
}

/** Any message accepted by the chat request. */
export type MessageRequest =
  | SystemMessageRequest
  | UserMessageRequest
  | AssistantMessageRequest
  | ToolMessageRequest;

/** A user-defined function tool offered to the model. */
export interface ToolRequest {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters: unknown;
  };
}

/**
 * The tool-choice modes Cohere v2 accepts. `"REQUIRED"` forces a tool call;
 * `"NONE"` forbids one. Cohere has no value for "auto" or for pinning a
 * specific tool — those are expressed by omitting `tool_choice` and/or
 * filtering the `tools` array (see `CohereLanguageModel`).
 */
export type ToolChoiceRequest = "REQUIRED" | "NONE";

/** The response-format directive controlling text vs. JSON output. */
export type ResponseFormatRequest =
  | { readonly type: "json_object" }
  | { readonly type: "json_object"; readonly schema: unknown };

/** A grounding document: plain text, or structured fields with an optional id. */
export type DocumentRequest =
  | string
  | { readonly id?: string; readonly data: { readonly [key: string]: Schema.Json } };

/** Cohere's thinking directive, on models that reason. */
export type ThinkingRequest =
  | { readonly type: "enabled"; readonly token_budget?: number }
  | { readonly type: "disabled" };

/** The full `/v2/chat` request body. An `undefined` member is left out of the JSON. */
export interface ChatRequest {
  readonly model: string;
  readonly messages: ReadonlyArray<MessageRequest>;
  readonly stream?: boolean | undefined;
  readonly temperature?: number | undefined;
  /** Nucleus sampling probability (Cohere's `p`, i.e. OpenAI's `top_p`). */
  readonly p?: number | undefined;
  /** Top-k sampling (Cohere's `k`). */
  readonly k?: number | undefined;
  readonly max_tokens?: number | undefined;
  readonly seed?: number | undefined;
  readonly stop_sequences?: ReadonlyArray<string> | undefined;
  readonly frequency_penalty?: number | undefined;
  readonly presence_penalty?: number | undefined;
  readonly tools?: ReadonlyArray<ToolRequest> | undefined;
  readonly tool_choice?: ToolChoiceRequest | undefined;
  readonly response_format?: ResponseFormatRequest | undefined;
  readonly documents?: ReadonlyArray<DocumentRequest> | undefined;
  readonly citation_options?: { readonly mode: "FAST" | "ACCURATE" | "OFF" } | undefined;
  readonly thinking?: ThinkingRequest | undefined;
  readonly safety_mode?: "CONTEXTUAL" | "STRICT" | "OFF" | undefined;
  readonly strict_tools?: boolean | undefined;
}

// ── Chat response (non-streaming) ─────────────────────────────────────

/** Token accounting reported under `tokens` / `billed_units`. */
const UsageTokens = Schema.Struct({
  input_tokens: Schema.optional(Schema.NullOr(Schema.Finite)),
  output_tokens: Schema.optional(Schema.NullOr(Schema.Finite)),
});

/** The usage envelope — Cohere reports it as `usage` on chat, `meta` elsewhere. */
const Usage = Schema.Struct({
  tokens: Schema.optional(Schema.NullOr(UsageTokens)),
  billed_units: Schema.optional(Schema.NullOr(UsageTokens)),
});

/** A text or thinking content block in a non-streaming assistant message. */
const ResponseContentPart = Schema.Struct({
  type: Schema.optional(Schema.String),
  text: Schema.optional(Schema.NullOr(Schema.String)),
  thinking: Schema.optional(Schema.NullOr(Schema.String)),
});

/** One source a citation points at: a grounding document or a tool result. */
const CitationSource = Schema.Struct({
  type: Schema.optional(Schema.NullOr(Schema.String)),
  id: Schema.optional(Schema.NullOr(Schema.String)),
  document: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Json))),
});

/** Decoded citation source type. */
export type CitationSource = typeof CitationSource.Type;

/** A span of the answer and the sources that support it. */
export const Citation = Schema.Struct({
  start: Schema.optional(Schema.NullOr(Schema.Finite)),
  end: Schema.optional(Schema.NullOr(Schema.Finite)),
  text: Schema.optional(Schema.NullOr(Schema.String)),
  sources: Schema.optional(Schema.NullOr(Schema.Array(CitationSource))),
  type: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Decoded citation type. */
export type Citation = typeof Citation.Type;

/** A completed tool call in a non-streaming response message. */
const ResponseToolCall = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  type: Schema.optional(Schema.String),
  function: Schema.Struct({
    name: Schema.String,
    arguments: Schema.optional(Schema.NullOr(Schema.String)),
  }),
});

/** The assistant message body of a non-streaming chat response. */
const ResponseMessage = Schema.Struct({
  role: Schema.optional(Schema.String),
  content: Schema.optional(Schema.NullOr(Schema.Array(ResponseContentPart))),
  tool_plan: Schema.optional(Schema.NullOr(Schema.String)),
  tool_calls: Schema.optional(Schema.NullOr(Schema.Array(ResponseToolCall))),
  citations: Schema.optional(Schema.NullOr(Schema.Array(Citation))),
});

/** The decoded body of a non-streaming `/v2/chat` response. */
export const ChatResponse = Schema.Struct({
  id: Schema.optional(Schema.String),
  message: ResponseMessage,
  finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
  usage: Schema.optional(Schema.NullOr(Usage)),
  meta: Schema.optional(Schema.NullOr(Usage)),
});

/** Decoded non-streaming chat response type. */
export type ChatResponse = typeof ChatResponse.Type;

// ── Chat streaming events ─────────────────────────────────────────────

/** The incremental content block carried by a streaming content event. */
const StreamContent = Schema.Struct({
  type: Schema.optional(Schema.String),
  text: Schema.optional(Schema.NullOr(Schema.String)),
  thinking: Schema.optional(Schema.NullOr(Schema.String)),
});

/** An incremental tool-call fragment within a streaming delta. */
const StreamToolCall = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  type: Schema.optional(Schema.String),
  function: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        name: Schema.optional(Schema.NullOr(Schema.String)),
        arguments: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});

/** Decoded incremental tool-call fragment. */
export type StreamToolCall = typeof StreamToolCall.Type;

/**
 * The `delta.message` payload. Cohere sends `tool_calls` as a single object
 * on `tool-call-start` / `tool-call-delta`; some transports emit it as a
 * one-element array, so both are accepted and normalised by the mapper.
 */
const StreamDeltaMessage = Schema.Struct({
  role: Schema.optional(Schema.String),
  content: Schema.optional(Schema.NullOr(StreamContent)),
  tool_plan: Schema.optional(Schema.NullOr(Schema.String)),
  tool_calls: Schema.optional(
    Schema.NullOr(Schema.Union([StreamToolCall, Schema.Array(StreamToolCall)])),
  ),
  citations: Schema.optional(Schema.NullOr(Schema.Union([Citation, Schema.Array(Citation)]))),
});

/** The `delta` payload shared by every streaming event. */
const StreamDelta = Schema.Struct({
  message: Schema.optional(Schema.NullOr(StreamDeltaMessage)),
  finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
  usage: Schema.optional(Schema.NullOr(Usage)),
});

/** The decoded body of a single `/v2/chat` (streaming) SSE event. */
export const ChatStreamEvent = Schema.Struct({
  type: Schema.optional(Schema.String),
  index: Schema.optional(Schema.NullOr(Schema.Int)),
  id: Schema.optional(Schema.String),
  delta: Schema.optional(Schema.NullOr(StreamDelta)),
});

/** Decoded streaming-event type. */
export type ChatStreamEvent = typeof ChatStreamEvent.Type;

// ── Embed ─────────────────────────────────────────────────────────────

/** One part of a multimodal embed input. An image's URL is a `data:` URL. */
export type EmbedContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } };

/** The `/v2/embed` request body, which has either `texts` or `inputs`. */
export interface EmbedRequest {
  readonly model: string;
  readonly input_type: string;
  readonly texts?: ReadonlyArray<string>;
  readonly inputs?: ReadonlyArray<{ readonly content: ReadonlyArray<EmbedContent> }>;
  readonly output_dimension?: number;
  readonly embedding_types: ReadonlyArray<string>;
}

/** The decoded body of a `/v2/embed` response. */
export const EmbedResponse = Schema.Struct({
  embeddings: Schema.Struct({
    float: Schema.optional(Schema.NullOr(Schema.Array(Schema.Array(Schema.Finite)))),
    int8: Schema.optional(Schema.NullOr(Schema.Array(Schema.Array(Schema.Int)))),
    uint8: Schema.optional(Schema.NullOr(Schema.Array(Schema.Array(Schema.Int)))),
    binary: Schema.optional(Schema.NullOr(Schema.Array(Schema.Array(Schema.Int)))),
    ubinary: Schema.optional(Schema.NullOr(Schema.Array(Schema.Array(Schema.Int)))),
  }),
  meta: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        billed_units: Schema.optional(
          Schema.NullOr(
            Schema.Struct({
              input_tokens: Schema.optional(Schema.Finite),
              images: Schema.optional(Schema.NullOr(Schema.Finite)),
              image_tokens: Schema.optional(Schema.NullOr(Schema.Finite)),
            }),
          ),
        ),
      }),
    ),
  ),
});

/** Decoded embed response type. */
export type EmbedResponse = typeof EmbedResponse.Type;

// ── Rerank ────────────────────────────────────────────────────────────

/** The `/v2/rerank` request body. */
export interface RerankRequest {
  readonly model: string;
  readonly query: string;
  readonly documents: ReadonlyArray<string>;
  readonly top_n?: number;
}

/** The decoded body of a `/v2/rerank` response. */
export const RerankResponse = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  results: Schema.Array(
    Schema.Struct({
      index: Schema.Int,
      relevance_score: Schema.Finite,
    }),
  ),
  meta: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        billed_units: Schema.optional(
          Schema.NullOr(Schema.Struct({ search_units: Schema.optional(Schema.Finite) })),
        ),
      }),
    ),
  ),
});

/** Decoded rerank response type. */
export type RerankResponse = typeof RerankResponse.Type;

// ── Parse ─────────────────────────────────────────────────────────────

/** The `/v2/parse` request body. The image's URL may be a `data:` URL. */
export interface ParseRequest {
  readonly model: string;
  readonly document: { readonly type: "image_url"; readonly image_url: string };
  readonly output_format?: "markdown";
}

/** The decoded body of a `/v2/parse` response in the Markdown format. */
export const ParseResponse = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  pages: Schema.Array(
    Schema.Struct({
      index: Schema.Int,
      markdown: Schema.Struct({ content: Schema.String }),
    }),
  ),
  meta: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
        billed_units: Schema.optional(
          Schema.NullOr(Schema.Struct({ pages: Schema.optional(Schema.NullOr(Schema.Finite)) })),
        ),
      }),
    ),
  ),
});

/** Decoded parse response type. */
export type ParseResponse = typeof ParseResponse.Type;

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/**
 * Parses `text` as JSON, or returns `text` itself when it is not JSON. Used
 * for SSE frames and tool-call arguments: a frame that is not JSON reaches
 * the schema decoder as a plain string and fails there as an ordinary
 * `SchemaError`, and a malformed tool-argument string is handed on as-is
 * rather than thrown.
 */
export const parseJsonLenient = (text: string): Schema.Json =>
  Option.getOrElse(decodeJson(text), () => text);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Serialises `value` as JSON text, with `JSON.stringify`'s contract: an
 * `undefined` value (a tool that returns nothing) has no JSON text, so it is `None` and its key is left off the serialised request body.
 */
export const stringifyJson = flow(
  Option.liftPredicate(Predicate.isNotUndefined),
  Option.map(encodeJson),
);
