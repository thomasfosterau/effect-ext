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
 *   status, the response body and the redacted response headers; a 429 (or a
 *   503 that sends `Retry-After`) is a `RateLimitError` whose `retryAfter`
 *   comes from the `Retry-After` header, with the provider's rate-limit
 *   headers in its metadata;
 * - an unreadable 2xx body, an undecodable payload or broken SSE framing
 *   becomes an `InvalidOutputError`.
 *
 * @since 0.11.0
 */

import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import type * as Sse from "effect/encoding/Sse";
import { dual } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as AiError from "effect/ai/AiError";
import type * as Prompt from "effect/ai/Prompt";
import * as Telemetry from "effect/ai/Telemetry";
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
 * The delay a response's `Retry-After` header asks for, given as whole
 * seconds or as an HTTP date (measured from `Clock`); `None` when the header
 * is absent or unreadable.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Duration from "effect/Duration";
 * import * as Effect from "effect/Effect";
 * import * as Option from "effect/Option";
 * import * as Headers from "effect/http/Headers";
 * import { retryAfterFromHeaders } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * const delay = Effect.runSync(retryAfterFromHeaders(Headers.fromInput({ "retry-after": "7" })));
 * assert.deepStrictEqual(Option.map(delay, Duration.toSeconds), Option.some(7));
 * ```
 *
 * @category headers
 *
 * @since 0.11.0
 */
export const retryAfterFromHeaders = (
  headers: Headers.Headers,
): Effect.Effect<Option.Option<Duration.Duration>> =>
  Option.match(Option.fromUndefinedOr(headers["retry-after"]), {
    onNone: () => Effect.succeedNone,
    onSome: (raw) =>
      Effect.map(Clock.currentTimeMillis, (now) =>
        Result.match(Headers.parseRetryAfter(raw), {
          onFailure: () => Option.none(),
          onSuccess: (value) => Option.some(Headers.retryAfterDelay(value, now)),
        }),
      ),
  });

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
  /**
   * The `RateLimitError.metadata` key the provider's rate-limit headers are
   * recorded under. Defaults to `provider` in lower case.
   */
  readonly metadataKey?: string;
  /**
   * Response headers recorded in a `RateLimitError`'s metadata besides the
   * `ratelimit-*` and `x-ratelimit-*` families, such as a provider's
   * concurrency headers.
   */
  readonly rateLimitHeaders?: ReadonlyArray<string>;
}

/**
 * A non-2xx response, as {@link ErrorMappers.reasonFromResponse} classifies it.
 *
 * @category models
 *
 * @since 0.11.0
 */
export interface FailedResponse {
  readonly status: number;
  readonly headers: Headers.Headers;
  /** The response body, when it could be read. */
  readonly body: Option.Option<string>;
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
  /**
   * The `AiError` reason for a non-2xx response: `AiError.reasonFromHttpStatus`
   * with the status, body and redacted headers, and for a rate limit the
   * `Retry-After` delay (seconds or an HTTP date) and the rate-limit headers.
   * For a transport that reads its own responses rather than an
   * `HttpClientError`.
   */
  readonly reasonFromResponse: (response: FailedResponse) => Effect.Effect<AiError.AiErrorReason>;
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

  const metadataKey = options.metadataKey ?? String.toLowerCase(provider);
  const extraHeaders: ReadonlyArray<string> = Array.map(
    options.rateLimitHeaders ?? [],
    String.toLowerCase,
  );
  const isRateLimitHeader = (name: string): boolean =>
    name.startsWith("ratelimit-") ||
    name.startsWith("x-ratelimit-") ||
    Array.contains(extraHeaders, name);

  const reasonFromResponse = Effect.fnUntraced(function* (response: FailedResponse) {
    const { status, headers } = response;
    const body = Option.getOrUndefined(response.body);
    const http = { response: { status, headers: yield* redactHeaders(headers) }, body };
    const retryAfter = yield* retryAfterFromHeaders(headers);

    if (status === 429 || (status === 503 && Option.isSome(retryAfter))) {
      const rateLimit = Record.filter(headers, (_, name) => isRateLimitHeader(name));
      return new AiError.RateLimitError({
        retryAfter: Option.getOrUndefined(retryAfter),
        metadata: Record.isEmptyRecord(rateLimit) ? {} : { [metadataKey]: { ...rateLimit } },
        http,
      });
    }
    return AiError.reasonFromHttpStatus({ status, body, http });
  });

  const mapStatusCodeError = Effect.fnUntraced(function* (
    error: HttpClientError.StatusCodeError,
    method: string,
  ) {
    const { response } = error;
    const body = yield* Effect.option(response.text);
    const reason = yield* reasonFromResponse({
      status: response.status,
      headers: response.headers,
      body,
    });
    return yield* AiError.make({ module, method, reason });
  });

  return {
    reasonFromResponse,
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
    onSome: (present) => Record.singleton(key, present),
  });

/**
 * Splits `items` into consecutive batches a provider's per-request limits
 * allow: at most `maxItems`, whose weights total at most `maxWeight`, and which
 * all have the same `group` when that is given. An item over `maxWeight` by
 * itself goes alone.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import { batchByWeight } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * assert.deepStrictEqual(
 *   batchByWeight(["aa", "b", "cccc"], { maxItems: 10, maxWeight: 3, weight: (text) => text.length }),
 *   [["aa", "b"], ["cccc"]],
 * );
 * ```
 *
 * @category payloads
 *
 * @since 0.15.0
 */
