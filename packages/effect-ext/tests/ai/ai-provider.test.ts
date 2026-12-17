/**
 * Unit tests for `AiProvider` (`src/AiProvider.ts`): the `AiError`
 * classification every provider package shares, and its payload helpers.
 *
 * @module tests/ai/ai-provider
 */

import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sse from "effect/encoding/Sse";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AiError } from "effect/ai";
import * as Headers from "effect/http/Headers";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as AiProvider from "@thomasfosterau/effect-ext/AiProvider";
import { expectFailureInstanceOf } from "./helpers/effect";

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
