/**
 * `CohereLanguageModel` — the Cohere implementation of Effect AI's
 * `LanguageModel` service over Command chat models. It translates Effect AI
 * prompts, tools, and structured-output requests into Cohere `/v2/chat`
 * requests (via {@link CohereClient}), then converts regular and streaming
 * Cohere responses back into Effect AI response parts.
 *
 * The public surface mirrors `MistralLanguageModel` /
 * `@effect/ai-anthropic`'s `AnthropicLanguageModel`: {@link model} for a
 * providable model descriptor, {@link layer} for a
 * `LanguageModel.LanguageModel` layer over {@link CohereClient}, {@link make}
 * for the service effect, and {@link withConfigOverride} for per-effect
 * request tuning. Nothing downstream of `LanguageModel.LanguageModel` needs to
 * know the provider is Cohere.
 *
 * Structured output uses Cohere's native `response_format` with a JSON schema
 * — the model returns the JSON as ordinary message content, which the
 * framework parses against the caller's schema. Tool-call parameters are
 * returned as parsed JSON; the framework validates them against the toolkit.
 *
 * Cohere v2 tool-choice cannot pin a single tool or express "auto" as a
 * value: `auto` omits `tool_choice`, `required` sends `REQUIRED`, `none`
 * sends `NONE`, and a specific-tool / `oneOf` directive is expressed by
 * filtering the `tools` array (plus `REQUIRED` when the mode demands a call).
 * `tool_choice` (`REQUIRED` / `NONE`, sent for `toolChoice: "required"`, a
 * named tool, or `"none"` with a toolkit) is only accepted by Command R7B and
 * newer; on older models (`command-r`, `command-r-plus` and their dated
 * releases) use `"auto"`.
 *
 * Grounded generation: `documents` in {@link Config} are sent with every
 * request, and the citations Cohere returns become `source` parts, one per
 * cited document, with the cited span under `metadata.cohere`. `thinking`
 * content becomes reasoning parts. Cohere rejects `response_format` alongside
 * documents or tools, so that combination fails before the request.
 *
 * User messages accept image file parts; any other media type fails with an
 * `AiError`. Every transport, HTTP-status and decoding failure leaves the
 * model as an `AiError`, its reason derived from the HTTP status.
 *
 * @module CohereLanguageModel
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
import type * as Schema from "effect/Schema";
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
import { CohereClient } from "./CohereClient";
import * as Errors from "./internal/errors";
import { fileToImageUrl, optionalField } from "@thomasfosterau/effect-ext/AiProvider";
import * as Wire from "./internal/wire";

const MODULE = "CohereLanguageModel";

/**
 * A selection of well-known Cohere Command chat model ids, offered for
 * autocomplete only — the constructors accept any string. The `command-r` and
 * `command-r-plus` ids predate Command R7B and reject `tool_choice`, so use
 * `toolChoice: "auto"` with them.
 */
export type Model =
  | "command-a-03-2025"
  | "command-a-vision-07-2025"
  | "command-a-reasoning-08-2025"
  | "command-r-plus"
  | "command-r-plus-08-2024"
  | "command-r"
  | "command-r-08-2024"
  | "command-r7b-12-2024"
  | "command-nightly";

// =============================================================================
// Configuration
// =============================================================================

/**
 * The tunable request fields merged into every Cohere request. Values set on
 * the {@link Config} context service override those supplied to {@link make},
 * {@link layer}, or {@link model}.
 */
export interface ConfigService {
  readonly model?: string;
  readonly temperature?: number;
  /** Nucleus sampling probability (Cohere's `p`, i.e. OpenAI's `top_p`). */
  readonly topP?: number;
  /** Top-k sampling (Cohere's `k`). */
  readonly topK?: number;
  readonly maxTokens?: number;
  readonly seed?: number;
  readonly stopSequences?: ReadonlyArray<string>;
  readonly presencePenalty?: number;
  readonly frequencyPenalty?: number;
  /** Documents to ground the answer in; the response cites them as `source` parts. */
  readonly documents?: ReadonlyArray<
    string | { readonly id?: string; readonly data: { readonly [key: string]: Schema.Json } }
  >;
  /** How Cohere generates citations for a grounded answer. */
  readonly citationMode?: "fast" | "accurate" | "off";
  /** Turns reasoning on (with an optional token budget) or off, on models that reason. */
  readonly thinking?:
    | { readonly type: "enabled"; readonly tokenBudget?: number }
    | { readonly type: "disabled" };
  /** Cohere's safety instruction: `CONTEXTUAL` by default on the API. */
  readonly safetyMode?: "CONTEXTUAL" | "STRICT" | "OFF";
  /** Constrains tool calls to the tools' JSON schemas exactly. */
  readonly strictTools?: boolean;
}

