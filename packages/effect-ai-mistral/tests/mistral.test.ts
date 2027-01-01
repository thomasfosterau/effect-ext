/**
 * Unit tests for the custom Mistral Effect AI provider (`src/MistralClient.ts`
 * and `src/MistralLanguageModel.ts`).
 *
 * The network is stubbed at `FetchHttpClient.Fetch` — the same technique the
 * effect-ai-cloudflare package's provider tests use. Each stub captures the outgoing
 * request (URL, `authorization` header, JSON body) and returns a canned
 * Mistral chat-completions response (or an SSE stream), so the tests exercise
 * request construction, prompt / tool / structured-output conversion, and
 * response decoding without reaching the network.
 *
 * Two streaming behaviours AGENTS.md requires of every streaming provider are
 * proven directly against a pull-based SSE body that releases one frame per
 * pull:
 *   - **backpressure** — `streamText` pulls frames incrementally, so a partial
 *     consumer neither drains nor buffers the whole HTTP body;
 *   - **interruption** — interrupting the consuming Effect aborts the in-flight
 *     request (its `AbortSignal` fires) and cancels the response body stream.
 *
 * @module tests/mistral
 */

import { describe, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Predicate from "effect/Predicate";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Struct from "effect/Struct";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import { AiError, LanguageModel, Tool, Toolkit } from "effect/ai";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as DocumentParseModel from "@thomasfosterau/effect-ext/DocumentParseModel";
import {
  MistralClient,
  MistralDocumentParseModel,
  MistralLanguageModel,
} from "@thomasfosterau/effect-ai-mistral";
import { expectFailureInstanceOf, recordingTracer } from "./helpers/effect";
import { MediaType } from "@thomasfosterau/effect-ext/Mime";

// ── Fetch stubbing ────────────────────────────────────────────────────

interface CapturedRequest {
  readonly url: string;
  readonly authorization: Option.Option<string>;
  readonly headers: Record<string, string>;
  readonly body: RequestBody;
}

/** The JSON body of a captured request, decoded: the fields the tests read, then any other key. */
const RequestBody = Schema.StructWithRest(
  Schema.Struct({
    model: Schema.optionalKey(Schema.String),
    stream: Schema.optionalKey(Schema.Boolean),
    temperature: Schema.optionalKey(Schema.Finite),
    messages: Schema.optionalKey(Schema.Array(Schema.Record(Schema.String, Schema.Json))),
    tools: Schema.optionalKey(Schema.Array(Schema.Record(Schema.String, Schema.Json))),
    tool_choice: Schema.optionalKey(Schema.Json),
    response_format: Schema.optionalKey(
      Schema.Struct({
        type: Schema.optionalKey(Schema.String),
        json_schema: Schema.optionalKey(Schema.Struct({ name: Schema.optionalKey(Schema.String) })),
      }),
    ),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
type RequestBody = typeof RequestBody.Type;

/** A captured body: the decoded JSON, or `{}` for a request without one. */
const decodeBody = (text: string): RequestBody =>
  Option.getOrElse(Schema.decodeOption(Schema.fromJsonString(RequestBody))(text), () => ({}));

const makeFetch = (respond: (captured: CapturedRequest) => Response) => {
  const calls: Array<CapturedRequest> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = decodeBody(await request.clone().text());
    const captured: CapturedRequest = {
      url: request.url,
      authorization: Option.fromNullishOr(request.headers.get("authorization")),
      headers: Record.fromEntries(request.headers),
      body,
    };
    calls.push(captured);
    return respond(captured);
  };
  return { calls, fetch };
};

/** Serialises a canned response fixture as JSON text. */
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const jsonResponse = (body: Schema.Json, status = 200): Response =>
  new Response(toJson(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const sseResponse = (frames: ReadonlyArray<unknown>): Response => {
  const text =
    frames
      .map((frame) => `data: ${Predicate.isString(frame) ? frame : toJson(frame)}\n\n`)
      .join("") + "data: [DONE]\n\n";
  return new Response(text, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
};

const completion = (over?: Record<string, Schema.Json>) => ({
  id: "cmpl_1",
  object: "chat.completion",
  model: "mistral-large-latest",
  created: 1,
  choices: [
    { index: 0, message: { role: "assistant", content: "Bonjour" }, finish_reason: "stop" },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
  ...over,
});

const modelLayer = (options?: {
  readonly apiKey?: Redacted.Redacted;
  readonly config?: Omit<MistralLanguageModel.ConfigService, "model">;
}) =>
  MistralLanguageModel.layer({
    model: "mistral-large-latest",
    ...Struct.pick(options ?? {}, ["config"]),
  }).pipe(
    Layer.provide(
      MistralClient.layer({
        apiKey: options?.apiKey ?? Redacted.make("test-key"),
      }),
    ),
    Layer.provide(FetchHttpClient.layer),
  );

// ── Text generation ───────────────────────────────────────────────────

describe("MistralLanguageModel.generateText", () => {
  layer(modelLayer())((test) => {
    test.effect("decodes mixed reasoning and answer chunks without mixing their text", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: [
                      { type: "reference", reference_ids: ["source"] },
                      {
                        type: "thinking",
                        thinking: [{ type: "text", text: "Compare the values." }],
                        closed: true,
                      },
                      { type: "text", text: "The answer is 7." },
                    ],
                  },
                  finish_reason: "stop",
                },
              ],
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({ prompt: "Calculate 3 + 4" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.text).toBe("The answer is 7.");
        expect(response.reasoningText).toBe("Compare the values.");
        expect(response.finishReason).toBe("stop");
      }),
    );

    test.effect(
      "posts to the chat-completions endpoint with a bearer token and decodes the reply",
      () =>
        Effect.gen(function* () {
          const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

          const response = yield* LanguageModel.generateText({ prompt: "dis bonjour" }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          );

          expect(calls).toHaveLength(1);
          expect(calls[0]?.url).toBe("https://api.mistral.ai/v1/chat/completions");
          expect(calls[0]?.authorization).toEqual(Option.some("Bearer test-key"));
          expect(calls[0]?.body.model).toBe("mistral-large-latest");
          expect(calls[0]?.body.stream).toBe(false);
          expect(response.text).toBe("Bonjour");
          expect(response.usage.inputTokens.total).toBe(10);
          expect(response.usage.outputTokens.total).toBe(3);
          expect(response.finishReason).toBe("stop");
        }),
    );
  });

  layer(
    MistralLanguageModel.layer({ model: "mistral-small-latest" }).pipe(
      Layer.provide(MistralClient.layer({})),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("omits the authorization header when constructed without an API key", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.authorization).toEqual(Option.none());
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("translates each prompt message into its Mistral wire form", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({
          prompt: [
            { role: "system", content: "be brief" },
            {
              role: "user",
              content: [
                { type: "text", text: "look" },
                { type: "file", mediaType: "image/png", data: "data:image/png;base64,AAAA" },
              ],
            },
            {
              role: "assistant",
              content: [
                { type: "text", text: "checking" },
                {
                  type: "tool-call",
                  id: "call_1",
                  name: "get_weather",
                  params: { city: "Paris" },
                  providerExecuted: false,
                },
              ],
            },
            {
              role: "tool",
              content: [
                {
                  type: "tool-result",
                  id: "call_1",
                  name: "get_weather",
                  isFailure: false,
                  result: { temp: 20 },
                },
              ],
            },
          ],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        const messages = calls[0]?.body.messages ?? [];
        expect(messages[0]).toEqual({ role: "system", content: "be brief" });
        expect(messages[1]).toEqual({
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          ],
        });
        expect(messages[2]).toEqual({
          role: "assistant",
          content: "checking",
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: { name: "get_weather", arguments: '{"city":"Paris"}' },
            },
          ],
        });
        expect(messages[3]).toEqual({
          role: "tool",
          tool_call_id: "call_1",
          name: "get_weather",
          content: '{"temp":20}',
        });
      }),
    );

    test.effect("collapses a text-only user message into a plain string", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "just text" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body.messages?.[0]).toEqual({ role: "user", content: "just text" });
      }),
    );

    test.effect("sends a PDF file part as a document_url block", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({
          prompt: [
            {
              role: "user",
              content: [
                { type: "text", text: "Summarise" },
                {
                  type: "file",
                  mediaType: "application/pdf",
                  data: new URL("https://example.com/paper.pdf"),
                },
                { type: "file", mediaType: "application/pdf", data: "JVBERi0=" },
              ],
            },
          ],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.messages?.[0]).toEqual({
          role: "user",
          content: [
            { type: "text", text: "Summarise" },
            { type: "document_url", document_url: "https://example.com/paper.pdf" },
            { type: "document_url", document_url: "data:application/pdf;base64,JVBERi0=" },
          ],
        });
      }),
    );

    test.effect("reports reasoning tokens from completion_tokens_details", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              usage: {
                prompt_tokens: 10,
                completion_tokens: 30,
                total_tokens: 40,
                completion_tokens_details: { reasoning_tokens: 24 },
              },
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({ prompt: "think" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.usage.outputTokens.reasoning).toBe(24);
      }),
    );

    test.effect("rejects unsupported (non-image) file parts with an AiError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse(completion()));

        yield* expectFailureInstanceOf(
          LanguageModel.generateText({
            prompt: [
              {
                role: "user",
                content: [{ type: "file", mediaType: "application/zip", data: "AAAA" }],
              },
            ],
          }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch)),
          AiError.AiError,
        );
      }),
    );

    test.effect("maps a 429 to a RateLimitError with its Retry-After delay", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          Response.json(
            { message: "rate limited" },
            { status: 429, headers: { "retry-after": "7" } },
          ),
        );

        const failure = yield* expectFailureInstanceOf(
          LanguageModel.generateText({ prompt: "hi" }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );
        expect(failure.reason._tag).toBe("RateLimitError");
        expect(failure.retryAfter && Duration.toSeconds(failure.retryAfter)).toBe(7);
      }),
    );

    test.effect(
      "sends URL and wildcard-typed images, a tool-call-only turn and a text tool result",
      () =>
        Effect.gen(function* () {
          const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

          yield* LanguageModel.generateText({
            prompt: [
              {
                role: "user",
                content: [
                  {
                    type: "file",
                    mediaType: "image/png",
                    data: new URL("https://example.com/a.png"),
                  },
                  { type: "file", mediaType: "image/png", data: "https://example.com/b.png" },
                  { type: "file", mediaType: "image/*", data: "QUJD" },
                ],
              },
              {
                role: "assistant",
                content: [
                  {
                    type: "tool-call",
                    id: "call_1",
                    name: "get_weather",
                    params: { city: "Paris" },
                    providerExecuted: false,
                  },
                ],
              },
              {
                role: "tool",
                content: [
                  {
                    type: "tool-result",
                    id: "call_1",
                    name: "get_weather",
                    isFailure: false,
                    result: "sunny",
                  },
                ],
              },
            ],
          }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

          const messages = calls[0]?.body.messages ?? [];
          expect(messages[0]).toEqual({
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "https://example.com/a.png" } },
              { type: "image_url", image_url: { url: "https://example.com/b.png" } },
              { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } },
            ],
          });
          expect(messages[1]).toMatchObject({ role: "assistant", content: null });
          expect(messages[2]).toMatchObject({
            role: "tool",
            tool_call_id: "call_1",
            content: "sunny",
          });
        }),
    );

    test.effect("omits a tool result's content key when the result is undefined", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({
          prompt: [
            {
              role: "tool",
              content: [
                {
                  type: "tool-result",
                  id: "call_1",
                  name: "get_weather",
                  isFailure: false,
                  result: undefined,
                },
              ],
            },
          ],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        const message = calls[0]?.body.messages?.[0];
        expect(message).toEqual({ role: "tool", tool_call_id: "call_1", name: "get_weather" });
      }),
    );

    test.effect("maps a success body that is not JSON at all to an InvalidOutputError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(
          () =>
            new Response("not json", {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
        );

        const error = yield* expectFailureInstanceOf(
          LanguageModel.generateText({ prompt: "hi" }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );
        expect(error.reason._tag).toBe("InvalidOutputError");
      }),
    );

    test.effect("maps an undecodable success body to an AiError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse({ not: "a completion" }));

        yield* expectFailureInstanceOf(
          LanguageModel.generateText({ prompt: "hi" }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );
      }),
    );
  });
});

