/**
 * `MistralLanguageModel` — the Mistral implementation of Effect AI's
 * `LanguageModel` service. It translates Effect AI prompts, tools, and
 * structured-output requests into Mistral `/v1/chat/completions` requests
 * (via {@link MistralClient}), then converts regular and streaming Mistral
 * responses back into Effect AI response parts.
 *
 * The public surface mirrors `@effect/ai-anthropic`'s
 * `AnthropicLanguageModel`: {@link model} for a providable model
 * descriptor, {@link layer} for a `LanguageModel.LanguageModel` layer over
 * {@link MistralClient}, {@link make} for the service effect, and
 * {@link withConfigOverride} for per-effect request tuning. Nothing
 * downstream of `LanguageModel.LanguageModel` needs to know the provider is
 * Mistral.
 *
 * Structured output uses Mistral's native `json_schema` response format —
 * the model returns the JSON as ordinary message content, which the
 * framework parses against the caller's schema. Tool-call parameters are
 * returned as parsed JSON; the framework validates them against the toolkit.
 *
 * User messages accept image file parts (sent as `image_url`); any other
 * media type fails with an `AiError`, since Mistral chat completions accept
 * images only. Every transport, HTTP-status and decoding failure leaves the
 * model as an `AiError`, its reason derived from the HTTP status.
 *
 * @module MistralLanguageModel
 *
 * @copyright Thomas Foster
 */

import * as Match from "effect/Match";
import * as String from "effect/String";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import type * as AiError from "effect/ai/AiError";
import * as AiErrorNs from "effect/ai/AiError";
import * as IdGenerator from "effect/ai/IdGenerator";
import * as LanguageModel from "effect/ai/LanguageModel";
import * as AiModel from "effect/ai/Model";
import type * as Prompt from "effect/ai/Prompt";
import type * as Response from "effect/ai/Response";
import * as Telemetry from "effect/ai/Telemetry";
import * as Tool from "effect/ai/Tool";
import type * as Tracer from "effect/Tracer";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import { MistralClient } from "./MistralClient";
import * as Errors from "./internal/errors";
import { fileToImageUrl, optionalField } from "@thomasfosterau/effect-ext/AiProvider";
import * as Wire from "./internal/wire";

const MODULE = "MistralLanguageModel";

/**
 * A selection of well-known Mistral chat model ids, offered for
 * autocomplete only — the constructors accept any string.
 */
export type Model =
  | "mistral-large-latest"
  | "mistral-medium-latest"
  | "mistral-small-latest"
  | "mistral-small-2603"
  | "magistral-medium-latest"
  | "magistral-small-latest"
  | "ministral-8b-latest"
  | "ministral-3b-latest"
  | "pixtral-large-latest"
  | "open-mistral-nemo"
  | "codestral-latest";

// =============================================================================
// Configuration
// =============================================================================

/**
 * The tunable request fields merged into every Mistral request. Values set
 * on the {@link Config} context service override those supplied to
 * {@link make}, {@link layer}, or {@link model}.
 */
export interface ConfigService {
  readonly model?: string;
  readonly temperature?: number;
  readonly topP?: number;
  readonly maxTokens?: number;
  readonly randomSeed?: number;
  readonly stop?: string | ReadonlyArray<string>;
  readonly presencePenalty?: number;
  readonly frequencyPenalty?: number;
  /** How much the model reasons before answering, on models with adjustable reasoning. */
  readonly reasoningEffort?: "low" | "medium" | "high";
  /** Whether the model may return several tool calls in one turn. */
  readonly parallelToolCalls?: boolean;
  /** Prepends Mistral's safety system prompt. */
  readonly safePrompt?: boolean;
}

/**
 * Context service carrying Mistral request defaults / per-operation
 * overrides. Provide it (or use {@link withConfigOverride}) to tune
 * generation without changing the model's construction-time config.
 */
export class Config extends Context.Service<Config, ConfigService>()(
  "@thomasfosterau/effect-ai-mistral/MistralLanguageModel/Config",
) {}

// =============================================================================
// Language Model
// =============================================================================

/**
 * Creates a Mistral model descriptor that can be provided with
 * `Effect.provide`, carrying provider and model metadata.
 *
 * @see {@link layer} for a `LanguageModel.LanguageModel` layer
 * @see {@link make} for the service effect
 */
