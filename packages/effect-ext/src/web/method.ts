/**
 * HTTP method predicates, shared by the cross-origin guard and `Negotiate`.
 *
 * @since 0.11.0
 */
import * as HashSet from "effect/HashSet";

/** The safe methods (RFC 9110 §9.2.1): every other method may change state. */
const SAFE_METHODS = HashSet.make("GET", "HEAD", "OPTIONS", "TRACE");

/**
 * Whether a method is unsafe (RFC 9110 §9.2.1): anything but `GET`, `HEAD`,
 * `OPTIONS` and `TRACE`, so the cross-origin guard applies and negotiation
 * runs on `Content-Type` rather than `Accept`. Extension methods (`MKCOL`,
 * `PROPFIND`, `PURGE`, …) are unsafe. Method names are case-sensitive
 * (RFC 9110 §9.1; Fetch upper-cases only the standard ones), so a lowercase
 * `get` is an extension method, and unsafe.
 *
 * @example
 * ```ts
 * import { isUnsafeMethod } from "@thomasfosterau/effect-ext/Web"
 *
 * isUnsafeMethod("POST") // true
 * isUnsafeMethod("PROPPATCH") // true
 * isUnsafeMethod("GET") // false
 * isUnsafeMethod("OPTIONS") // false
 * ```
 *
 * @since 0.10.0
 * @category predicates
 */
export const isUnsafeMethod = (method: string): boolean => !HashSet.has(SAFE_METHODS, method);

/**
 * {@link isUnsafeMethod} under its earlier name.
 *
 * @example
 * ```ts
 * import { isMutatingMethod } from "@thomasfosterau/effect-ext/Web"
 *
 * isMutatingMethod("PATCH") // true
 * isMutatingMethod("GET") // false
 * ```
 *
 * @deprecated Use {@link isUnsafeMethod}.
 * @since 0.1.0
 * @category predicates
 */
export const isMutatingMethod: (method: string) => boolean = isUnsafeMethod;