// ── Configuration ─────────────────────────────────────────────────────

describe("MistralLanguageModel configuration", () => {
  layer(modelLayer({ config: { temperature: 0.2, maxTokens: 128 } }))((test) => {
    test.effect("threads construction-time config into the request", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body.temperature).toBe(0.2);
      }),
    );
  });

  layer(
    modelLayer({
      config: { reasoningEffort: "high", parallelToolCalls: false, safePrompt: true },
    }),
  )((test) => {
    test.effect("sends reasoning_effort, parallel_tool_calls and safe_prompt when set", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body).toMatchObject({
          reasoning_effort: "high",
          parallel_tool_calls: false,
          safe_prompt: true,
        });
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("leaves the reasoning and safety fields out when unset", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body).not.toHaveProperty("reasoning_effort");
        expect(calls[0]?.body).not.toHaveProperty("parallel_tool_calls");
        expect(calls[0]?.body).not.toHaveProperty("safe_prompt");
      }),
    );
  });

  layer(modelLayer({ config: { temperature: 0.2 } }))((test) => {
    test.effect("lets withConfigOverride win over construction-time config", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          MistralLanguageModel.withConfigOverride({ temperature: 0.9 }),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body.temperature).toBe(0.9);
      }),
    );
  });

  const clientLayer = MistralClient.layerConfig({
    apiKey: Config.succeed(Redacted.make("cfg-key")),
    apiUrl: Config.succeed("https://proxy.example"),
  });
  layer(
    MistralLanguageModel.layer({ model: "ministral-8b-latest" }).pipe(
      Layer.provide(clientLayer),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("provides the model through a Config-driven client layer", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.url).toBe("https://proxy.example/v1/chat/completions");
        expect(calls[0]?.authorization).toEqual(Option.some("Bearer cfg-key"));
      }),
    );
  });

  const descriptor = MistralLanguageModel.model("mistral-small-latest", { temperature: 0.3 });
  layer(
    descriptor.pipe(
      Layer.provide(MistralClient.layer({ apiKey: Redacted.make("test-key") })),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("builds an AiModel descriptor that provides the model and its config", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        expect(descriptor.provider).toBe("mistral");
        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body.model).toBe("mistral-small-latest");
        expect(calls[0]?.body.temperature).toBe(0.3);
      }),
    );
  });
});