export const model = (
  modelName: (string & Record<never, never>) | Model,
  config: Omit<ConfigService, "model"> = {},
): AiModel.Model<"mistral", LanguageModel.LanguageModel, MistralClient> =>
  AiModel.make("mistral", modelName, layer({ model: modelName, config }));

/**
 * Constructs a `LanguageModel` service backed by {@link MistralClient}.
 * Request defaults from `config` are merged with any {@link Config} service
 * in context, the context values winning.
 *
 * @see {@link layer} for providing the service as a `Layer`
 * @see {@link model} for a providable model descriptor
 */
export const make = Effect.fnUntraced(function* ({
  model: modelName,
  config: providerConfig,
}: {
  readonly model: (string & Record<never, never>) | Model;
  readonly config?: Omit<ConfigService, "model">;
}): Effect.fn.Return<LanguageModel.LanguageModel, never, MistralClient> {
  const client = yield* MistralClient;

  const makeConfig: Effect.Effect<ConfigService & { readonly model: string }> = Effect.gen(
    function* () {
      const services = yield* Effect.context();

      return { model: modelName, ...providerConfig, ...services.mapUnsafe.get(Config.key) };
    },
  );

  const buildRequest = (
    config: ConfigService & { readonly model: string },
    options: LanguageModel.ProviderOptions,
    stream: boolean,
  ): Effect.Effect<Wire.ChatCompletionRequest, AiError.AiError> =>
    Effect.gen(function* () {
      const messages = yield* prepareMessages(options.prompt);
      const { tools, toolChoice } = yield* prepareTools(options);
      const responseFormat = yield* prepareResponseFormat(options);

      // An unset field is `undefined`, which the JSON body leaves out.
      return {
        model: config.model,
        messages,
        stream,
        temperature: config.temperature,
        top_p: config.topP,
        max_tokens: config.maxTokens,
        random_seed: config.randomSeed,
        stop: config.stop,
        presence_penalty: config.presencePenalty,
        frequency_penalty: config.frequencyPenalty,
        tools,
        tool_choice: toolChoice,
        response_format: Option.getOrUndefined(responseFormat),
        reasoning_effort: config.reasoningEffort,
        parallel_tool_calls: config.parallelToolCalls,
        safe_prompt: config.safePrompt,
      };
    });

  return yield* LanguageModel.make({
    generateText: Effect.fnUntraced(function* (options) {
      const config = yield* makeConfig;
      const request = yield* buildRequest(config, options, false);
      annotateRequest(options.span, request);
      const [body, response] = yield* client.createChatCompletion(request);
      annotateResponse(options.span, body);
      return yield* makeResponse(body, response);
    }),
    streamText: (options) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const idGen = yield* IdGenerator.IdGenerator;
          const textId = yield* idGen.generateId();
          const now = yield* DateTime.now;
          const timestamp = DateTime.formatIso(now);
          const config = yield* makeConfig;
          const request = yield* buildRequest(config, options, true);
          annotateRequest(options.span, request);
          const [response, chunks] = yield* client.createChatCompletionStream(request);
          const context: StreamContext = {
            textId,
            timestamp,
            response: yield* buildResponseDetails(response),
          };

          const state: StreamState = {
            metadataEmitted: false,
            reasoningId: Option.none(),
            reasoningIndex: 0,
            textStarted: false,
            textEnded: false,
            finished: false,
            tools: MutableHashMap.empty(),
            toolOrder: [],
          };
          return chunks.pipe(
            Stream.tap((chunk) => Effect.sync(() => annotateResponse(options.span, chunk))),
            Stream.flatMap((chunk) => Stream.fromArray(handleChunk(chunk, state, context))),
          );
        }),
      ),
  });
});

/**
 * Provides {@link MistralLanguageModel} as a `LanguageModel.LanguageModel`
 * layer, drawing {@link MistralClient} from another layer.
 */
export const layer = (options: {
  readonly model: (string & Record<never, never>) | Model;
  readonly config?: Omit<ConfigService, "model">;
}): Layer.Layer<LanguageModel.LanguageModel, never, MistralClient> =>
  Layer.effect(LanguageModel.LanguageModel, make(options));

/**
 * Applies Mistral request overrides to one effect without changing the
 * model's default config. Overrides merge over any existing {@link Config}
 * service and win. Supports both data-first and data-last invocation.
 */
