/**
 * Unit tests for `AiProvider` (`src/AiProvider.ts`): the `AiError`
 * classification every provider package shares, and its payload helpers.
 *
 * @module tests/ai/ai-provider
 */

import { assert, describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Sse from "effect/encoding/Sse";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { AiError } from "effect/ai";
import * as Headers from "effect/http/Headers";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as AiProvider from "@thomasfosterau/effect-ext/AiProvider";
import { expectFailureInstanceOf, recordingTracer } from "./helpers/effect";

const Errors = AiProvider.makeErrorMappers({ module: "ExampleClient", provider: "Example" });
const request = HttpClientRequest.post("https://api.example.com/v1/chat");

const response = (status: number, body: string, headers: Record<string, string> = {}) =>
  HttpClientResponse.fromWeb(request, new Response(body, { status, headers }));

const failWith = (reason: HttpClientError.HttpClientError["reason"]) =>
  expectFailureInstanceOf(
    Errors.mapHttpClientError(new HttpClientError.HttpClientError({ reason }), "chat"),
    AiError.AiError,
  );

describe("AiProvider.makeErrorMappers", () => {
  it.effect("reports a transport failure as a retryable NetworkError", () =>
    Effect.gen(function* () {
      const error = yield* failWith(new HttpClientError.TransportError({ request }));
      expect(error.module).toBe("ExampleClient");
      expect(error.method).toBe("chat");
      expect(error.reason._tag).toBe("NetworkError");
      expect(error.isRetryable).toBe(true);
    }),
  );

  it.effect("classifies a status with its body and redacted headers", () =>
    Effect.gen(function* () {
      const error = yield* failWith(
        new HttpClientError.StatusCodeError({
          request,
          response: response(429, "slow down", { authorization: "Bearer secret", "x-id": "1" }),
        }),
      );
      const reason = error.reason;
      assert(reason instanceof AiError.RateLimitError);
      expect(reason.http?.body).toBe("slow down");
      const headers = reason.http?.response?.headers;
      expect(Redacted.isRedacted(headers?.["authorization"])).toBe(true);
      expect(headers?.["x-id"]).toBe("1");
    }),
  );

  it.effect("reports an unreadable 2xx body as InvalidOutputError, naming the provider", () =>
    Effect.gen(function* () {
      const error = yield* failWith(
        new HttpClientError.EmptyBodyError({ request, response: response(200, "") }),
      );
      assert(error.reason instanceof AiError.InvalidOutputError);
      expect(error.reason.description).toBe("Failed to read Example response body");
    }),
  );

  it.effect("keeps the client's own description of a decode failure", () =>
    Effect.gen(function* () {
      const error = yield* failWith(
        new HttpClientError.DecodeError({
          request,
          response: response(200, "{"),
          description: "bad json",
        }),
      );
      assert(error.reason instanceof AiError.InvalidOutputError);
      expect(error.reason.description).toBe("bad json");
    }),
  );

  it.effect("wraps schema and SSE failures as InvalidOutputError, data-first and data-last", () =>
    Effect.gen(function* () {
      const schemaError = yield* Effect.flip(Schema.decodeUnknownEffect(Schema.Finite)("x"));
      const fromSchema = Errors.mapSchemaError("decode")(schemaError);
      expect(fromSchema.reason._tag).toBe("InvalidOutputError");
      expect(fromSchema.method).toBe("decode");

      const sseError = new Sse.SseError({ reason: new Sse.EventTooLarge({ maxEventSize: 1 }) });
      const fromSse = Errors.mapSseError(sseError, "stream");
      assert(fromSse.reason instanceof AiError.InvalidOutputError);
      expect(fromSse.reason.description).toBe(sseError.message);
    }),
  );
});

const statusFailure = (status: number, headers: Record<string, string>) =>
  failWith(
    new HttpClientError.StatusCodeError({ request, response: response(status, "", headers) }),
  );

describe("AiProvider rate limits", () => {
  it.effect("reads Retry-After seconds into RateLimitError.retryAfter", () =>
    Effect.gen(function* () {
      const error = yield* statusFailure(429, { "retry-after": "7" });
      assert(error.reason instanceof AiError.RateLimitError);
      expect(error.retryAfter && Duration.toSeconds(error.retryAfter)).toBe(7);
    }),
  );

  it.effect("reads an HTTP-date Retry-After as the delay from Clock", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-17T09:00:00Z")));
      const error = yield* statusFailure(429, { "retry-after": "Thu, 17 Dec 2026 09:00:30 GMT" });
      expect(error.retryAfter && Duration.toSeconds(error.retryAfter)).toBe(30);
    }),
  );

  it.effect("ignores an unreadable Retry-After", () =>
    Effect.gen(function* () {
      const error = yield* statusFailure(429, { "retry-after": "soon" });
      assert(error.reason instanceof AiError.RateLimitError);
      expect(error.retryAfter).toBeUndefined();
    }),
  );

  it.effect(
    "treats a 503 with Retry-After as a rate limit, and one without as a server error",
    () =>
      Effect.gen(function* () {
        const limited = yield* statusFailure(503, { "retry-after": "2" });
        assert(limited.reason instanceof AiError.RateLimitError);
        expect(limited.retryAfter && Duration.toSeconds(limited.retryAfter)).toBe(2);
        const down = yield* statusFailure(503, {});
        expect(down.reason._tag).toBe("InternalProviderError");
      }),
  );

  it.effect("records the rate-limit headers in metadata under the provider's key", () =>
    Effect.gen(function* () {
      const Mappers = AiProvider.makeErrorMappers({
        module: "ExampleClient",
        provider: "Example",
        rateLimitHeaders: ["Current-Concurrent-Requests"],
      });
      const error = yield* expectFailureInstanceOf(
        Mappers.mapHttpClientError(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.StatusCodeError({
              request,
              response: response(429, "", {
                "x-ratelimit-remaining": "0",
                "ratelimit-reset": "5",
                "current-concurrent-requests": "4",
                authorization: "Bearer secret",
              }),
            }),
          }),
          "chat",
        ),
        AiError.AiError,
      );
      assert(error.reason instanceof AiError.RateLimitError);
      expect(error.reason.metadata).toEqual({
        example: {
          "x-ratelimit-remaining": "0",
          "ratelimit-reset": "5",
          "current-concurrent-requests": "4",
        },
      });
    }),
  );
});