// ── Structured output ─────────────────────────────────────────────────

layer(modelLayer())("MistralLanguageModel.generateObject", (test) => {
  test.effect("requests a json_schema response format and decodes the object", () =>
    Effect.gen(function* () {
      const { calls, fetch } = makeFetch(() =>
        jsonResponse(
          completion({
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: toJson({ city: "Paris" }) },
                finish_reason: "stop",
              },
            ],
          }),
        ),
      );

      const response = yield* LanguageModel.generateObject({
        prompt: "which city",
        objectName: "city_result",
        schema: Schema.Struct({ city: Schema.String }),
      }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      expect(calls[0]?.body.response_format?.type).toBe("json_schema");
      expect(calls[0]?.body.response_format?.json_schema?.name).toBe("city_result");
      expect(response.value).toEqual({ city: "Paris" });
    }),
  );
});

// ── Tool calling ──────────────────────────────────────────────────────

const weatherTool = Tool.make("get_weather", {
  description: "Look up the weather for a city",
  parameters: Schema.Struct({ city: Schema.String }),
  success: Schema.String,
});
const weatherToolkit = Toolkit.make(weatherTool);
const weatherHandlers = weatherToolkit.toLayer({
  get_weather: ({ city }) => Effect.succeed(`sunny in ${city}`),
});

/** The exact wire definition `weatherTool` is sent as. */
const weatherToolRequest = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Look up the weather for a city",
    parameters: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
      additionalProperties: true,
    },
  },
};

describe("MistralLanguageModel tool calling", () => {
  layer(Layer.merge(modelLayer(), weatherHandlers))((test) => {
    test.effect("sends tool definitions and resolves the model's tool call", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_9",
                        type: "function",
                        function: { name: "get_weather", arguments: '{"city":"Paris"}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({
          prompt: "weather in Paris?",
          toolkit: weatherToolkit,
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        const tools = calls[0]?.body.tools ?? [];
        expect(tools[0]).toMatchObject({ function: { name: "get_weather" } });
        expect(calls[0]?.body.tool_choice).toBe("auto");
        expect(response.toolCalls).toHaveLength(1);
        expect(response.toolResults[0]?.result).toBe("sunny in Paris");
      }),
    );

    test.effect('maps a required tool choice to Mistral\'s "any"', () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: { name: "get_weather", arguments: '{"city":"Lyon"}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }),
          ),
        );

        yield* LanguageModel.generateText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          toolChoice: "required",
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.tool_choice).toBe("any");
      }),
    );

    test.effect('sends the full tool set with Mistral\'s "none" for a none tool choice', () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        const response = yield* LanguageModel.generateText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          toolChoice: "none",
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        // The model sees the tools but is forbidden from calling them.
        // The whole body is pinned, so a stray or missing field fails the test.
        expect(calls[0]?.body).toEqual({
          model: "mistral-large-latest",
          messages: [{ role: "user", content: "weather?" }],
          stream: false,
          tools: [weatherToolRequest],
          tool_choice: "none",
        });
        expect(response.text).toBe("Bonjour");
        expect(response.toolCalls).toHaveLength(0);
      }),
    );

    test.effect('keeps Mistral\'s "auto" for an auto oneOf subset', () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          toolChoice: { mode: "auto", oneOf: ["get_weather"] } as const,
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.tool_choice).toBe("auto");
        expect(calls[0]?.body.tools).toEqual([weatherToolRequest]);
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("sends neither tools nor tool_choice without a toolkit", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        // Without a toolkit, LanguageModel forwards toolChoice "none" with no tools.
        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.body).not.toHaveProperty("tools");
        expect(calls[0]?.body).not.toHaveProperty("tool_choice");
      }),
    );
  });
});