export const withConfigOverride: {
  (
    overrides: ConfigService,
  ): <A, E, RIn>(self: Effect.Effect<A, E, RIn>) => Effect.Effect<A, E, Exclude<RIn, Config>>;
  <A, E, RIn>(
    self: Effect.Effect<A, E, RIn>,
    overrides: ConfigService,
  ): Effect.Effect<A, E, Exclude<RIn, Config>>;
} = dual(2, <A, E, RIn>(self: Effect.Effect<A, E, RIn>, overrides: ConfigService) =>
  Effect.flatMap(Effect.serviceOption(Config), (config) =>
    Effect.provideService(self, Config, {
      ...Option.getOrUndefined(config),
      ...overrides,
    }),
  ),
);

// =============================================================================
// Prompt Conversion
// =============================================================================

const failure = (method: string, reason: AiError.AiErrorReason): AiError.AiError =>
  AiErrorNs.make({ module: MODULE, method, reason });

/**
 * One user content part as a request part: text, an image as `image_url`, or
 * a PDF as `document_url`. Any other file type is rejected.
 */
const convertUserPart = (
  part: Prompt.UserMessage["content"][number],
): Effect.Effect<Wire.RequestContentPart, AiError.AiError> => {
  if (part.type === "text") {
    return Effect.succeed({ type: "text", text: part.text });
  }
  if (part.mediaType === "application/pdf") {
    return Effect.succeed({ type: "document_url", document_url: fileToImageUrl(part) });
  }
  if (!part.mediaType.startsWith("image/")) {
    return Effect.fail(
      failure(
        "prepareMessages",
        new AiErrorNs.InvalidUserInputError({
          description: `Mistral chat completions support image and PDF files only; received '${part.mediaType}'`,
        }),
      ),
    );
  }
  return Effect.succeed({ type: "image_url", image_url: { url: fileToImageUrl(part) } });
};

const convertUserMessage = (
  message: Prompt.UserMessage,
): Effect.Effect<Wire.UserMessageRequest, AiError.AiError> =>
  Effect.forEach(message.content, (part) => convertUserPart(part), { concurrency: 1 }).pipe(
    Effect.map((parts): Wire.UserMessageRequest => ({
      role: "user",
      content: Array.some(parts, (part) => part.type !== "text")
        ? parts
        : parts.map((part) => (part.type === "text" ? part.text : "")).join(""),
    })),
  );

/**
 * Converts an `assistant` message: text parts concatenate into `content`
 * (or `null` when empty), and framework-executed tool calls become
 * `tool_calls`. Reasoning / file / tool-result / approval parts have no
 * Mistral representation and are dropped.
 */
const convertAssistantMessage = (
  message: Prompt.AssistantMessage,
): Wire.AssistantMessageRequest => {
  const text = Array.flatMap(message.content, (part) =>
    part.type === "text" ? [part.text] : [],
  ).join("");
  const toolCalls = Array.flatMap(message.content, (part): Array<Wire.RequestToolCall> =>
    part.type === "tool-call" && !part.providerExecuted
      ? [
          {
            id: part.id,
            type: "function",
            function: {
              name: part.name,
              ...optionalField("arguments", Wire.stringifyJson(part.params)),
            },
          },
        ]
      : [],
  );
  return {
    role: "assistant",
    content: String.isNonEmpty(text) ? text : null,
    ...(Array.isReadonlyArrayNonEmpty(toolCalls) ? { tool_calls: toolCalls } : undefined),
  };
};

/** Converts a `tool` message into one Mistral `tool` message per result. */
const convertToolMessage = (message: Prompt.ToolMessage): Array<Wire.ToolMessageRequest> =>
  Array.flatMap(message.content, (part): Array<Wire.ToolMessageRequest> =>
    part.type === "tool-result"
      ? [
          {
            role: "tool",
            tool_call_id: part.id,
            name: part.name,
            ...optionalField(
              "content",
              Predicate.isString(part.result)
                ? Option.some(part.result)
                : Wire.stringifyJson(part.result),
            ),
          },
        ]
      : [],
  );

/**
 * Converts an Effect AI prompt into the flat Mistral messages array. Each
 * Effect AI message maps to one Mistral message, except a `tool` message,
 * whose results each become their own Mistral `tool` message.
 */