export const batchByWeight = <A>(
  items: ReadonlyArray<A>,
  options: {
    readonly maxItems: number;
    readonly maxWeight: number;
    readonly weight: (item: A) => number;
    readonly group?: (item: A) => string;
  },
): ReadonlyArray<ReadonlyArray<A>> => {
  const groupOf = options.group ?? (() => "");
  const batches = Array.reduce(
    items,
    Array.empty<{ readonly items: Array<A>; readonly group: string; weight: number }>(),
    (acc, item) => {
      const weight = options.weight(item);
      const group = groupOf(item);
      const open = Option.filter(
        Array.last(acc),
        (last) =>
          last.group === group &&
          last.items.length < options.maxItems &&
          last.weight + weight <= options.maxWeight,
      );
      if (Option.isSome(open)) {
        open.value.items.push(item);
        open.value.weight += weight;
      } else {
        acc.push({ items: [item], group, weight });
      }
      return acc;
    },
  );
  return Array.map(batches, (batch) => batch.items);
};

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
  if (Predicate.isString(data)) {
    return data.startsWith("data:") || data.startsWith("http")
      ? data
      : `data:${mediaType};base64,${data}`;
  }
  return `data:${mediaType};base64,${Base64.encode(data)}`;
};

/**
 * Writes OpenTelemetry GenAI attributes (`gen_ai.*`) onto the current span,
 * for a provider operation that `effect/ai` does not hand a span to (an
 * embedding, rerank, speech or transcription call). Does nothing outside a
 * span.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import { annotateCurrentSpan } from "@thomasfosterau/effect-ext/AiProvider";
 *
 * const program = annotateCurrentSpan({
 *   provider: { name: "cohere" },
 *   operation: { name: "embeddings" },
 *   request: { model: "embed-v4.0" },
 * }).pipe(Effect.withSpan("EmbeddingModel.embedMany"));
 * assert.strictEqual(Effect.runSync(program), undefined);
 * ```
 *
 * @category telemetry
 *
 * @since 0.11.0
 */
export const annotateCurrentSpan = (
  attributes: Telemetry.GenAITelemetryAttributeOptions,
): Effect.Effect<void> =>
  Effect.currentSpan.pipe(
    Effect.tap((span) => Effect.sync(() => Telemetry.addGenAIAnnotations(span, attributes))),
    Effect.ignore,
  );