// ── Streaming ─────────────────────────────────────────────────────────

describe("MistralLanguageModel telemetry", () => {
  layer(modelLayer({ config: { temperature: 0.2, maxTokens: 128 } }))((test) => {
    test.effect("writes the GenAI request, response and usage attributes on the span", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse(completion()));
        const { tracer, spans } = recordingTracer();

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        const attributes = spans.find(
          (span) => span.name === "LanguageModel.generateText",
        )?.attributes;
        expect(Record.fromEntries(attributes ?? [])).toMatchObject({
          "gen_ai.provider.name": "mistral_ai",
          "gen_ai.operation.name": "chat",
          "gen_ai.request.model": "mistral-large-latest",
          "gen_ai.request.temperature": 0.2,
          "gen_ai.request.max_tokens": 128,
          "gen_ai.response.id": "cmpl_1",
          "gen_ai.response.finish_reasons": ["stop"],
          "gen_ai.usage.input_tokens": 10,
          "gen_ai.usage.output_tokens": 3,
        });
      }),
    );

    test.effect("writes the response attributes from the final streaming chunk", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s1",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: { content: "Hi" } }],
            },
            {
              id: "s1",
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
            },
          ]),
        );
        const { tracer, spans } = recordingTracer();

        yield* LanguageModel.streamText({ prompt: "hi" }).pipe(
          Stream.runDrain,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.provideService(Tracer.Tracer, tracer),
        );

        const attributes = spans.find(
          (span) => span.name === "LanguageModel.streamText",
        )?.attributes;
        expect(Record.fromEntries(attributes ?? [])).toMatchObject({
          "gen_ai.provider.name": "mistral_ai",
          "gen_ai.response.id": "s1",
          "gen_ai.response.finish_reasons": ["stop"],
          "gen_ai.usage.input_tokens": 4,
          "gen_ai.usage.output_tokens": 1,
        });
      }),
    );
  });
});

describe("MistralLanguageModel.streamText", () => {
  layer(modelLayer())((test) => {
    test.effect("closes pending reasoning even when the stream finishes without answer text", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s-reasoning-only",
              choices: [
                {
                  index: 0,
                  delta: {
                    content: [{ type: "thinking", thinking: [{ type: "text", text: "Partial." }] }],
                  },
                },
              ],
            },
            {
              id: "s-reasoning-only",
              choices: [{ index: 0, delta: {}, finish_reason: "length" }],
            },
          ]),
        );

        const parts = yield* LanguageModel.streamText({ prompt: "Calculate 3 + 4" }).pipe(
          Stream.runCollect,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(parts.map((part) => part.type)).toEqual([
          "response-metadata",
          "reasoning-start",
          "reasoning-delta",
          "reasoning-end",
          "finish",
        ]);
        expect(parts.find((part) => part.type === "finish")?.reason).toBe("length");
      }),
    );

    test.effect("ends reasoning before mixed-chunk answer text and keeps later string deltas", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s-reasoning",
              choices: [
                {
                  index: 0,
                  delta: {
                    content: [{ type: "thinking", thinking: [{ type: "text", text: "Check." }] }],
                  },
                },
              ],
            },
            {
              id: "s-reasoning",
              choices: [
                {
                  index: 0,
                  delta: {
                    content: [
                      { type: "thinking", thinking: [], closed: true },
                      { type: "text", text: "Answer" },
                    ],
                  },
                },
              ],
            },
            {
              id: "s-reasoning",
              choices: [{ index: 0, delta: { content: " here." }, finish_reason: "stop" }],
            },
          ]),
        );

        const parts = yield* LanguageModel.streamText({ prompt: "Calculate 3 + 4" }).pipe(
          Stream.runCollect,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(parts.map((part) => part.type)).toEqual([
          "response-metadata",
          "reasoning-start",
          "reasoning-delta",
          "reasoning-end",
          "text-start",
          "text-delta",
          "text-delta",
          "text-end",
          "finish",
        ]);
        expect(
          parts.filter((part) => part.type === "reasoning-delta").map((part) => part.delta),
        ).toEqual(["Check."]);
        expect(
          parts.filter((part) => part.type === "text-delta").map((part) => part.delta),
        ).toEqual(["Answer", " here."]);
      }),
    );
  });

  layer(Layer.merge(modelLayer(), weatherHandlers))((test) => {
    test.effect('streams with the full tool set and Mistral\'s "none" for a none tool choice', () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s9",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: { role: "assistant", content: "Bonjour" } }],
            },
            {
              id: "s9",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            },
          ]),
        );

        const parts = yield* LanguageModel.streamText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          toolChoice: "none",
        }).pipe(Stream.runCollect, Effect.provideService(FetchHttpClient.Fetch, fetch));

        // The streaming request carries the same tools and directive.
        expect(calls[0]?.body).toEqual({
          model: "mistral-large-latest",
          messages: [{ role: "user", content: "weather?" }],
          stream: true,
          tools: [weatherToolRequest],
          tool_choice: "none",
        });
        expect(parts.some((part) => part.type === "tool-call")).toBe(false);
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("emits bracketed text parts and a finish part from an SSE stream", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s1",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: { role: "assistant", content: "Hello" } }],
            },
            {
              id: "s1",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: { content: " world" }, finish_reason: null }],
            },
            {
              id: "s1",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
            },
          ]),
        );

        const parts = yield* LanguageModel.streamText({ prompt: "greet" }).pipe(
          Stream.runCollect,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        const types = parts.map((part) => part.type);
        expect(types[0]).toBe("response-metadata");
        expect(types).toContain("text-start");
        expect(types).toContain("text-end");

        const text = parts
          .filter((part) => part.type === "text-delta")
          .map((part) => part.delta)
          .join("");
        expect(text).toBe("Hello world");

        const finish = parts.find((part) => part.type === "finish");
        expect(finish).toBeDefined();
        expect(finish?.reason).toBe("stop");
      }),
    );
  });

  layer(Layer.merge(modelLayer(), weatherHandlers))((test) => {
    test.effect("assembles a streamed tool call across chunks", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s2",
              model: "mistral-large-latest",
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_5",
                        function: { name: "get_weather", arguments: '{"ci' },
                      },
                    ],
                  },
                },
              ],
            },
            {
              id: "s2",
              model: "mistral-large-latest",
              choices: [
                {
                  index: 0,
                  delta: { tool_calls: [{ index: 0, function: { arguments: 'ty":"Nice"}' } }] },
                },
              ],
            },
            {
              id: "s2",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            },
          ]),
        );

        const parts = yield* LanguageModel.streamText({
          prompt: "weather",
          toolkit: weatherToolkit,
          disableToolCallResolution: true,
        }).pipe(Stream.runCollect, Effect.provideService(FetchHttpClient.Fetch, fetch));

        const types = parts.map((part) => part.type);
        expect(types).toContain("tool-params-start");
        expect(types).toContain("tool-params-end");

        const toolCall = parts.find((part) => part.type === "tool-call");
        expect(toolCall).toBeDefined();
        expect(toolCall?.params).toEqual({ city: "Nice" });
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("finishes a stream that ends with a usage-only chunk", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          sseResponse([
            {
              id: "s3",
              model: "mistral-large-latest",
              choices: [{ index: 0, delta: { content: "hi" } }],
            },
            {
              id: "s3",
              model: "mistral-large-latest",
              choices: [],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            },
          ]),
        );

        const parts = yield* LanguageModel.streamText({ prompt: "hi" }).pipe(
          Stream.runCollect,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(parts.some((part) => part.type === "finish")).toBe(true);
      }),
    );
  });
});

