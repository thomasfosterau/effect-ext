/**
 * Type-level tests: the expect-error directives are the assertions, checked
 * by tsconfig.test.json (which resolves the package name to `src/`). Every
 * binding is exported so an unused-local error can never stand in for the
 * assertion a directive expects.
 */
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Result from "effect/Result";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import {
  crossOriginMutationRejection,
  crossOriginMutationRejectionWeb,
  type RouteVaryClass,
  responseVary,
  securityHeaders,
} from "@thomasfosterau/effect-ext/Web";
import * as Headers from "effect/http/Headers";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import {
  checkUrl,
  type FetchFailed,
  followRedirects,
  type RedirectRejected,
  type UnsafeUrl,
  withSafeRedirects,
} from "@thomasfosterau/effect-ext/Net";
import type * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import {
  type Negotiation,
  negotiateRepresentation,
  type Representation,
} from "@thomasfosterau/effect-ext/Negotiate";
import { spanTracer } from "@thomasfosterau/effect-ext/Observability";

/** A compile-time assertion: `T` must be exactly `true`. */
type Assert<T extends true> = T;
type Equals<A, B> =
  (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;

// The redirect-following fetch names every failure it can produce, and needs
// no service.
export const followed = followRedirects("https://example.com/", {});
export type FollowedError = Effect.Error<typeof followed>;
export type FollowedServices = Effect.Services<typeof followed>;

// The redirect middleware adds its two refusals to the client's own errors,
// and keeps its requirements.
declare const plain: HttpClient.HttpClient.With<HttpClientError.HttpClientError, "Ctx">;
export const safe = withSafeRedirects()(plain);
export type SafeClientError =
  typeof safe extends HttpClient.HttpClient.With<infer E, infer _R> ? E : never;

// The URL check is a pure Result, never an Effect.
export const checked: Result.Result<URL, UnsafeUrl> = checkUrl("https://example.com/");

// A header policy is `Headers -> Headers`; a route class is the closed union.
export const policy: (headers: Headers.Headers) => Headers.Headers = securityHeaders;
export const varied = responseVary(Headers.empty, "negotiated");
// @ts-expect-error -- not a route class
export const misclassified = responseVary(Headers.empty, "html");

// The guard's rejection is an Option of an HttpServerResponse.
export const rejection: Option.Option<HttpServerResponse.HttpServerResponse> =
  crossOriginMutationRejection(
    HttpServerRequest.fromWeb(new Request("https://example.com/")),
    Origin.make("https://example.com"),
  );

// The Fetch form's `reject` returns a Fetch `Response`, not an HttpServerResponse.
export const misrejected = crossOriginMutationRejectionWeb(
  new Request("https://example.com/"),
  Origin.make("https://example.com"),
  // @ts-expect-error -- an HttpServerResponse is not a Fetch Response
  { reject: () => HttpServerResponse.empty() },
);

// The verdict is a closed tagged union over the caller's representations.
const markdown: Representation = { mediaType: "text/markdown" };
export const verdict: Negotiation = negotiateRepresentation(
  HttpServerRequest.fromWeb(new Request("https://example.com/posts")),
  { accept: [markdown] },
);
const bare = HttpServerRequest.fromWeb(new Request("https://example.com/"));
// @ts-expect-error -- `accept` is required: the verdict cannot know what the server produces
export const noRepresentations = negotiateRepresentation(bare, {});

// The tracer takes the allow-list; it is not a constant.
// @ts-expect-error -- the allow-list is a required parameter
export const untracked = spanTracer();

export type Checks = [
  /** _followedErrorsAreTagged */ Assert<
    Equals<FollowedError, UnsafeUrl | RedirectRejected | FetchFailed>
  >,
  /** _followedNeedsNoService */ Assert<Equals<FollowedServices, never>>,
  /** _safeRedirectsAddRefusals */ Assert<
    Equals<SafeClientError, HttpClientError.HttpClientError | UnsafeUrl | RedirectRejected>
  >,
  /** _routeClassIsClosed */ Assert<
    Equals<RouteVaryClass, "locale-invariant" | "format-negotiated" | "negotiated">
  >,
  /** _verdictIsClosed */ Assert<
    Equals<Negotiation["_tag"], "Selected" | "Fallback" | "NotAcceptable" | "UnsupportedMediaType">
  >,
  /** _selectedCarriesRepresentation */ Assert<
    Equals<Extract<Negotiation, { _tag: "Selected" }>["representation"], Representation>
  >,
];