/**
 * Context service carrying Cohere request defaults / per-operation overrides.
 * Provide it (or use {@link withConfigOverride}) to tune generation without
 * changing the model's construction-time config.
 */
export class Config extends Context.Service<Config, ConfigService>()(
  "@thomasfosterau/effect-ai-cohere/CohereLanguageModel/Config",
) {}

// =============================================================================
// Language Model
// =============================================================================

/**
 * Creates a Cohere model descriptor that can be provided with
 * `Effect.provide`, carrying provider and model metadata.
 *
 * @see {@link layer} for a `LanguageModel.LanguageModel` layer
 * @see {@link make} for the service effect
 */
export const model = (
  modelName: (string & Record<never, never>) | Model,
  config: Omit<ConfigService, "model"> = {},
): AiModel.Model<"cohere", LanguageModel.LanguageModel, CohereClient> =>
  AiModel.make("cohere", modelName, layer({ model: modelName, config }));

/**
 * Constructs a `LanguageModel` service backed by {@link CohereClient}.
 * Request defaults from `config` are merged with any {@link Config} service in
 * context, the context values winning.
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
}): Effect.fn.Return<LanguageModel.LanguageModel, never, CohereClient> {
  const client = yield* CohereClient;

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
  ): Effect.Effect<Wire.ChatRequest, AiError.AiError> =>
    Effect.gen(function* () {
      const messages = yield* prepareMessages(options.prompt);
      const { tools, toolChoice } = yield* prepareTools(options);
      const responseFormat = yield* prepareResponseFormat(options);
      yield* checkResponseFormat(config, tools ?? [], responseFormat);

      // An unset field is `undefined`, which the JSON body leaves out.
      return {
        model: config.model,
        messages,
        stream,
        temperature: config.temperature,
        p: config.topP,
        k: config.topK,
        max_tokens: config.maxTokens,
        seed: config.seed,
        stop_sequences: config.stopSequences,
        presence_penalty: config.presencePenalty,
        frequency_penalty: config.frequencyPenalty,
        tools,
        tool_choice: toolChoice,
        response_format: Option.getOrUndefined(responseFormat),
        documents: config.documents,
        citation_options: Predicate.isUndefined(config.citationMode)
          ? undefined
          : { mode: citationModes[config.citationMode] },
        thinking: Predicate.isUndefined(config.thinking)
          ? undefined
          : thinkingRequest(config.thinking),
        safety_mode: config.safetyMode,
        strict_tools: config.strictTools,
      };
    });

  return yield* LanguageModel.make({
    generateText: Effect.fnUntraced(function* (options) {
      const config = yield* makeConfig;
      const request = yield* buildRequest(config, options, false);
      annotateRequest(options.span, request);
      const [body, response] = yield* client.chat(request);
      annotateResponse(options.span, {
        id: body.id,
        finishReason: body.finish_reason,
        usage: body.usage ?? body.meta,
      });
      return yield* makeResponse(config.model, body, response);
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
          const [response, events] = yield* client.chatStream(request);
          const context: StreamContext = {
            modelId: config.model,
            textId,
            timestamp,
            response: yield* buildResponseDetails(response),
          };

          const state: StreamState = {
            reasoning: Option.none(),
            reasoningIndex: 0,
            metadataEmitted: false,
            textStarted: false,
            textEnded: false,
            finished: false,
            tools: MutableHashMap.empty(),
            toolOrder: [],
          };
          return events.pipe(
            Stream.tap((event) =>
              Effect.sync(() =>
                annotateResponse(options.span, {
                  id: event.id,
                  finishReason: event.delta?.finish_reason,
                  usage: event.delta?.usage,
                }),
              ),
            ),
            Stream.flatMap((event) => Stream.fromArray(handleEvent(event, state, context))),
          );
        }),
      ),
  });
});

/**
 * Provides {@link CohereLanguageModel} as a `LanguageModel.LanguageModel`
 * layer, drawing {@link CohereClient} from another layer.
 */
export const layer = (options: {
  readonly model: (string & Record<never, never>) | Model;
  readonly config?: Omit<ConfigService, "model">;
}): Layer.Layer<LanguageModel.LanguageModel, never, CohereClient> =>
  Layer.effect(LanguageModel.LanguageModel, make(options));