// ── Streaming backpressure and interruption ───────────────────────────

/**
 * A pull-based SSE body that releases one `data:` frame per consumer pull,
 * recording how many pulls happened and whether the body was cancelled, plus
 * the `AbortSignal` the client handed to `fetch` — the instrument for the
 * backpressure and interruption assertions. With `hang`, every pull after the
 * frames run out stays pending forever instead of closing the body, so the
 * consumer blocks mid-stream until it is interrupted.
 */
const makeChunkedSseFetch = (frames: ReadonlyArray<unknown>, hang = false) => {
  const encoder = new TextEncoder();
  const state = { pulled: 0, cancelled: false, signal: Option.none<AbortSignal>() };
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.pulled += 1;
      const frame = frames[index];
      if (frame !== undefined) {
        index += 1;
        controller.enqueue(encoder.encode(`data: ${toJson(frame)}\n\n`));
        return undefined;
      }
      if (hang) {
        return new Promise<void>(() => {});
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
      return undefined;
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    state.signal = Option.fromNullishOr(init?.signal);
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  return { fetch, state };
};

const textDeltaFrame = (text: string) => ({
  id: "s4",
  model: "mistral-large-latest",
  choices: [{ index: 0, delta: { content: text } }],
});

layer(modelLayer())("MistralLanguageModel.streamText backpressure and interruption", (test) => {
  test.effect("pulls SSE frames incrementally — a partial consumer does not drain the body", () =>
    Effect.gen(function* () {
      const frames = globalThis.Array.from({ length: 50 }, (_, index) =>
        textDeltaFrame(`t${index}`),
      );
      const { fetch, state } = makeChunkedSseFetch(frames);
      // The pull count at the moment each text delta reached the consumer.
      const pulledAtDelta: Array<number> = [];

      const deltas = yield* LanguageModel.streamText({ prompt: "count" }).pipe(
        Stream.filter((part) => part.type === "text-delta"),
        Stream.tap(() => Effect.sync(() => pulledAtDelta.push(state.pulled))),
        Stream.take(3),
        Stream.runCollect,
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(deltas.map((part) => part.delta)).toEqual(["t0", "t1", "t2"]);
      // Each delta arrived after only a handful of frames had been pulled…
      expect(pulledAtDelta.every((pulled) => pulled < 10)).toBe(true);
      // …and the body was never drained: backpressure held, no unbounded buffering.
      expect(state.pulled).toBeLessThan(frames.length);
      // Ending consumption early cancelled the underlying HTTP body stream.
      expect(state.cancelled).toBe(true);
    }),
  );

  test.effect("aborts the in-flight HTTP stream when the consuming Effect is interrupted", () =>
    Effect.gen(function* () {
      const { fetch, state } = makeChunkedSseFetch([textDeltaFrame("Hello")], true);

      yield* Effect.gen(function* () {
        const latch = yield* Deferred.make<void>();
        const fiber = yield* Effect.forkChild(
          LanguageModel.streamText({ prompt: "greet" }).pipe(
            Stream.tap((part) =>
              part.type === "text-delta" ? Deferred.succeed(latch, undefined) : Effect.void,
            ),
            Stream.runDrain,
          ),
        );
        yield* Deferred.await(latch);
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

      // Interrupting the Effect aborted the in-flight HTTP request…
      expect(Option.isSome(state.signal) && state.signal.value.aborted).toBe(true);
      // …and cancelled the response body stream.
      expect(state.cancelled).toBe(true);
    }),
  );
});

// ── Additional request / conversion coverage ──────────────────────────

describe("MistralLanguageModel request construction", () => {
  layer(
    modelLayer({
      config: {
        temperature: 0.1,
        topP: 0.9,
        maxTokens: 64,
        randomSeed: 7,
        stop: ["STOP"],
        presencePenalty: 0.5,
        frequencyPenalty: 0.25,
      },
    }),
  )((test) => {
    test.effect("threads every tunable config field into the request body", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        const body = calls[0]?.body ?? {};
        expect(body.top_p).toBe(0.9);
        expect(body.max_tokens).toBe(64);
        expect(body.random_seed).toBe(7);
        expect(body.stop).toEqual(["STOP"]);
        expect(body.presence_penalty).toBe(0.5);
        expect(body.frequency_penalty).toBe(0.25);
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("encodes image file parts from a URL object, an http URL, and raw base64", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({
          prompt: [
            {
              role: "user",
              content: [
                {
                  type: "file",
                  mediaType: "image/*",
                  data: new URL("https://img.example/a.png"),
                },
                { type: "file", mediaType: "image/png", data: "https://img.example/b.png" },
                { type: "file", mediaType: "image/jpeg", data: "QUJD" },
              ],
            },
          ],
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.messages?.[0]).toMatchObject({
          content: [
            { image_url: { url: "https://img.example/a.png" } },
            { image_url: { url: "https://img.example/b.png" } },
            { image_url: { url: "data:image/jpeg;base64,QUJD" } },
          ],
        });
      }),
    );

    test.effect(
      "emits a content-less assistant message and drops provider-executed tool calls",
      () =>
        Effect.gen(function* () {
          const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

          yield* LanguageModel.generateText({
            prompt: [
              {
                role: "assistant",
                content: [
                  {
                    type: "tool-call",
                    id: "call_a",
                    name: "get_weather",
                    params: { city: "Rome" },
                    providerExecuted: false,
                  },
                  {
                    type: "tool-call",
                    id: "call_b",
                    name: "search",
                    params: {},
                    providerExecuted: true,
                  },
                ],
              },
              { role: "user", content: "and now?" },
            ],
          }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

          expect(calls[0]?.body.messages?.[0]).toMatchObject({
            content: null,
            tool_calls: [{ id: "call_a" }],
          });
        }),
    );
  });

  layer(Layer.merge(modelLayer(), weatherHandlers))((test) => {
    test.effect("pins a specific tool via a { tool } choice", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: { name: "get_weather", arguments: '{"city":"Metz"}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }),
          ),
        );

        yield* LanguageModel.generateText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          toolChoice: { tool: "get_weather" } as const,
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.tool_choice).toEqual({
          type: "function",
          function: { name: "get_weather" },
        });
      }),
    );

    test.effect("restricts tools to a required oneOf subset", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: { name: "get_weather", arguments: '{"city":"Metz"}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }),
          ),
        );

        yield* LanguageModel.generateText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          toolChoice: { mode: "required", oneOf: ["get_weather"] } as const,
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.tool_choice).toBe("any");
        expect(calls[0]?.body.tools).toHaveLength(1);
      }),
    );
  });
});