/** One Effect AI message as the request messages it becomes (a `tool` message may become several). */
const convertMessage = (
  message: Prompt.Message,
): Effect.Effect<ReadonlyArray<Wire.MessageRequest>, AiError.AiError> =>
  Match.value(message).pipe(
    Match.discriminatorsExhaustive("role")({
      system: (system) =>
        Effect.succeed<ReadonlyArray<Wire.MessageRequest>>([
          { role: "system", content: system.content },
        ]),
      user: (user) =>
        Effect.map(convertUserMessage(user), (request): ReadonlyArray<Wire.MessageRequest> => [
          request,
        ]),
      assistant: (assistant) =>
        Effect.succeed<ReadonlyArray<Wire.MessageRequest>>([convertAssistantMessage(assistant)]),
      tool: (tool) => Effect.succeed<ReadonlyArray<Wire.MessageRequest>>(convertToolMessage(tool)),
    }),
  );

const prepareMessages = (
  prompt: Prompt.Prompt,
): Effect.Effect<ReadonlyArray<Wire.MessageRequest>, AiError.AiError> =>
  Effect.forEach(prompt.content, (message) => convertMessage(message), { concurrency: 1 }).pipe(
    Effect.map(Array.flatten),
  );

// =============================================================================
// Tool Conversion
// =============================================================================

const tryToolJsonSchema = (
  tool: Tool.Any,
  method: string,
): Effect.Effect<unknown, AiError.AiError> =>
  Effect.try({
    try: () => Tool.getJsonSchema(tool),
    catch: (error) =>
      failure(
        method,
        new AiErrorNs.UnsupportedSchemaError({
          description: Predicate.isError(error) ? error.message : globalThis.String(error),
        }),
      ),
  });

/** Converts one Effect AI tool into a Mistral function-tool definition. */
const buildToolRequest = (tool: Tool.Any): Effect.Effect<Wire.ToolRequest, AiError.AiError> =>
  Effect.gen(function* () {
    const name = tool.name;
    if (!Tool.isUserDefined(tool) && !Tool.isDynamic(tool)) {
      return yield* failure(
        "prepareTools",
        new AiErrorNs.InvalidUserInputError({
          description: `Mistral supports user-defined function tools only; received provider-defined tool '${name}'`,
        }),
      );
    }
    const parameters = yield* tryToolJsonSchema(tool, "prepareTools");

    const description = Tool.getDescription(tool);
    return {
      type: "function",
      function: {
        name,
        parameters,
        ...(Predicate.isNotUndefined(description) ? { description } : undefined),
      },
    };
  });

/** The tool set and tool-choice directive a request is sent with. */
interface ResolvedToolChoice {
  readonly tools: ReadonlyArray<Wire.ToolRequest>;
  readonly toolChoice: Wire.ToolChoiceRequest;
}

/**
 * Maps Effect AI's tool-choice directive onto Mistral's, filtering the tool
 * set for a `oneOf` subset. `required` becomes Mistral's `"any"`. `"none"`
 * keeps the full tool set and sends Mistral's `"none"`, so the model sees the
 * tools but cannot call them.
 */
const resolveToolChoice = (
  toolChoice: LanguageModel.ProviderOptions["toolChoice"],
  tools: ReadonlyArray<Wire.ToolRequest>,
): ResolvedToolChoice => {
  if (toolChoice === "auto") {
    return { tools, toolChoice: "auto" };
  }
  if (toolChoice === "none") {
    return { tools, toolChoice: "none" };
  }
  if (toolChoice === "required") {
    return { tools, toolChoice: "any" };
  }
  if ("tool" in toolChoice) {
    return { tools, toolChoice: { type: "function", function: { name: toolChoice.tool } } };
  }
  const allowed = HashSet.fromIterable(toolChoice.oneOf);
  return {
    tools: tools.filter((tool) => HashSet.has(allowed, tool.function.name)),
    toolChoice: toolChoice.mode === "required" ? "any" : "auto",
  };
};

const prepareTools = (
  options: LanguageModel.ProviderOptions,
): Effect.Effect<
  {
    readonly tools?: ReadonlyArray<Wire.ToolRequest>;
    readonly toolChoice?: Wire.ToolChoiceRequest;
  },
  AiError.AiError
> =>
  Effect.gen(function* () {
    if (Array.isReadonlyArrayEmpty(options.tools)) {
      return {};
    }
    const tools = yield* Effect.forEach(options.tools, (tool) => buildToolRequest(tool), {
      concurrency: 1,
    });

    return resolveToolChoice(options.toolChoice, tools);
  });