/**
 * Applies Cohere request overrides to one effect without changing the model's
 * default config. Overrides merge over any existing {@link Config} service and
 * win. Supports both data-first and data-last invocation.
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
 * Converts a `user` message, mapping text parts through and image files to
 * `image_url` blocks. A text-only message collapses to a plain string. A
 * non-image file part is rejected — Cohere chat accepts images only (on
 * vision-capable Command models).
 */
/** One user content part as a request part: text, or an image (the only file type Cohere accepts). */
const convertUserPart = (
  part: Prompt.UserMessage["content"][number],
): Effect.Effect<Wire.RequestContentPart, AiError.AiError> => {
  if (part.type === "text") {
    return Effect.succeed({ type: "text", text: part.text });
  }
  if (!part.mediaType.startsWith("image/")) {
    return Effect.fail(
      failure(
        "prepareMessages",
        new AiErrorNs.InvalidUserInputError({
          description: `Cohere chat supports image files only; received '${part.mediaType}'`,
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
 * (omitted when empty), and framework-executed tool calls become
 * `tool_calls`. Reasoning / file / tool-result / approval parts have no
 * Cohere representation and are dropped.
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

/** Converts a `tool` message into one Cohere `tool` message per result. */
const convertToolMessage = (message: Prompt.ToolMessage): Array<Wire.ToolMessageRequest> =>
  Array.flatMap(message.content, (part): Array<Wire.ToolMessageRequest> =>
    part.type === "tool-result"
      ? [
          {
            role: "tool",
            tool_call_id: part.id,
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
 * Converts an Effect AI prompt into the flat Cohere messages array. Each
 * Effect AI message maps to one Cohere message, except a `tool` message, whose
 * results each become their own Cohere `tool` message.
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

/** Converts one Effect AI tool into a Cohere function-tool definition. */
const buildToolRequest = (tool: Tool.Any): Effect.Effect<Wire.ToolRequest, AiError.AiError> =>
  Effect.gen(function* () {
    const name = tool.name;
    if (!Tool.isUserDefined(tool) && !Tool.isDynamic(tool)) {
      return yield* failure(
        "prepareTools",
        new AiErrorNs.InvalidUserInputError({
          description: `Cohere supports user-defined function tools only; received provider-defined tool '${name}'`,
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
  readonly toolChoice?: Wire.ToolChoiceRequest;
}

/**
 * Maps Effect AI's tool-choice directive onto Cohere's, filtering the tool set
 * for a specific-tool or `oneOf` subset. Cohere expresses only `REQUIRED` /
 * `NONE` / (omitted = auto), so a pinned tool is enforced by narrowing the
 * `tools` array to that tool and requiring a call. `"none"` keeps the full
 * tool set and sends `NONE`, so the model sees the tools but cannot call them.
 */
const resolveToolChoice = (
  toolChoice: LanguageModel.ProviderOptions["toolChoice"],
  tools: ReadonlyArray<Wire.ToolRequest>,
): ResolvedToolChoice => {
  if (toolChoice === "auto") {
    return { tools };
  }
  if (toolChoice === "none") {
    return { tools, toolChoice: "NONE" };
  }
  if (toolChoice === "required") {
    return { tools, toolChoice: "REQUIRED" };
  }
  if ("tool" in toolChoice) {
    return {
      tools: tools.filter((tool) => tool.function.name === toolChoice.tool),
      toolChoice: "REQUIRED",
    };
  }
  const allowed = HashSet.fromIterable(toolChoice.oneOf);
  const subset = tools.filter((tool) => HashSet.has(allowed, tool.function.name));
  return toolChoice.mode === "required"
    ? { tools: subset, toolChoice: "REQUIRED" }
    : { tools: subset };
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

const citationModes = { fast: "FAST", accurate: "ACCURATE", off: "OFF" } as const;

const thinkingRequest = (thinking: NonNullable<ConfigService["thinking"]>): Wire.ThinkingRequest =>
  thinking.type === "disabled"
    ? { type: "disabled" }
    : {
        type: "enabled",
        ...optionalField("token_budget", Option.fromUndefinedOr(thinking.tokenBudget)),
      };

/** Cohere rejects `response_format` with documents or tools, so the request fails here instead. */
const checkResponseFormat = (
  config: ConfigService,
  tools: ReadonlyArray<Wire.ToolRequest>,
  responseFormat: Option.Option<Wire.ResponseFormatRequest>,
): Effect.Effect<void, AiError.AiError> => {
  const conflict = Array.isReadonlyArrayNonEmpty(config.documents ?? [])
    ? Option.some("documents")
    : Array.isReadonlyArrayNonEmpty(tools)
      ? Option.some("tools")
      : Option.none();
  return Option.isSome(responseFormat) && Option.isSome(conflict)
    ? Effect.fail(
        failure(
          "prepareResponseFormat",
          new AiErrorNs.InvalidUserInputError({
            description: `Cohere does not accept structured output together with ${conflict.value}`,
          }),
        ),
      )
    : Effect.void;
};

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

    return Option.some({ type: "json_object", schema });
  });

// =============================================================================
// Shared Response Helpers
// =============================================================================

/**
 * Narrows a Cohere finish reason to Effect AI's, case-insensitively — Cohere
 * reports uppercase values (`COMPLETE`, `MAX_TOKENS`, `TOOL_CALL`, …) but has
 * used lowercase (`tool_calls`) in places, so both are accepted.
 */
const mapFinishReason = (reason: Option.Option<string>): Response.FinishReason => {
  if (Option.isNone(reason)) {
    return "unknown";
  }
  return Match.value(reason.value.toLowerCase()).pipe(
    Match.when(Match.is("complete", "stop", "stop_sequence"), (): Response.FinishReason => "stop"),
    Match.when(Match.is("max_tokens", "length"), (): Response.FinishReason => "length"),
    Match.when(Match.is("tool_call", "tool_calls"), (): Response.FinishReason => "tool-calls"),
    Match.when(
      Match.is("error_toxic", "content_filter"),
      (): Response.FinishReason => "content-filter",
    ),
    Match.when(Match.is("error", "error_limit"), (): Response.FinishReason => "error"),
    Match.orElse((): Response.FinishReason => "other"),
  );
};

/** The shared usage envelope Cohere reports under either `usage` or `meta`. */
type UsageEnvelope = Wire.ChatResponse["usage"];

/** Writes the OpenTelemetry GenAI request attributes onto the call's span. */
const annotateRequest = (span: Tracer.Span, request: Wire.ChatRequest): void =>
  Telemetry.addGenAIAnnotations(span, {
    provider: { name: "cohere" },
    operation: { name: "chat" },
    request: {
      model: request.model,
      temperature: request.temperature,
      topP: request.p,
      topK: request.k,
      maxTokens: request.max_tokens,
      seed: request.seed,
      stopSequences: request.stop_sequences,
      frequencyPenalty: request.frequency_penalty,
      presencePenalty: request.presence_penalty,
    },
  });

/**
 * Writes the GenAI response attributes a chat response, or a streaming
 * event, carries onto the call's span. An event without them leaves the span
 * as it is.
 */
const annotateResponse = (
  span: Tracer.Span,
  fields: {
    readonly id: Wire.ChatStreamEvent["id"];
    readonly finishReason: Wire.ChatResponse["finish_reason"];
    readonly usage: UsageEnvelope;
  },
): void => {
  const tokens = fields.usage?.tokens ?? fields.usage?.billed_units;
  Telemetry.addGenAIAnnotations(span, {
    response: {
      id: fields.id,
      finishReasons: Predicate.isString(fields.finishReason) ? [fields.finishReason] : undefined,
    },
    usage: { inputTokens: tokens?.input_tokens, outputTokens: tokens?.output_tokens },
  });
};

const makeUsage = (usage: UsageEnvelope, meta: UsageEnvelope): typeof Response.Usage.Encoded => {
  const tokens = usage?.tokens ?? meta?.tokens ?? undefined;
  return {
    inputTokens: {
      uncached: undefined,
      total: tokens?.input_tokens ?? undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: tokens?.output_tokens ?? undefined,
      text: undefined,
      reasoning: undefined,
    },
  };
};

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

const collectThinking = (content: Wire.ChatResponse["message"]["content"]): string =>
  Array.flatMap(content ?? [], (part) =>
    part.type === "thinking" && Predicate.isNotNullish(part.thinking) ? [part.thinking] : [],
  ).join("");

/** A document's display title: its `title` field when it has one, otherwise its id. */
const documentTitle = (id: string, source: Wire.CitationSource): string => {
  const title = source.document?.["title"];
  return Predicate.isString(title) ? title : id;
};

/**
 * One `source` part per document a citation cites, with the cited span under
 * `metadata.cohere`. Tool-result sources have no document to point at and are
 * left out.
 */
const citationSources = (citation: Wire.Citation): Array<Response.DocumentSourcePartEncoded> =>
  Array.flatMap(citation.sources ?? [], (source): Array<Response.DocumentSourcePartEncoded> =>
    source.type !== "tool" && Predicate.isNotNullish(source.id)
      ? [
          {
            type: "source",
            sourceType: "document",
            id: source.id,
            mediaType: "text/plain",
            title: documentTitle(source.id, source),
            metadata: {
              cohere: {
                start: citation.start ?? null,
                end: citation.end ?? null,
                text: citation.text ?? null,
              },
            },
          },
        ]
      : [],
  );

const collectText = (content: Wire.ChatResponse["message"]["content"]): string => {
  if (Predicate.isNullish(content)) {
    return "";
  }
  return Array.flatMap(content, (part) =>
    (part.type === undefined || part.type === "text") && Predicate.isNotNullish(part.text)
      ? [part.text]
      : [],
  ).join("");
};

const makeResponse = (
  modelId: string,
  body: Wire.ChatResponse,
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<Array<Response.PartEncoded>, AiError.AiError, IdGenerator.IdGenerator> =>
  Effect.gen(function* () {
    const parts: Array<Response.PartEncoded> = [];
    const now = yield* DateTime.now;
    const responseDetails = yield* buildResponseDetails(response);

    parts.push({
      type: "response-metadata",
      id: body.id,
      modelId,
      timestamp: DateTime.formatIso(now),
    });

    const reasoning = collectThinking(body.message.content);
    if (String.isNonEmpty(reasoning)) {
      parts.push({ type: "reasoning", text: reasoning });
    }

    const text = collectText(body.message.content);
    if (String.isNonEmpty(text)) {
      parts.push({ type: "text", text });
    }

    parts.push(...Array.flatMap(body.message.citations ?? [], citationSources));

    const toolCalls = body.message.tool_calls;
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
              params: Wire.parseJsonLenient(toolCall.function.arguments ?? "{}"),
              providerExecuted: false,
            }),
          ),
        { concurrency: 1 },
      );
      parts.push(...toolCallParts);
    }

    parts.push({
      type: "finish",
      reason: mapFinishReason(Option.fromNullishOr(body.finish_reason)),
      usage: makeUsage(body.usage, body.meta),
      response: responseDetails,
    });

    return parts;
  });

const generateId = (): Effect.Effect<string, never, IdGenerator.IdGenerator> =>
  Effect.flatMap(IdGenerator.IdGenerator, (idGen) => idGen.generateId());

// =============================================================================
// Streaming Response Conversion
// =============================================================================

/** Per-stream immutable context: the synthesised text id and metadata. */
interface StreamContext {
  readonly modelId: string;
  readonly textId: string;
  readonly timestamp: string;
  readonly response: typeof Response.HttpResponseDetails.Encoded;
}

/** Accumulated state for one streamed tool call, keyed by its event index. */
interface ToolAccumulator {
  id: string;
  name: string;
  started: boolean;
  args: string;
}

/** Mutable per-stream state threaded across events. */
interface StreamState {
  /** The id of the reasoning block being streamed, if one is open. */
  reasoning: Option.Option<string>;
  reasoningIndex: number;
  metadataEmitted: boolean;
  textStarted: boolean;
  textEnded: boolean;
  finished: boolean;
  readonly tools: MutableHashMap.MutableHashMap<number, ToolAccumulator>;
  readonly toolOrder: Array<number>;
}

/** Normalises Cohere's `tool_calls` delta (object or one-element array) to a single fragment. */
const firstToolCall = (
  toolCalls: NonNullable<
    NonNullable<NonNullable<Wire.ChatStreamEvent["delta"]>["message"]>["tool_calls"]
  >,
): Option.Option<Wire.StreamToolCall> => Array.head(Array.ensure(toolCalls));

const emitResponseMetadata = (
  event: Wire.ChatStreamEvent,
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
    id: event.id,
    modelId: context.modelId,
    timestamp: context.timestamp,
  });
};

const handleTextDelta = (
  text: Option.Option<string>,
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  if (!state.textStarted) {
    state.textStarted = true;
    out.push({ type: "text-start", id: context.textId });
  }
  if (Option.isSome(text) && String.isNonEmpty(text.value)) {
    out.push({ type: "text-delta", id: context.textId, delta: text.value });
  }
};

const endReasoning = (state: StreamState, out: Array<Response.StreamPartEncoded>): void => {
  if (Option.isSome(state.reasoning)) {
    out.push({ type: "reasoning-end", id: state.reasoning.value });
    state.reasoning = Option.none();
  }
};

const handleThinkingDelta = (
  thinking: Option.Option<string>,
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  const id = Option.getOrElse(state.reasoning, () => {
    const next = `${context.textId}-reasoning-${state.reasoningIndex}`;
    state.reasoningIndex += 1;
    state.reasoning = Option.some(next);
    out.push({ type: "reasoning-start", id: next });
    return next;
  });
  if (Option.isSome(thinking) && String.isNonEmpty(thinking.value)) {
    out.push({ type: "reasoning-delta", id, delta: thinking.value });
  }
};

const getOrCreateToolAccumulator = (
  toolCall: Wire.StreamToolCall,
  index: number,
  state: StreamState,
  context: StreamContext,
): ToolAccumulator => {
  const existing = MutableHashMap.get(state.tools, index);
  if (Option.isSome(existing)) {
    const name = toolCall.function?.name;
    if (String.isEmpty(existing.value.name) && Predicate.isNotUndefined(name) && name !== null) {
      existing.value.name = name;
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
  event: Wire.ChatStreamEvent,
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
): void => {
  const toolCalls = event.delta?.message?.tool_calls;
  if (Predicate.isNullish(toolCalls)) {
    return;
  }
  const first = firstToolCall(toolCalls);
  if (Option.isNone(first)) {
    return;
  }
  const toolCall = first.value;
  const index = event.index ?? 0;
  const accumulator = getOrCreateToolAccumulator(toolCall, index, state, context);

  if (!accumulator.started) {
    accumulator.started = true;
    out.push({ type: "tool-params-start", id: accumulator.id, name: accumulator.name });
  }

  const argsFragment = toolCall.function?.arguments;
  if (Predicate.isNotNullish(argsFragment) && String.isNonEmpty(argsFragment)) {
    accumulator.args += argsFragment;
    out.push({ type: "tool-params-delta", id: accumulator.id, delta: argsFragment });
  }
};

/**
 * Converts one Cohere streaming event into zero or more Effect AI stream
 * parts, mutating `state` so text and tool-call fragments are bracketed by the
 * required start/delta/end parts across event boundaries. The first event also
 * yields the `response-metadata` part; the terminal `message-end` event yields
 * the closing `text-end` / `tool-params-end` / `tool-call` / `finish` parts
 * exactly once.
 */
const handleEvent = (
  event: Wire.ChatStreamEvent,
  state: StreamState,
  context: StreamContext,
): Array<Response.StreamPartEncoded> => {
  const out: Array<Response.StreamPartEncoded> = [];
  emitResponseMetadata(event, state, context, out);

  const content = event.delta?.message?.content;

  Match.value(event.type).pipe(
    Match.when(Match.is("content-start", "content-delta"), () => {
      if (content?.type === "thinking" || Predicate.isString(content?.thinking)) {
        handleThinkingDelta(Option.fromNullishOr(content?.thinking), state, context, out);
      } else if (
        Predicate.isNullish(content) ||
        content.type === undefined ||
        content.type === "text"
      ) {
        endReasoning(state, out);
        handleTextDelta(Option.fromNullishOr(content?.text), state, context, out);
      }
    }),
    Match.when("content-end", () => {
      if (Option.isSome(state.reasoning)) {
        endReasoning(state, out);
      } else if (state.textStarted && !state.textEnded) {
        state.textEnded = true;
        out.push({ type: "text-end", id: context.textId });
      }
    }),
    Match.when("citation-start", () => {
      const citations = event.delta?.message?.citations;
      if (Predicate.isNotNullish(citations)) {
        out.push(...Array.flatMap(Array.ensure(citations), citationSources));
      }
    }),
    Match.when(Match.is("tool-call-start", "tool-call-delta"), () =>
      handleToolCallDelta(event, state, context, out),
    ),
    Match.when("message-end", () =>
      finalize(
        state,
        context,
        out,
        Option.fromNullishOr(event.delta?.finish_reason),
        event.delta?.usage,
      ),
    ),
    Match.orElse(() => undefined),
  );

  return out;
};

/** Emits the terminal stream parts for a completed streaming response. */
const finalize = (
  state: StreamState,
  context: StreamContext,
  out: Array<Response.StreamPartEncoded>,
  finishReason: Option.Option<string>,
  usage: Wire.ChatResponse["usage"],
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
    reason: mapFinishReason(finishReason),
    usage: makeUsage(usage, undefined),
    response: context.response,
  });
};