layer(modelLayer())("MistralLanguageModel finish reasons", (test) => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["content_filter", "content-filter"],
    ["model_length", "length"],
    ["something_new", "other"],
  ];

  Array.forEach(cases, ([wire, expected]) => {
    test.effect(`maps the "${wire}" finish reason to "${expected}"`, () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                { index: 0, message: { role: "assistant", content: "x" }, finish_reason: wire },
              ],
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.finishReason).toBe(expected);
      }),
    );
  });
});

/** A fetch stub that rejects, simulating a transport-level failure. */
const networkDownFetch: typeof globalThis.fetch = async () => {
  throw new TypeError("network down");
};

describe("MistralClient", () => {
  layer(
    MistralLanguageModel.layer({ model: "mistral-small-latest" }).pipe(
      Layer.provide(MistralClient.layer({ apiKey: Redacted.make("k") })),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("maps a transport failure to an AiError", () =>
      expectFailureInstanceOf(
        LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, networkDownFetch),
        ),
        AiError.AiError,
      ),
    );
  });

  layer(
    MistralLanguageModel.layer({ model: "mistral-small-latest" }).pipe(
      Layer.provide(
        MistralClient.layer({
          apiKey: Redacted.make("k"),
          transformClient: (client) =>
            HttpClient.mapRequest(client, HttpClientRequest.setHeader("x-test", "1")),
        }),
      ),
      Layer.provide(FetchHttpClient.layer),
    ),
  )((test) => {
    test.effect("applies a transformClient to outgoing requests", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(calls[0]?.headers["x-test"]).toBe("1");
      }),
    );
  });
});

// ── Remaining branch coverage ─────────────────────────────────────────