// =============================================================================
// Response Format (structured output)
// =============================================================================

const prepareResponseFormat = (
  options: LanguageModel.ProviderOptions,
): Effect.Effect<Option.Option<Wire.ResponseFormatRequest>, AiError.AiError> =>
  Effect.gen(function* () {
    const responseFormat = options.responseFormat;
    if (responseFormat.type !== "json") {
      return Option.none();
    }
    const schema = yield* Effect.try({
      try: () => Tool.getJsonSchemaFromSchema(responseFormat.schema),
      catch: (error) =>
        failure(
          "prepareResponseFormat",
          new AiErrorNs.UnsupportedSchemaError({
            description: Predicate.isError(error) ? error.message : globalThis.String(error),
          }),
        ),
    });

    return Option.some({
      type: "json_schema",
      json_schema: { name: responseFormat.objectName, schema, strict: true },
    });
  });

// =============================================================================
// Shared Response Helpers
// =============================================================================

const mapFinishReason = (reason: Option.Option<string>): Response.FinishReason =>
  Match.value(Option.getOrUndefined(reason)).pipe(
    Match.when("stop", (): Response.FinishReason => "stop"),
    Match.when(Match.is("length", "model_length"), (): Response.FinishReason => "length"),
    Match.when("tool_calls", (): Response.FinishReason => "tool-calls"),
    Match.when("content_filter", (): Response.FinishReason => "content-filter"),
    Match.when("error", (): Response.FinishReason => "error"),
    Match.orElse((other): Response.FinishReason =>
      Predicate.isNullish(other) ? "unknown" : "other",
    ),
  );

/** Writes the OpenTelemetry GenAI request attributes onto the call's span. */
const annotateRequest = (span: Tracer.Span, request: Wire.ChatCompletionRequest): void =>
  Telemetry.addGenAIAnnotations(span, {
    provider: { name: "mistral_ai" },
    operation: { name: "chat" },
    request: {
      model: request.model,
      temperature: request.temperature,
      topP: request.top_p,
      maxTokens: request.max_tokens,
      seed: request.random_seed,
      stopSequences: Predicate.isString(request.stop) ? [request.stop] : request.stop,
      frequencyPenalty: request.frequency_penalty,
      presencePenalty: request.presence_penalty,
    },
  });

/**
 * Writes the GenAI response attributes a completion, or a streaming chunk,
 * carries onto the call's span. A chunk without them leaves the span as it is.
 */
const annotateResponse = (
  span: Tracer.Span,
  body: Pick<Wire.ChatCompletionChunk, "id" | "model" | "usage"> & {
    readonly choices: ReadonlyArray<
      Pick<Wire.ChatCompletionChunk["choices"][number], "finish_reason">
    >;
  },
): void => {
  const finishReasons = Array.getSomes(
    Array.map(body.choices, (choice) => Option.fromNullishOr(choice.finish_reason)),
  );
  Telemetry.addGenAIAnnotations(span, {
    response: {
      id: body.id,
      model: body.model,
      finishReasons: Array.isReadonlyArrayNonEmpty(finishReasons) ? finishReasons : undefined,
    },
    usage: { inputTokens: body.usage?.prompt_tokens, outputTokens: body.usage?.completion_tokens },
  });
};

