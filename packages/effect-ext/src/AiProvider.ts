/**
 * Shared building blocks for `effect/ai` provider packages: the `AiError`
 * mapping every HTTP provider applies, and the payload helpers they share.
 *
 * A provider calls {@link makeErrorMappers} once with its client's module
 * name and display name, then maps each failure channel of its HTTP client
 * (`HttpClientError`, `Schema.SchemaError`, `Sse.SseError`) through the
 * returned functions, so every provider classifies a failure the same way:
 *
 * - transport, encode and invalid-URL failures become a `NetworkError`
 *   (retryable for a transport failure);
 * - a non-2xx status is classified by `AiError.reasonFromHttpStatus`, with the
 *   status, the response body and the redacted response headers;
 * - an unreadable 2xx body, an undecodable payload or broken SSE framing
 *   becomes an `InvalidOutputError`.
 *
 * @since 0.11.0
 */

import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import type * as Sse from "effect/encoding/Sse";
import { dual } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import type * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as AiError from "effect/ai/AiError";
import type * as Prompt from "effect/ai/Prompt";
import * as Headers from "effect/http/Headers";
import type * as HttpClientError from "effect/http/HttpClientError";

/**
 * `headers` as `AiError` and `Response` record them: the `Headers` redactable
 * form, in which each sensitive header (authorization, cookies, API keys) is a
 * `Redacted` value instead of its string.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import * as Redacted from "effect/Redacted";
 * import * as Headers from "effect/http/Headers";
 * import { redactHeaders } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * const headers = Effect.runSync(
 *   redactHeaders(Headers.fromInput({ authorization: "Bearer secret", "x-request-id": "r1" })),
 * );
 * assert.ok(Redacted.isRedacted(headers["authorization"]));
 * assert.strictEqual(headers["x-request-id"], "r1");
 * ```
 *
 * @category headers
 *
 * @since 0.11.0
 */
export const redactHeaders = (
  headers: Headers.Headers,
): Effect.Effect<Record<string, string | Redacted.Redacted>> =>
  Effect.map(Effect.service(Headers.CurrentRedactedNames), (names) =>
    Headers.redact(headers, names),
  );

/**
 * Options for {@link makeErrorMappers}.
 *
 * @category models
 *
 * @since 0.11.0
 */
export interface ErrorMapperOptions {
  /** The `AiError.module` every mapped error carries, such as `"MistralClient"`. */
  readonly module: string;
  /** The provider's display name, used in descriptions, such as `"Mistral"`. */
  readonly provider: string;
}

/**
 * The failure mappers {@link makeErrorMappers} returns, each data-first or
 * data-last, taking the `AiError.method` the failure is reported against.
 *
 * @category models
 *
 * @since 0.11.0
 */
export interface ErrorMappers {
  /** Wraps a schema decode failure as an `InvalidOutputError`. */
  readonly mapSchemaError: {
    (method: string): (error: Schema.SchemaError) => AiError.AiError;
    (error: Schema.SchemaError, method: string): AiError.AiError;
  };
  /**
   * Wraps a Server-Sent Events framing failure (an event over the decoder's
   * `maxEventSize`) as an `InvalidOutputError`, as the upstream Effect
   * providers classify it.
   */
  readonly mapSseError: {
    (method: string): (error: Sse.SseError) => AiError.AiError;
    (error: Sse.SseError, method: string): AiError.AiError;
  };
  /**
   * Fails with the `AiError` for an `HttpClientError`. A non-2xx status reads
   * the response body for context before it is classified.
   */
  readonly mapHttpClientError: {
    (
      method: string,
    ): (error: HttpClientError.HttpClientError) => Effect.Effect<never, AiError.AiError>;
    (error: HttpClientError.HttpClientError, method: string): Effect.Effect<never, AiError.AiError>;
  };
}

