/**
 * JSON:API error responses for a front door that speaks JSON:API: the
 * 403 cross-origin and 503 no-runtime errors and their serialiser. Nothing
 * here is a default; a JSON:API app passes `jsonApiErrorResponse` as the
 * cross-origin guard's `reject`.
 *
 * @since 0.1.0
 */
import * as Schema from "effect/Schema";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/**
 * The JSON:API media type. Duplicated from `@thomasfosterau/effect-jsonapi`'s
 * `MEDIA_TYPE` so the root entry needs no dependency on it.
 *
 * @since 0.1.0
 * @category constants
 */
export const JSONAPI_MEDIA_TYPE = "application/vnd.api+json";

/**
 * A JSON:API error to emit at the seam (the §6 / guard statuses).
 *
 * @since 0.1.0
 * @category models
 */
export interface NegotiationError {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
}

/**
 * A JSON:API 403 for the cross-origin mutation guard: pass
 * `() => jsonApiErrorResponse(CROSS_ORIGIN_REJECTED)` as
 * `crossOriginMutationRejection`'s `reject`.
 *
 * @since 0.1.0
 * @category constants
 */
export const CROSS_ORIGIN_REJECTED: NegotiationError = {
  status: 403,
  code: "auth.forbidden",
  title: "Forbidden",
  detail: "Cross-origin request rejected.",
};

/**
 * The 503 error a front door answers with when it has no per-request
 * runtime — the API cannot serve without its services.
 *
 * @since 0.1.0
 * @category constants
 */
export const SERVICE_UNAVAILABLE: NegotiationError = {
  status: 503,
  code: "unavailable",
  title: "Service Unavailable",
  detail: "The API is temporarily unavailable.",
};

/**
 * Encode a JSON:API document to its wire string. `Schema.fromJsonString` is
 * `JSON.stringify` in the encode direction, so the emitted bytes — key order
 * included — are exactly `JSON.stringify(document)`'s, and the wire form is
 * byte-stable: the same document always encodes to the same string.
 */
const encodeJsonDocument = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * One JSON:API error object as this seam emits it.
 *
 * @since 0.1.0
 * @category models
 */
export interface JsonApiErrorObject {
  readonly status: string;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
}

/**
 * The JSON:API error document this seam emits.
 *
 * @since 0.1.0
 * @category models
 */
export interface JsonApiErrorDocument {
  readonly errors: readonly [JsonApiErrorObject];
  readonly jsonapi: { readonly version: "1.1" };
}

/**
 * The JSON:API error document (`{ errors: [...], jsonapi: { version } }`)
 * for a {@link NegotiationError}, as a value.
 *
 * @example
 * ```ts
 * import { CROSS_ORIGIN_REJECTED, jsonApiErrorDocument } from "@thomasfosterau/effect-ext/Web"
 *
 * jsonApiErrorDocument(CROSS_ORIGIN_REJECTED).errors[0].status // "403"
 * ```
 *
 * @since 0.1.0
 * @category encoding
 */
export const jsonApiErrorDocument = (error: NegotiationError): JsonApiErrorDocument => ({
  errors: [
    {
      status: error.status.toString(),
      code: error.code,
      title: error.title,
      detail: error.detail,
    },
  ],
  jsonapi: { version: "1.1" },
});

/**
 * Serialises a {@link NegotiationError} into a JSON:API error response
 * carrying the JSON:API media type.
 *
 * @example
 * ```ts
 * import * as Headers from "effect/http/Headers"
 * import { jsonApiErrorResponse, SERVICE_UNAVAILABLE } from "@thomasfosterau/effect-ext/Web"
 *
 * const response = jsonApiErrorResponse(SERVICE_UNAVAILABLE)
 * response.status // 503
 * Headers.get(response.headers, "content-type") // Option.some("application/vnd.api+json")
 * ```
 *
 * @since 0.1.0
 * @category encoding
 */
export const jsonApiErrorResponse = (
  error: NegotiationError,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.text(encodeJsonDocument(jsonApiErrorDocument(error)), {
    status: error.status,
    contentType: JSONAPI_MEDIA_TYPE,
  });

/**
 * {@link jsonApiErrorResponse} as a Web `Response`, for a framework hook
 * that returns Fetch types.
 *
 * @example
 * ```ts
 * import { jsonApiErrorResponseWeb, CROSS_ORIGIN_REJECTED } from "@thomasfosterau/effect-ext/Web"
 *
 * const response = jsonApiErrorResponseWeb(CROSS_ORIGIN_REJECTED)
 * response.status // 403
 * response.headers.get("content-type") // "application/vnd.api+json"
 * ```
 *
 * @since 0.1.0
 * @category adapters
 */
export const jsonApiErrorResponseWeb = (error: NegotiationError): Response =>
  HttpServerResponse.toWeb(jsonApiErrorResponse(error));