const makeUsage = (usage: Wire.ChatCompletionResponse["usage"]): typeof Response.Usage.Encoded => ({
  inputTokens: {
    uncached: undefined,
    total: usage?.prompt_tokens,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: {
    total: usage?.completion_tokens,
    text: undefined,
    reasoning: usage?.completion_tokens_details?.reasoning_tokens ?? undefined,
  },
});

const buildResponseDetails = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<typeof Response.HttpResponseDetails.Encoded> =>
  Effect.map(Errors.redactHeaders(response.headers), (headers) => ({
    status: response.status,
    headers,
  }));

// =============================================================================
// Non-streaming Response Conversion
// =============================================================================

const makeResponse = (
  body: Wire.ChatCompletionResponse,
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<Array<Response.PartEncoded>, AiError.AiError, IdGenerator.IdGenerator> =>
  Effect.gen(function* () {
    const parts: Array<Response.PartEncoded> = [];
    const now = yield* DateTime.now;
    const responseDetails = yield* buildResponseDetails(response);

    parts.push({
      type: "response-metadata",
      id: body.id,
      modelId: body.model,
      timestamp: DateTime.formatIso(now),
    });

    const choice = body.choices[0];
    if (Predicate.isNotUndefined(choice)) {
      parts.push(
        ...Array.map(
          Array.filter(Wire.contentParts(choice.message.content), (part) =>
            String.isNonEmpty(part.text),
          ),
          (part): Response.PartEncoded => ({ type: part.type, text: part.text }),
        ),
      );
      const toolCalls = choice.message.tool_calls;
      if (Predicate.isNotNullish(toolCalls)) {
        const toolCallParts = yield* Effect.forEach(
          toolCalls,
          (toolCall) =>
            Effect.map(
              Predicate.isNotNullish(toolCall.id) ? Effect.succeed(toolCall.id) : generateId(),
              (id): Response.PartEncoded => ({
                type: "tool-call",
                id,
                name: toolCall.function.name,
                params: Wire.parseJsonLenient(toolCall.function.arguments),
                providerExecuted: false,
              }),
            ),
          { concurrency: 1 },
        );
        parts.push(...toolCallParts);
      }
      parts.push({
        type: "finish",
        reason: mapFinishReason(Option.fromNullishOr(choice.finish_reason)),
        usage: makeUsage(body.usage),
        response: responseDetails,
      });
    } else {
      parts.push({
        type: "finish",
        reason: "unknown",
        usage: makeUsage(body.usage),
        response: responseDetails,
      });
    }

    return parts;
  });

const generateId = (): Effect.Effect<string, never, IdGenerator.IdGenerator> =>
  Effect.flatMap(IdGenerator.IdGenerator, (idGen) => idGen.generateId());

// =============================================================================
// Streaming Response Conversion
// =============================================================================

/** Per-stream immutable context: the synthesised text id and metadata. */
interface StreamContext {
  readonly textId: string;
  readonly timestamp: string;
  readonly response: typeof Response.HttpResponseDetails.Encoded;
}

/** Accumulated state for one streamed tool call, keyed by its delta index. */
interface ToolAccumulator {
  id: string;
  name: string;
  started: boolean;
  args: string;
}

/** Mutable per-stream state threaded across chunks. */
interface StreamState {
  metadataEmitted: boolean;
  reasoningId: Option.Option<string>;
  reasoningIndex: number;
  textStarted: boolean;
  textEnded: boolean;
  finished: boolean;
  readonly tools: MutableHashMap.MutableHashMap<number, ToolAccumulator>;
  readonly toolOrder: Array<number>;
}

/**
 * Converts one Mistral streaming chunk into zero or more Effect AI stream
 * parts, mutating `state` so text and tool-call fragments are bracketed by
 * the required start/delta/end parts across chunk boundaries. The first
 * chunk also yields the `response-metadata` part; the chunk carrying a
 * `finish_reason` (or a trailing usage-only chunk) yields the terminal
 * `text-end`/`tool-params-end`/`tool-call`/`finish` parts exactly once.
 */
const emitResponseMetadata = (
  chunk: Wire.ChatCompletionChunk,
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  if (state.metadataEmitted) {
    return;
  }
  state.metadataEmitted = true;
  out.push({
    type: "response-metadata",
    id: chunk.id,
    modelId: chunk.model,
    timestamp: context.timestamp,
  });
};

const endReasoning = (state: StreamState, out: Array<Response.StreamPartEncoded>): void => {
  if (Option.isSome(state.reasoningId)) {
    out.push({ type: "reasoning-end", id: state.reasoningId.value });
    state.reasoningId = Option.none();
  }
};

const handleReasoningDelta = (
  part: { readonly text: string; readonly closed: boolean },
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  if (String.isNonEmpty(part.text)) {
    const id = Option.getOrElse(state.reasoningId, () => {
      const nextId = `${context.textId}-reasoning-${state.reasoningIndex}`;
      state.reasoningIndex += 1;
      state.reasoningId = Option.some(nextId);
      out.push({ type: "reasoning-start", id: nextId });
      return nextId;
    });
    out.push({ type: "reasoning-delta", id, delta: part.text });
  }
  if (part.closed) {
    endReasoning(state, out);
  }
};

const handleTextDelta = (
  content: Option.Option<string>,
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  if (Option.isNone(content) || String.isEmpty(content.value)) {
    return;
  }
  if (!state.textStarted) {
    state.textStarted = true;
    out.push({ type: "text-start", id: context.textId });
  }
  out.push({ type: "text-delta", id: context.textId, delta: content.value });
};

/**
 * Returns the accumulator for a streamed tool call's index, creating and
 * registering it on first sight and back-filling a name that arrived in a
 * later fragment.
 */
const getOrCreateToolAccumulator = (
  toolCall: Wire.ChunkToolCall,
  index: number,
  state: StreamState,
  context: StreamContext,
): ToolAccumulator => {
  const existing = MutableHashMap.get(state.tools, index);
  if (Option.isSome(existing)) {
    if (String.isEmpty(existing.value.name) && Predicate.isNotUndefined(toolCall.function?.name)) {
      existing.value.name = toolCall.function.name;
    }
    return existing.value;
  }
  const created: ToolAccumulator = {
    id: toolCall.id ?? `${context.textId}-tool-${index}`,
    name: toolCall.function?.name ?? "",
    started: false,
    args: "",
  };
  MutableHashMap.set(state.tools, index, created);
  state.toolOrder.push(index);
  return created;
};

const handleToolCallDelta = (
  toolCall: Wire.ChunkToolCall,
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  const index = toolCall.index ?? 0;
  const accumulator = getOrCreateToolAccumulator(toolCall, index, state, context);

  if (!accumulator.started) {
    accumulator.started = true;
    out.push({ type: "tool-params-start", id: accumulator.id, name: accumulator.name });
  }

  const argsFragment = toolCall.function?.arguments;
  if (Predicate.isNotUndefined(argsFragment) && String.isNonEmpty(argsFragment)) {
    accumulator.args += argsFragment;
    out.push({ type: "tool-params-delta", id: accumulator.id, delta: argsFragment });
  }
};

const handleChunk = (
  chunk: Wire.ChatCompletionChunk,
  state: StreamState,
  context: StreamContext,
): Array<Response.StreamPartEncoded> => {
  const out: Array<Response.StreamPartEncoded> = [];
  emitResponseMetadata(chunk, state, context, out);

  const choice = chunk.choices[0];
  if (Predicate.isUndefined(choice)) {
    if (!state.finished && Predicate.isNotNullish(chunk.usage)) {
      finalize(state, context, out, chunk, "stop");
    }
    return out;
  }

  Array.forEach(Wire.contentParts(choice.delta.content), (part) => {
    if (part.type === "reasoning") {
      handleReasoningDelta(part, state, context, out);
    } else if (String.isNonEmpty(part.text)) {
      endReasoning(state, out);
      handleTextDelta(Option.some(part.text), state, context, out);
    }
  });

  const toolCalls = choice.delta.tool_calls;
  if (Predicate.isNotNullish(toolCalls) && Array.isReadonlyArrayNonEmpty(toolCalls)) {
    endReasoning(state, out);
    Array.forEach(toolCalls, (toolCall) => handleToolCallDelta(toolCall, state, context, out));
  }

  if (Predicate.isNotNullish(choice.finish_reason)) {
    finalize(state, context, out, chunk, choice.finish_reason);
  }

  return out;
};

/** Emits the terminal stream parts for a completed streaming response. */
const finalize = (
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
  chunk: Wire.ChatCompletionChunk,
  finishReason: string,
): void => {
  if (state.finished) {
    return;
  }
  state.finished = true;

  endReasoning(state, out);
  if (state.textStarted && !state.textEnded) {
    state.textEnded = true;
    out.push({ type: "text-end", id: context.textId });
  }

  out.push(
    ...Array.flatMap(state.toolOrder, (index) =>
      Option.match(MutableHashMap.get(state.tools, index), {
        onNone: (): Array<Response.StreamPartEncoded> => [],
        onSome: (accumulator): Array<Response.StreamPartEncoded> => [
          { type: "tool-params-end", id: accumulator.id },
          {
            type: "tool-call",
            id: accumulator.id,
            name: accumulator.name,
            params: Wire.parseJsonLenient(
              String.isNonEmpty(accumulator.args) ? accumulator.args : "{}",
            ),
            providerExecuted: false,
          },
        ],
      }),
    ),
  );

  out.push({
    type: "finish",
    reason: mapFinishReason(Option.some(finishReason)),
    usage: makeUsage(chunk.usage),
    response: context.response,
  });
};