/**
 * Builds a provider's failure mappers.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import * as Exit from "effect/Exit";
 * import * as HttpClientError from "effect/http/HttpClientError";
 * import * as HttpClientRequest from "effect/http/HttpClientRequest";
 * import { makeErrorMappers } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * const Errors = makeErrorMappers({ module: "ExampleClient", provider: "Example" });
 * const error = new HttpClientError.HttpClientError({
 *   reason: new HttpClientError.TransportError({ request: HttpClientRequest.get("https://example.com") }),
 * });
 * const exit = Effect.runSyncExit(Errors.mapHttpClientError(error, "chat"));
 * assert.ok(Exit.isFailure(exit));
 * ```
 *
 * @category constructors
 *
 * @since 0.11.0
 */
export const makeErrorMappers = (options: ErrorMapperOptions): ErrorMappers => {
  const { module, provider } = options;

  const mapStatusCodeError = Effect.fnUntraced(function* (
    error: HttpClientError.StatusCodeError,
    method: string,
  ) {
    const { response } = error;
    const body = Option.getOrUndefined(yield* Effect.option(response.text));
    const reason = AiError.reasonFromHttpStatus({
      status: response.status,
      body,
      http: {
        response: { status: response.status, headers: yield* redactHeaders(response.headers) },
        body,
      },
    });
    return yield* AiError.make({ module, method, reason });
  });

  return {
    mapSchemaError: dual(2, (error: Schema.SchemaError, method: string) =>
      AiError.make({ module, method, reason: AiError.InvalidOutputError.fromSchemaError(error) }),
    ),
    mapSseError: dual(2, (error: Sse.SseError, method: string) =>
      AiError.make({
        module,
        method,
        reason: new AiError.InvalidOutputError({ description: error.message }),
      }),
    ),
    mapHttpClientError: dual(2, (error: HttpClientError.HttpClientError, method: string) =>
      Match.value(error.reason).pipe(
        Match.tag("TransportError", "EncodeError", "InvalidUrlError", (reason) =>
          Effect.fail(
            AiError.make({ module, method, reason: AiError.NetworkError.fromRequestError(reason) }),
          ),
        ),
        Match.tag("StatusCodeError", (reason) => mapStatusCodeError(reason, method)),
        // DecodeError / EmptyBodyError: a 2xx response whose body could not be read.
        Match.orElse((reason) =>
          Effect.fail(
            AiError.make({
              module,
              method,
              reason: new AiError.InvalidOutputError({
                description: reason.description ?? `Failed to read ${provider} response body`,
              }),
            }),
          ),
        ),
      ),
    ),
  };
};

/**
 * A one-key object holding `value`, or an empty object for `None`, to spread
 * into a hand-written request payload whose optional members are omitted keys
 * rather than `undefined` values.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Option from "effect/Option";
 * import { optionalField } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * assert.deepStrictEqual(
 *   { model: "m", ...optionalField("seed", Option.some(7)), ...optionalField("stop", Option.none()) },
 *   { model: "m", seed: 7 },
 * );
 * ```
 *
 * @category payloads
 *
 * @since 0.11.0
 */
export const optionalField = <K extends string, V>(
  key: K,
  value: Option.Option<V>,
): { readonly [P in K]?: V } =>
  Option.match(value, {
    onNone: () => ({}),
    onSome: (present) => R.singleton(key, present),
  });

/**
 * The URL an OpenAI-style `image_url` part sends for an image file part: a
 * `URL` or an `http(s)` / `data:` string as given, and bytes or bare base64 as
 * a base64 data URL. The wildcard `image/*` media type is sent as
 * `image/jpeg`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { fileToImageUrl } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * assert.strictEqual(
 *   fileToImageUrl({ mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }),
 *   "data:image/png;base64,AQID",
 * );
 * ```
 *
 * @category payloads
 *
 * @since 0.11.0
 */
export const fileToImageUrl = (part: Pick<Prompt.FilePart, "data" | "mediaType">): string => {
  const { data } = part;
  const mediaType = part.mediaType === "image/*" ? "image/jpeg" : part.mediaType;
  if (data instanceof URL) {
    return data.href;
  }
  if (P.isString(data)) {
    return data.startsWith("data:") || data.startsWith("http")
      ? data
      : `data:${mediaType};base64,${data}`;
  }
  return `data:${mediaType};base64,${Base64.encode(data)}`;
};