describe("AiProvider helpers", () => {
  it.effect("redactHeaders hides sensitive values", () =>
    Effect.gen(function* () {
      const headers = yield* AiProvider.redactHeaders(
        Headers.fromInput({ "x-api-key": "secret", accept: "application/json" }),
      );
      expect(Redacted.isRedacted(headers["x-api-key"])).toBe(true);
      expect(headers["accept"]).toBe("application/json");
    }),
  );

  it("optionalField spreads a key only for Some", () => {
    expect({ ...AiProvider.optionalField("a", Option.some(1)) }).toEqual({ a: 1 });
    expect({ ...AiProvider.optionalField("a", Option.none()) }).toEqual({});
  });

  it.each([
    [{ mediaType: "image/png", data: new URL("https://x.test/a.png") }, "https://x.test/a.png"],
    [{ mediaType: "image/png", data: "https://x.test/a.png" }, "https://x.test/a.png"],
    [{ mediaType: "image/png", data: "data:image/png;base64,AA==" }, "data:image/png;base64,AA=="],
    [{ mediaType: "image/*", data: "AQID" }, "data:image/jpeg;base64,AQID"],
    [{ mediaType: "image/webp", data: new Uint8Array([1, 2, 3]) }, "data:image/webp;base64,AQID"],
  ] as const)("fileToImageUrl(%o) is %s", (part, expected) => {
    expect(AiProvider.fileToImageUrl(part)).toBe(expected);
  });
});

/** Batches weighed by length, where items starting with "u" are a group of their own. */
const split = (items: ReadonlyArray<string>, maxItems: number) =>
  AiProvider.batchByWeight(items, {
    maxItems,
    maxWeight: 4,
    weight: (item) => item.length,
    group: (item) => (item.startsWith("u") ? "url" : "bytes"),
  });

describe("AiProvider.batchByWeight", () => {
  it("starts a batch at the item limit, the weight limit and a change of group", () => {
    expect(split(["a", "b", "c"], 2)).toEqual([["a", "b"], ["c"]]);
    expect(split(["aa", "bb", "c"], 9)).toEqual([["aa", "bb"], ["c"]]);
    expect(split(["a", "u", "v", "b"], 9)).toEqual([["a"], ["u"], ["v", "b"]]);
  });

  it("sends an item over the weight limit alone", () => {
    expect(split(["a", "bbbbbb", "c"], 9)).toEqual([["a"], ["bbbbbb"], ["c"]]);
    expect(split([], 9)).toEqual([]);
  });

  it("splits by size alone without a group", () => {
    const batches = AiProvider.batchByWeight(["u", "a", "bbb"], {
      maxItems: 9,
      maxWeight: 4,
      weight: (item) => item.length,
    });
    expect(batches).toEqual([["u", "a"], ["bbb"]]);
  });
});

describe("AiProvider.annotateCurrentSpan", () => {
  it.effect("writes GenAI attributes on the current span", () =>
    Effect.gen(function* () {
      const { tracer, spans } = recordingTracer();

      yield* AiProvider.annotateCurrentSpan({
        provider: { name: "cohere" },
        operation: { name: "embeddings" },
        request: { model: "embed-v4.0" },
        usage: { inputTokens: 4 },
      }).pipe(Effect.withSpan("embed"), Effect.provideService(Tracer.Tracer, tracer));

      expect(Record.fromEntries(spans[0]?.attributes ?? [])).toMatchObject({
        "gen_ai.provider.name": "cohere",
        "gen_ai.operation.name": "embeddings",
        "gen_ai.request.model": "embed-v4.0",
        "gen_ai.usage.input_tokens": 4,
      });
    }),
  );

  it.effect("succeeds without a span", () =>
    AiProvider.annotateCurrentSpan({ provider: { name: "cohere" } }),
  );
});