describe("MistralLanguageModel response edge cases", () => {
  layer(Layer.merge(modelLayer(), weatherHandlers))((test) => {
    test.effect("synthesises an id for a tool call the model returned without one", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                {
                  index: 0,
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        type: "function",
                        function: { name: "get_weather", arguments: '{"city":"Caen"}' },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({
          prompt: "weather?",
          toolkit: weatherToolkit,
          disableToolCallResolution: true,
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(response.toolCalls).toHaveLength(1);
        expect(response.toolCalls[0]?.id).toBeTypeOf("string");
      }),
    );
  });

  layer(modelLayer())((test) => {
    test.effect("produces an unknown finish for a choiceless completion", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(completion({ choices: [], usage: { prompt_tokens: 1 } })),
        );

        const response = yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.finishReason).toBe("unknown");
      }),
    );

    test.effect("maps a null finish reason to unknown", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                { index: 0, message: { role: "assistant", content: "x" }, finish_reason: null },
              ],
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.finishReason).toBe("unknown");
      }),
    );

    test.effect("maps the error finish reason", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() =>
          jsonResponse(
            completion({
              choices: [
                { index: 0, message: { role: "assistant", content: "x" }, finish_reason: "error" },
              ],
            }),
          ),
        );

        const response = yield* LanguageModel.generateText({ prompt: "hi" }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, fetch),
        );

        expect(response.finishReason).toBe("error");
      }),
    );

    test.effect("fails the stream when a chunk frame carries a non-finite number literal", () =>
      Effect.gen(function* () {
        // `1e400` overflows a double: `JSON.parse` read it as `Infinity`, but
        // `Schema.Json` rejects a non-finite number, so the frame reaches the
        // chunk decoder as a raw string and the stream fails as an `AiError`.
        const { fetch } = makeFetch(() =>
          sseResponse([
            '{"id":"s1","model":"mistral-large-latest","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1e400,"completion_tokens":2,"total_tokens":5}}',
          ]),
        );

        yield* expectFailureInstanceOf(
          LanguageModel.streamText({ prompt: "hi" }).pipe(
            Stream.runCollect,
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );
      }),
    );

    test.effect("fails the stream when a chunk frame is not valid JSON", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => sseResponse(["this is not json"]));

        yield* expectFailureInstanceOf(
          LanguageModel.streamText({ prompt: "hi" }).pipe(
            Stream.runCollect,
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          ),
          AiError.AiError,
        );
      }),
    );

    test.effect(
      "maps an SSE framing failure (an event over the decoder's size cap) to an InvalidOutputError",
      () =>
        Effect.gen(function* () {
          // One `data:` line one code unit past `Sse.decode()`'s default 10 MiB
          // `maxEventSize`, never terminated by a blank line: the decoder fails with
          // `Sse.SseError` (`EventTooLarge`), which must surface as an `AiError`,
          // never as a raw transport error.
          const oversized = `data: ${"x".repeat(10 * 1024 * 1024)}\n`;
          const { fetch } = makeFetch(
            () =>
              new Response(oversized, {
                status: 200,
                headers: { "content-type": "text/event-stream" },
              }),
          );

          const error = yield* expectFailureInstanceOf(
            LanguageModel.streamText({ prompt: "hi" }).pipe(
              Stream.runCollect,
              Effect.provideService(FetchHttpClient.Fetch, fetch),
            ),
            AiError.AiError,
          );

          expect(error.module).toBe("MistralClient");
          expect(error.method).toBe("createChatCompletionStream");
          expect(error.reason).toBeInstanceOf(AiError.InvalidOutputError);
          expect(error.reason.message).toContain("exceeded the maximum size");
        }),
    );

    test.effect("supports the data-first withConfigOverride form", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        const program = MistralLanguageModel.withConfigOverride(
          LanguageModel.generateText({ prompt: "hi" }),
          { temperature: 0.42 },
        );

        yield* program.pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        expect(calls[0]?.body.temperature).toBe(0.42);
      }),
    );
  });
});

describe("MistralClient failure mapping", () => {
  layer(modelLayer())((test) => {
    test.effect("maps a streaming request's 503 to an InternalProviderError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => jsonResponse({ message: "overloaded" }, 503));

        const error = yield* LanguageModel.streamText({ prompt: "hi" }).pipe(
          Stream.runCollect,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.flip,
        );

        expect(error.reason).toBeInstanceOf(AiError.InternalProviderError);
      }),
    );

    test.effect("maps a stream frame that breaks the chunk schema to an InvalidOutputError", () =>
      Effect.gen(function* () {
        const { fetch } = makeFetch(() => sseResponse([{ id: "s1", choices: "nope" }]));

        const error = yield* LanguageModel.streamText({ prompt: "hi" }).pipe(
          Stream.runCollect,
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.flip,
        );

        expect(error.reason).toBeInstanceOf(AiError.InvalidOutputError);
      }),
    );
  });
});

describe("MistralLanguageModel minimal tools and turns", () => {
  const pingTool = Tool.make("ping", { success: Schema.String });
  const pingToolkit = Toolkit.make(pingTool);
  const pingHandlers = pingToolkit.toLayer({ ping: () => Effect.succeed("pong") });

  layer(Layer.merge(modelLayer(), pingHandlers))((test) => {
    test.effect("omits an absent description and sends a text-only assistant turn as text", () =>
      Effect.gen(function* () {
        const { calls, fetch } = makeFetch(() => jsonResponse(completion()));

        yield* LanguageModel.generateText({
          prompt: [
            { role: "user", content: [{ type: "text", text: "hi" }] },
            { role: "assistant", content: [{ type: "text", text: "hello" }] },
            { role: "user", content: [{ type: "text", text: "ping" }] },
          ],
          toolkit: pingToolkit,
        }).pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));

        const body = calls[0]?.body;
        expect(body?.tools?.[0]?.function).not.toHaveProperty("description");
        expect(body?.messages?.[1]).toEqual({ role: "assistant", content: "hello" });
      }),
    );
  });
});

// ── Document parsing ──────────────────────────────────────────────────

const pdf = {
  data: new Uint8Array([1, 2, 3]),
  mediaType: MediaType.MediaType.make("application/pdf"),
  name: "a.pdf",
};

const parseWith = (
  options: DocumentParseModel.ParseOptions,
  respond: (captured: CapturedRequest) => Response,
) => {
  const { calls, fetch } = makeFetch(respond);
  return DocumentParseModel.parse(options).pipe(
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.result,
    Effect.map((outcome) => ({ calls, outcome })),
  );
};

const ocrBody = (images: ReadonlyArray<Schema.Json>) => ({
  model: "mistral-ocr-4-1",
  pages: [
    {
      index: 0,
      markdown: "# One",
      images: [],
      dimensions: { dpi: 200, height: 2200, width: 1700 },
    },
    { index: 2, markdown: "![img-0.png](img-0.png)", images },
  ],
  usage_info: { pages_processed: 2, doc_size_bytes: 3 },
});

layer(
  MistralDocumentParseModel.layer().pipe(
    Layer.provide(MistralClient.layer({ apiKey: Redacted.make("test-key") })),
    Layer.provide(FetchHttpClient.layer),
  ),
)("MistralDocumentParseModel", (test) => {
  test.effect("parses the chosen pages of a PDF with their images", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* parseWith(
        { document: pdf, pages: [2, 0], includeImages: true },
        () =>
          jsonResponse(
            ocrBody([
              { id: "img-0.png", image_base64: "data:image/png;base64,BA==" },
              { id: "img-1.png", image_base64: null },
            ]),
          ),
      );
      const response = yield* Effect.fromResult(outcome);

      expect(calls[0]?.url).toBe("https://api.mistral.ai/v1/ocr");
      expect(calls[0]?.authorization).toEqual(Option.some("Bearer test-key"));
      expect(calls[0]?.body).toEqual({
        model: "mistral-ocr-latest",
        document: {
          type: "document_url",
          document_url: "data:application/pdf;base64,AQID",
          document_name: "a.pdf",
        },
        include_image_base64: true,
        pages: [0, 2],
      });
      expect(response.pages.map(({ index, markdown }) => [index, markdown])).toEqual([
        [0, "# One"],
        [2, "![img-0.png](img-0.png)"],
      ]);
      expect(response.pages[1]?.images).toEqual([
        new DocumentParseModel.ParsedImage({
          id: "img-0.png",
          data: new Uint8Array([4]),
          mediaType: MediaType.MediaType.make("image/png"),
        }),
      ]);
      expect(response.usage.pages).toBe(2);
      expect(response.metadata).toEqual({ mistral: { model: "mistral-ocr-4-1" } });
    }),
  );

  test.effect("gives where the text is on a page, as fractions of it, and each word's score", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* parseWith({ document: pdf, includeLayout: true }, () =>
        jsonResponse({
          pages: [
            {
              index: 0,
              markdown: "Call me Ishmael.",
              dimensions: { dpi: 200, height: 2000, width: 1000 },
              blocks: [
                {
                  type: "text",
                  content: "Call me Ishmael.",
                  top_left_x: 100,
                  top_left_y: 500,
                  bottom_right_x: 1001,
                  bottom_right_y: 1000,
                },
              ],
              confidence_scores: {
                word_confidence_scores: [{ text: "Ishmael.", confidence: 0.5, start_index: 8 }],
                average_page_confidence_score: 0.5,
                minimum_page_confidence_score: 0.5,
              },
            },
            { index: 1, markdown: "No size", dimensions: null },
          ],
        }),
      );
      const response = yield* Effect.fromResult(outcome);

      expect(calls[0]?.body).toMatchObject({
        include_blocks: true,
        confidence_scores_granularity: "word",
      });
      expect(response.pages[0]?.layout).toMatchObject({
        blocks: [
          {
            kind: "text",
            markdown: "Call me Ishmael.",
            box: { left: 0.1, top: 0.25, right: 1, bottom: 0.5 },
          },
        ],
        words: [{ text: "Ishmael.", confidence: 0.5 }],
      });
      expect(response.pages[1]?.layout).toBeUndefined();
    }),
  );

  test.effect("sends an image as an image URL, and asks for every page by default", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* parseWith(
        {
          document: {
            data: new URL("https://example.com/a.png"),
            mediaType: MediaType.MediaType.make("image/png"),
          },
        },
        () => jsonResponse({ pages: [{ index: 0, markdown: "Hi" }] }),
      );
      const response = yield* Effect.fromResult(outcome);

      expect(calls[0]?.body).toEqual({
        model: "mistral-ocr-latest",
        document: { type: "image_url", image_url: "https://example.com/a.png" },
        include_image_base64: false,
      });
      expect(response.pages[0]?.markdown).toBe("Hi");
      expect(response.usage.pages).toBeUndefined();
    }),
  );

  test.effect("refuses another media type without a request", () =>
    Effect.gen(function* () {
      const { calls, outcome } = yield* parseWith(
        {
          document: {
            data: new Uint8Array([1]),
            mediaType: MediaType.MediaType.make("audio/mpeg"),
          },
        },
        () => jsonResponse(ocrBody([])),
      );
      const error = yield* Effect.flip(Effect.fromResult(outcome));

      expect(error.reason._tag).toBe("InvalidUserInputError");
      expect(calls).toEqual([]);
    }),
  );

  test.effect("maps an unreadable image, an HTTP failure and a malformed body to AiError", () =>
    Effect.gen(function* () {
      const image = yield* parseWith({ document: pdf }, () =>
        jsonResponse(ocrBody([{ id: "img-0.png", image_base64: "nope" }])),
      );
      const http = yield* parseWith({ document: pdf }, () =>
        jsonResponse({ detail: MediaType.MediaType.make("boom") }, 500),
      );
      const decode = yield* parseWith({ document: pdf }, () =>
        jsonResponse({ pages: MediaType.MediaType.make("nope") }),
      );

      const unreadable = yield* Effect.flip(Effect.fromResult(image.outcome));
      expect(unreadable.reason._tag).toBe("InvalidOutputError");
      expect((yield* Effect.flip(Effect.fromResult(http.outcome))).method).toBe("createOcr");
      expect((yield* Effect.flip(Effect.fromResult(decode.outcome))).method).toBe("createOcr");
    }),
  );
});
