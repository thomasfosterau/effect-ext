/**
 * Outbound-request safety primitives shared by every Worker: the lexical
 * SSRF host block list, the one redirect policy built on it (as `HttpClient`
 * middleware) and the redirect-revalidating fetch over that (SEC-SSRF-003).
 *
 * The core is an `Effect` with tagged failures ({@link UnsafeUrl},
 * {@link RedirectRejected}, {@link FetchFailed}). A plain-`Promise` /
 * plain-`Error` surface ({@link assertAllowedUrl},
 * {@link fetchFollowingRedirects}) is kept as an adapter over it, throwing
 * or rejecting with a plain `Error` carrying the failure's message, with the
 * tagged {@link UnsafeUrl} / {@link RedirectRejected} as its `cause` (a
 * `fetch` failure rejects with its original cause instead), so a SvelteKit
 * route or a queue consumer can use the guard without running Effect itself
 * and still read the structured failure (`reason`, `url`). That `cause` can
 * be read in the same realm only: across `structuredClone` / `postMessage` /
 * Workers RPC it arrives as a plain `Error` that keeps only its message.
 *
 * On Workers, DNS rebinding to a private IP is moot: outbound `fetch` runs
 * on Cloudflare's edge with no private network behind it, so the lexical
 * block list is the operative guard. A runtime with a private network
 * behind it (Node) provides a {@link HostResolver} too, and
 * {@link checkUrlResolved} then judges every address a name resolves to
 * (SEC-SSRF-006).
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Struct from "effect/Struct";
import * as Headers from "effect/http/Headers";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as UrlParams from "effect/http/UrlParams";
import * as IpNetwork from "effect/net/IpNetwork";
import * as NetAddress from "effect/net/NetAddress";
import { parseUrl } from "./internal/url.ts";
import { optionalKey } from "./OptionalKey.ts";

/** Hostnames that always resolve to loopback / internal networks. */
const BLOCKED_HOSTNAMES: HashSet.HashSet<string> = HashSet.make("localhost");

/** Hostname suffixes reserved for non-public name resolution. */
const BLOCKED_HOST_SUFFIXES: ReadonlyArray<string> = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
];

/**
 * Special-purpose ranges (IANA's IPv4 and IPv6 special-purpose address
 * registries) that `NetAddress`'s own predicates do not cover and that are
 * never a public destination. Loopback, unspecified, link-local, multicast,
 * RFC 1918, broadcast and unique-local are tested by those predicates.
 */
const RESERVED_NETWORKS: ReadonlyArray<IpNetwork.IpNetwork> = /* @__PURE__ */ Array.map(
  [
    "0.0.0.0/8", // "this network"
    "100.64.0.0/10", // shared address space (CGNAT, RFC 6598)
    "192.0.0.0/24", // IETF protocol assignments
    "192.0.2.0/24", // TEST-NET-1
    "192.88.99.0/24", // 6to4 relay anycast
    "198.18.0.0/15", // benchmarking
    "198.51.100.0/24", // TEST-NET-2
    "203.0.113.0/24", // TEST-NET-3
    "240.0.0.0/4", // reserved, and the limited broadcast address
    "::/96", // IPv4-compatible (deprecated), with `::` and `::1`
    "64:ff9b:1::/48", // NAT64 local use (RFC 8215)
    "100::/64", // discard-only
    "2001:2::/48", // benchmarking
    "2001:db8::/32", // documentation
    "3fff::/20", // documentation (RFC 9637)
    "fec0::/10", // site-local (deprecated)
  ],
  IpNetwork.fromStringUnsafe,
);

/** The NAT64 well-known prefix (RFC 6052): its last 32 bits are an IPv4 destination. */
const NAT64_WELL_KNOWN: IpNetwork.IpNetwork =
  /* @__PURE__ */ IpNetwork.fromStringUnsafe("64:ff9b::/96");

/** 6to4 (RFC 3056): bits 16–47 are the IPv4 address of the relay's destination. */
const SIX_TO_FOUR: IpNetwork.IpNetwork = /* @__PURE__ */ IpNetwork.fromStringUnsafe("2002::/16");

/** Teredo (RFC 4380): the last 32 bits are the client's IPv4 address, inverted. */
const TEREDO: IpNetwork.IpNetwork = /* @__PURE__ */ IpNetwork.fromStringUnsafe("2001::/32");

/** The IPv4 address held in octets `[start, start + 4)` of an IPv6 address. */
const ipv4At = (v6: NetAddress.Ipv6Address, start: number): NetAddress.Ipv4Address =>
  NetAddress.ipv4FromBytesUnsafe(
    Uint8Array.from(NetAddress.ipv6ToOctets(v6).slice(start, start + 4)),
  );

/** A Teredo address's client IPv4 address: its last 32 bits, inverted. */
const teredoClient = (v6: NetAddress.Ipv6Address): NetAddress.Ipv4Address =>
  NetAddress.ipv4FromBytesUnsafe(
    Uint8Array.from(NetAddress.ipv6ToOctets(v6).slice(12, 16), (octet) => ~octet & 0xff),
  );

/**
 * The IPv4 destination an IPv6 literal carries: IPv4-mapped
 * (`::ffff:0:0/96`), the NAT64 well-known prefix (`64:ff9b::/96`), 6to4
 * (`2002::/16`) or Teredo's client (`2001::/32`). Those reach the IPv4
 * address they embed, so the IPv4 block list applies to it.
 */
const embeddedIpv4 = (v6: NetAddress.Ipv6Address): Option.Option<NetAddress.Ipv4Address> =>
  NetAddress.isIpv4Mapped(v6) || IpNetwork.contains(NAT64_WELL_KNOWN, v6)
    ? Option.some(ipv4At(v6, 12))
    : IpNetwork.contains(SIX_TO_FOUR, v6)
      ? Option.some(ipv4At(v6, 2))
      : IpNetwork.contains(TEREDO, v6)
        ? Option.some(teredoClient(v6))
        : Option.none();

/** Whether an IP address is anything other than a public unicast destination. */
const isBlockedIp = (ip: NetAddress.IpAddress): boolean =>
  NetAddress.isLoopback(ip) ||
  NetAddress.isUnspecified(ip) ||
  NetAddress.isLinkLocal(ip) ||
  NetAddress.isMulticast(ip) ||
  (NetAddress.isIpv4Address(ip)
    ? NetAddress.isPrivate(ip) || NetAddress.isBroadcast(ip)
    : NetAddress.isUniqueLocal(ip) || Option.exists(embeddedIpv4(ip), isBlockedIp)) ||
  Array.some(RESERVED_NETWORKS, (network) => IpNetwork.contains(network, ip));

/** Whether a name (an IP literal already ruled out) is reserved for internal resolution. */
const isBlockedName = (host: string): boolean =>
  HashSet.has(BLOCKED_HOSTNAMES, host) ||
  Array.some(BLOCKED_HOST_SUFFIXES, (suffix) => host.endsWith(suffix));

/**
 * Hostnames no outbound request is ever made to: loopback and internal
 * names, and every IP literal that is not a public unicast address —
 * loopback, unspecified, private (RFC 1918), shared (CGNAT), link-local,
 * multicast, broadcast, unique-local and the other special-purpose ranges
 * (documentation, benchmarking, reserved, deprecated site-local and
 * IPv4-compatible). An IPv6 literal that embeds an IPv4 destination
 * (IPv4-mapped, NAT64, 6to4, Teredo's client) is judged by that destination.
 *
 * The host is first read the way the WHATWG URL parser reads it, so every
 * spelling of an address (`0x7f.1`, `2130706433`, `[::ffff:127.0.0.1]`) is
 * classified as the address it is; IP literals are then classified on their
 * bits with `effect/net`'s `NetAddress` and `IpNetwork`. A host the URL
 * parser refuses (`999.1.1.1`) is blocked. The trailing root dot is ignored:
 * `localhost.` resolves exactly as `localhost` does.
 *
 * @example
 * ```ts
 * import { isBlockedHost } from "@thomasfosterau/effect-ext/Net"
 *
 * isBlockedHost("169.254.169.254") // true
 * isBlockedHost("localhost.") // true
 * isBlockedHost("[::ffff:7f00:1]") // true
 * isBlockedHost("224.0.0.1") // true
 * isBlockedHost("example.com") // false
 * ```
 *
 * @since 0.1.0
 * @category predicates
 */
export const isBlockedHost = (hostname: string): boolean =>
  Option.match(
    Option.map(parseUrl(`http://${hostname}/`), (url) => url.hostname.replace(/\.+$/, "")),
    {
      // Not a host the URL parser accepts: nothing can be fetched from it.
      onNone: () => true,
      onSome: (host) =>
        host.startsWith("[")
          ? Result.match(NetAddress.ipv6FromString(host.slice(1, -1)), {
              onFailure: () => true,
              onSuccess: isBlockedIp,
            })
          : Result.match(NetAddress.ipv4FromString(host), {
              onFailure: () => isBlockedName(host),
              onSuccess: isBlockedIp,
            }),
    },
  );

/**
 * Why a URL fails the outbound-request safety policy.
 *
 * @since 0.1.0
 * @category models
 */
export type UnsafeUrlReason = "invalid" | "scheme" | "credentials" | "blocked-host" | "unresolved";

/**
 * A URL that fails the outbound-request safety policy ({@link checkUrl}).
 * `message` carries fixed wording (`invalid URL '…'`, `unsupported scheme
 * '…'`, `embedded credentials in '…'`, `blocked host '…'`, `unresolved host
 * '…'`), kept stable
 * because callers' tests pin it.
 *
 * @since 0.1.0
 * @category errors
 */
export class UnsafeUrl extends Schema.TaggedError<UnsafeUrl, { readonly brand: unique symbol }>()(
  "UnsafeUrl",
  {
    url: Schema.String,
    reason: Schema.Literals(["invalid", "scheme", "credentials", "blocked-host", "unresolved"]),
    message: Schema.String,
  },
) {}

/**
 * Parses and validates a URL against the outbound-request safety policy:
 * http(s) scheme only, no embedded credentials, host not on the SSRF block
 * list ({@link isBlockedHost}). The single check every caller that validates
 * a URL before requesting it (or letting something else request it) runs —
 * {@link followRedirects}' per-hop guard and a Browser Rendering navigation
 * guard (SEC-SSRF-003) alike.
 *
 * @example
 * ```ts
 * import * as Result from "effect/Result"
 * import { checkUrl } from "@thomasfosterau/effect-ext/Net"
 *
 * Result.isSuccess(checkUrl("https://example.com/page")) // true
 * Result.match(checkUrl("http://127.0.0.1/"), { onFailure: (e) => e.reason, onSuccess: () => "ok" }) // "blocked-host"
 * ```
 *
 * @since 0.1.0
 * @category validation
 */
export const checkUrl = (url: string): Result.Result<URL, UnsafeUrl> => {
  const parsedUrl = parseUrl(url);
  if (Option.isNone(parsedUrl)) {
    return Result.fail(new UnsafeUrl({ url, reason: "invalid", message: `invalid URL '${url}'` }));
  }
  const parsed = parsedUrl.value;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return Result.fail(
      new UnsafeUrl({ url, reason: "scheme", message: `unsupported scheme '${parsed.protocol}'` }),
    );
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return Result.fail(
      new UnsafeUrl({ url, reason: "credentials", message: `embedded credentials in '${url}'` }),
    );
  }
  if (isBlockedHost(parsed.hostname)) {
    return Result.fail(
      new UnsafeUrl({ url, reason: "blocked-host", message: `blocked host '${parsed.hostname}'` }),
    );
  }
  return Result.succeed(parsed);
};

const checkRedirectUrl = (url: string, httpsOnly: boolean): Result.Result<URL, UnsafeUrl> => {
  const checked = checkUrl(url);
  if (Result.isFailure(checked) || !httpsOnly || checked.success.protocol === "https:") {
    return checked;
  }
  return Result.fail(
    new UnsafeUrl({
      url,
      reason: "scheme",
      message: `unsupported scheme '${checked.success.protocol}'`,
    }),
  );
};

/**
 * Resolves a hostname to the addresses a request to it would reach, for
 * {@link checkUrlResolved}. No default is provided: on Workers there is no
 * private network to reach, so nothing needs one. `NetNode.layerResolver`
 * resolves through Node's `dns`. A name that does not resolve fails with an
 * `unresolved` {@link UnsafeUrl}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { HostResolver } from "@thomasfosterau/effect-ext/Net"
 *
 * const fixed = HostResolver.of({ resolve: () => Effect.succeed(["93.184.216.34"]) })
 * ```
 *
 * @since 0.11.0
 * @category resolution
 */
export class HostResolver extends Context.Service<
  HostResolver,
  {
    readonly resolve: (hostname: string) => Effect.Effect<ReadonlyArray<string>, UnsafeUrl>;
  }
>()("@thomasfosterau/effect-ext/Net/HostResolver") {}

/**
 * {@link checkUrl}, then every address the host resolves to (through the
 * {@link HostResolver}) judged by {@link isBlockedHost}: a public name that
 * resolves to a private, loopback or link-local address, even one among
 * public ones, fails with a `blocked-host` {@link UnsafeUrl} (SEC-SSRF-006).
 * An IP literal is not resolved.
 *
 * The HTTP client resolves the name again when it connects, so a name whose
 * answer changes between the check and the connection (time-of-check to
 * time-of-use) is not caught; pin the checked address in the client's
 * `lookup` where the runtime allows it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { checkUrlResolved, HostResolver } from "@thomasfosterau/effect-ext/Net"
 *
 * const rebinding = HostResolver.of({ resolve: () => Effect.succeed(["93.184.216.34", "10.0.0.5"]) })
 * const refused = await Effect.runPromise(
 *   Effect.flip(checkUrlResolved("https://example.com/")).pipe(Effect.provideService(HostResolver, rebinding)),
 * )
 * refused.reason // "blocked-host"
 * ```
 *
 * @since 0.11.0
 * @category validation
 */
export const checkUrlResolved = (url: string): Effect.Effect<URL, UnsafeUrl, HostResolver> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.fromResult(checkUrl(url));
    const host = parsed.hostname.replace(/\.+$/, "");
    if (host.startsWith("[") || Result.isSuccess(NetAddress.ipv4FromString(host))) return parsed;
    const resolver = yield* HostResolver;
    const addresses = yield* resolver.resolve(host);
    if (Array.isReadonlyArrayEmpty(addresses)) {
      return yield* new UnsafeUrl({
        url,
        reason: "unresolved",
        message: `unresolved host '${parsed.hostname}'`,
      });
    }
    const blocked = Array.findFirst(addresses, (address) =>
      isBlockedHost(address.includes(":") ? `[${address}]` : address),
    );
    if (Option.isSome(blocked)) {
      return yield* new UnsafeUrl({
        url,
        reason: "blocked-host",
        message: `blocked host '${parsed.hostname}' (resolves to ${blocked.value})`,
      });
    }

    return parsed;
  });

/**
 * {@link checkUrl} for plain (non-Effect) callers: returns the parsed URL or
 * throws a plain `Error` (not a typed failure) so it composes into whichever
 * failure channel the caller uses. The thrown `Error` carries the
 * {@link UnsafeUrl}'s message, and its `cause` is that `UnsafeUrl`, so a
 * caller can read `reason` and `url` without running Effect.
 *
 * @example
 * ```ts
 * import { assertAllowedUrl, UnsafeUrl } from "@thomasfosterau/effect-ext/Net"
 *
 * assertAllowedUrl("https://example.com/page").href // "https://example.com/page"
 * let thrown: Error | undefined
 * try { assertAllowedUrl("ftp://example.com/") } catch (e) { thrown = e as Error }
 * thrown?.message // "unsupported scheme 'ftp:'"
 * thrown?.cause instanceof UnsafeUrl // true
 * ```
 *
 * @since 0.1.0
 * @category validation
 */
export const assertAllowedUrl = (url: string): URL =>
  Result.getOrThrowWith(
    checkUrl(url),
    // oxlint-disable-next-line effect/avoid-untagged-errors -- the plain-`Error` form IS this export's contract: callers outside Effect catch an `Error` whose message they pin, with the tagged `UnsafeUrl` as its `cause`.
    (error) => new Error(error.message, { cause: error }),
  );

/**
 * Why a redirect chain was refused.
 *
 * @since 0.1.0
 * @category models
 */
export type RedirectRejectedReason =
  | "no-location"
  | "invalid-target"
  | "too-many-hops"
  | "cross-origin-body";

/**
 * A redirect chain {@link followRedirects} refused to continue: a 3xx with no
 * `Location`, an unparsable target, more than `maxHops` hops, or a hop that
 * would replay the request body to another origin.
 *
 * @since 0.1.0
 * @category errors
 */
export class RedirectRejected extends Schema.TaggedError<
  RedirectRejected,
  { readonly brand: unique symbol }
>()("RedirectRejected", {
  url: Schema.String,
  reason: Schema.Literals(["no-location", "invalid-target", "too-many-hops", "cross-origin-body"]),
  message: Schema.String,
}) {}

/**
 * The underlying `fetch` rejected (a network failure, a timeout signal).
 *
 * @since 0.1.0
 * @category errors
 */
export class FetchFailed extends Schema.TaggedError<
  FetchFailed,
  { readonly brand: unique symbol }
>()("FetchFailed", {
  url: Schema.String,
  cause: Schema.Unknown,
}) {}

/** Maximum redirect hops followed before giving up. */
const MAX_REDIRECT_HOPS = 5;

/** HTTP status codes that carry a `Location` redirect. */
const REDIRECT_STATUSES: HashSet.HashSet<number> = HashSet.make(301, 302, 303, 307, 308);

/**
 * A validated final response: the response itself and the URL the bytes
 * came from, which {@link checkUrl} passed.
 *
 * @since 0.1.0
 * @category models
 */
export interface FollowedResponse {
  readonly response: Response;
  readonly finalUrl: string;
}

/**
 * The redirect policy {@link withSafeRedirects} enforces, and so
 * {@link followRedirects} and `Crawl`'s polite client.
 *
 * @since 0.10.0
 * @category models
 */
export interface SafeRedirectsOptions {
  /**
   * Redirect hops followed before refusing. `0` is the shape for a POST whose
   * redirected replay would land the body at an unvalidated target: the host
   * guard still runs, and any 3xx becomes a rejection rather than a silent
   * second request. Defaults to 5. A fraction is rounded down; a negative,
   * `NaN` or infinite value reads as `0`, so every value bounds the chain.
   */
  readonly maxHops?: number;
  /**
   * Whether every request, including the initial one and every redirect hop,
   * must use HTTPS. Defaults to `false`. A plain-HTTP URL fails with an
   * `UnsafeUrl` whose reason is `scheme` before it is requested.
   */
  readonly httpsOnly?: boolean;
  /**
   * Header names, beyond `authorization`, `cookie`, `proxy-authorization`,
   * `baggage`, `signature` and `signature-input`, dropped before a hop to
   * another origin (an API key in `x-api-key`, say). Case-insensitive.
   */
  readonly sensitiveHeaders?: ReadonlyArray<string>;
  /**
   * Whether a `307` / `308` (or a `301` / `302` of a method other than POST)
   * may replay the request body to another origin. Defaults to `false`: such
   * a hop fails with a `cross-origin-body` {@link RedirectRejected}.
   */
  readonly allowCrossOriginBody?: boolean;
}

/**
 * Options for {@link followRedirects}.
 *
 * @since 0.1.0
 * @category models
 */
export interface FollowRedirectsOptions extends SafeRedirectsOptions {
  /** The `fetch` to call; defaults to the global. */
  readonly fetch?: typeof globalThis.fetch;
}

/** Headers never sent to another origin than the one they were meant for. */
const CREDENTIAL_HEADERS: ReadonlyArray<string> = [
  "authorization",
  "cookie",
  "proxy-authorization",
  "baggage",
  "signature",
  "signature-input",
];

/** The headers that describe a request body, dropped with it (Fetch standard §4.4). */
const BODY_HEADERS: ReadonlyArray<string> = [
  "content-encoding",
  "content-language",
  "content-location",
  "content-type",
  "content-length",
];

/**
 * The hop budget a `maxHops` value allows: whole hops only, and none for a
 * value that is not a finite non-negative number. The budget counts down to
 * `0`, so a fraction or `NaN` must never reach it, or the chain never ends.
 */
const hopBudget = (maxHops: number): number =>
  Number.isFinite(maxHops) && maxHops > 0 ? Math.floor(maxHops) : 0;

/**
 * The request for the next hop, as the Fetch standard's HTTP-redirect fetch
 * (§4.4) rewrites it: a `303` (other than of a GET or HEAD), and a `301` /
 * `302` of a POST, become a bodiless GET; a hop to another origin loses the
 * credential headers and `stripped`. A body that would still travel to
 * another origin is refused (`None`) unless the caller allowed it.
 */
const redirectedRequest = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  from: URL,
  to: URL,
  stripped: ReadonlyArray<string>,
  allowCrossOriginBody: boolean,
): Option.Option<HttpClientRequest.HttpClientRequest> => {
  const method = request.method;
  const toGet =
    (status === 303 && method !== "GET" && method !== "HEAD") ||
    ((status === 301 || status === 302) && method === "POST");
  const body = toGet ? HttpBody.empty : request.body;
  const headers = toGet ? Headers.removeMany(request.headers, BODY_HEADERS) : request.headers;
  const crossOrigin = from.origin !== to.origin;
  if (crossOrigin && !Predicate.isTagged(body, "Empty") && !allowCrossOriginBody)
    return Option.none();
  // Request the Location as sent: the hash travels separately, the query in the URL.
  const hash = to.hash === "" ? Option.none<string>() : Option.some(to.hash.slice(1));
  const target = new URL(to.href);
  target.hash = "";
  return Option.some(
    HttpClientRequest.makeWith(
      toGet ? "GET" : method,
      target.href,
      UrlParams.empty,
      hash,
      crossOrigin ? Headers.removeMany(headers, stripped) : headers,
      body,
    ),
  );
};

/** The full URL a request is sent to, as a string `checkUrl` reads. */
const requestUrl = (request: HttpClientRequest.HttpClientRequest): string =>
  Option.match(HttpClientRequest.toUrl(request), {
    onNone: () => request.url,
    onSome: (url) => url.href,
  });

/**
 * Releases a redirect response's connection without reading its body; a
 * failure to cancel is not a failure of the request.
 */
const discard = (response: HttpClientResponse.HttpClientResponse): Effect.Effect<void> =>
  Option.match(HttpClientResponse.toWeb(response), {
    onNone: () => Effect.void,
    onSome: (web) =>
      Effect.ignore(
        Effect.tryPromise({
          try: () => (Predicate.isNotNull(web.body) ? web.body.cancel() : Promise.resolve()),
          catch: (cause) => new FetchFailed({ url: response.request.url, cause }),
        }),
      ),
  });

/**
 * Makes a client follow redirects under the SSRF-safe redirect policy
 * (SEC-SSRF-003), the one {@link followRedirects} and `Crawl`'s polite client
 * share. The client must not follow redirects itself (with
 * `FetchHttpClient`, provide `FetchHttpClient.RequestInit` with
 * `{ redirect: "manual" }`), and must not already be wrapped in
 * `HttpClient.followRedirects`.
 *
 * - {@link checkUrl} runs on every request before it is sent, the first
 *   included, and fails with {@link UnsafeUrl}. With `httpsOnly`, plain HTTP
 *   fails the same check before any request is made to it.
 * - A `301`, `302`, `303`, `307` or `308` is followed, its body released
 *   unread. Any other status, `304` included, is the final response.
 * - Each hop is rewritten as a browser's `fetch` would: a `303` (and a
 *   `301` / `302` of a POST) continues as a GET without the body or its
 *   headers, and a hop to another origin drops `Authorization`, `Cookie`,
 *   `Proxy-Authorization`, `Baggage`, `Signature`, `Signature-Input` and any
 *   `sensitiveHeaders`, and never gets them back.
 * - A broken chain fails with {@link RedirectRejected}, never returns the
 *   3xx: a 3xx with no `Location`, an unparsable target, more than `maxHops`
 *   hops, or a hop that would replay the body to another origin unless
 *   `allowCrossOriginBody` is set.
 *
 * Browsers return an opaque response for a manual redirect, so this
 * follows redirects only server-side.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { withSafeRedirects } from "@thomasfosterau/effect-ext/Net"
 *
 * const site = HttpClient.make((request) =>
 *   Effect.succeed(
 *     HttpClientResponse.fromWeb(
 *       request,
 *       request.url === "https://example.com/"
 *         ? new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } })
 *         : new Response("ok"),
 *     ),
 *   ),
 * )
 * const client = withSafeRedirects({ maxHops: 3 })(site)
 * const refused = await Effect.runPromise(Effect.flip(client.get("https://example.com/")))
 * refused._tag // "UnsafeUrl"
 * ```
 *
 * @since 0.10.0
 * @category fetching
 */
export const withSafeRedirects =
  (options: SafeRedirectsOptions = {}) =>
  <E, R>(
    self: HttpClient.HttpClient.With<E, R>,
  ): HttpClient.HttpClient.With<E | UnsafeUrl | RedirectRejected, R> => {
    const maxHops = hopBudget(options.maxHops ?? MAX_REDIRECT_HOPS);
    const httpsOnly = options.httpsOnly === true;
    const stripped = [
      ...CREDENTIAL_HEADERS,
      ...Array.map(options.sensitiveHeaders ?? [], String.toLowerCase),
    ];
    const allowCrossOriginBody = options.allowCrossOriginBody === true;
    const hop = (
      request: HttpClientRequest.HttpClientRequest,
      first: string,
      remaining: number,
    ): Effect.Effect<HttpClientResponse.HttpClientResponse, E | UnsafeUrl | RedirectRejected, R> =>
      Effect.gen(function* () {
        const currentUrl = requestUrl(request);
        // Validate the URL about to be requested. For the first request this
        // re-asserts the producer-seam guard; for a later hop it validates
        // the redirect target before any request is made to it.
        const current = yield* Effect.fromResult(checkRedirectUrl(currentUrl, httpsOnly));
        const response = yield* self.postprocess(Effect.succeed(request));
        if (!HashSet.has(REDIRECT_STATUSES, response.status)) return response;
        yield* discard(response);
        const location = Option.fromNullishOr(response.headers["location"]).pipe(
          Option.filter((value) => value !== ""),
        );
        if (Option.isNone(location)) {
          return yield* new RedirectRejected({
            url: currentUrl,
            reason: "no-location",
            message: `redirect with no Location from '${currentUrl}'`,
          });
        }
        if (remaining <= 0) {
          return yield* new RedirectRejected({
            url: first,
            reason: "too-many-hops",
            message: `too many redirects (> ${maxHops}) from '${first}'`,
          });
        }
        // Relative redirects resolve against the current URL; the next hop
        // validates the resolved host before requesting it.
        const next = parseUrl(location.value, current);
        if (Option.isNone(next)) {
          return yield* new RedirectRejected({
            url: currentUrl,
            reason: "invalid-target",
            message: `invalid redirect target '${location.value}'`,
          });
        }
        const nextRequest = redirectedRequest(
          request,
          response.status,
          current,
          next.value,
          stripped,
          allowCrossOriginBody,
        );
        if (Option.isNone(nextRequest)) {
          return yield* new RedirectRejected({
            url: currentUrl,
            reason: "cross-origin-body",
            message: `refusing to replay the request body to '${next.value.origin}'`,
          });
        }
        return yield* hop(nextRequest.value, first, remaining - 1);
      });
    return HttpClient.makeWith(
      (request) => Effect.flatMap(request, (resolved) => hop(resolved, resolved.url, maxHops)),
      self.preprocess,
    );
  };

/** Fetch's method normalisation: the standard methods upper-cased, any other kept as written. */
const FETCH_NORMALISED_METHODS: HashSet.HashSet<string> = HashSet.make(
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "POST",
  "PUT",
);
const normaliseMethod = (method: string): string => {
  const upper = method.toUpperCase();
  return HashSet.has(FETCH_NORMALISED_METHODS, upper) ? upper : method;
};

/**
 * `fetchImpl` as an `HttpClient` that never follows a redirect itself
 * (`redirect: "manual"`): the rest of `init` on every request, its body only
 * while the request still has one, and the client's abort signal (fired on
 * interruption) together with the caller's own `signal`.
 */
const manualFetchClient = (
  fetchImpl: typeof globalThis.fetch,
  init: RequestInit,
): HttpClient.HttpClient => {
  const shared = Struct.omit(init, ["method", "headers", "body", "signal"]);
  const caller = Option.fromNullishOr(init.signal);
  return HttpClient.make((request, url, signal) =>
    Effect.map(
      Effect.tryPromise({
        try: () =>
          fetchImpl(url, {
            ...shared,
            method: request.method,
            headers: { ...request.headers },
            body: Predicate.isTagged(request.body, "Empty") ? null : (init.body ?? null),
            signal: Option.match(caller, {
              onNone: () => signal,
              onSome: (own) => AbortSignal.any([signal, own]),
            }),
            redirect: "manual",
          }),
        catch: (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause }),
          }),
      }),
      (response) => HttpClientResponse.fromWeb(request, response),
    ),
  );
};

/**
 * Fetches `url`, following redirects **manually** under the policy of
 * {@link withSafeRedirects} (SEC-SSRF-003): {@link checkUrl} runs on the
 * initial URL, every `Location` hop and so the final URL, so a public host
 * that 30x-redirects to a private / link-local / loopback address, a
 * credentialed URL, or a non-http(s) scheme cannot bypass the producer-seam
 * guard, and the final URL the bytes came from is always validated.
 *
 * Each hop is rewritten as a browser's `fetch` would: a `303` (and a `301` /
 * `302` of a POST) continues as a GET without the body, and a hop to another
 * origin drops `Authorization`, `Cookie`, `Proxy-Authorization`, `Baggage`,
 * `Signature`, `Signature-Input` and any `sensitiveHeaders`. With `httpsOnly`,
 * the initial URL and every hop must use HTTPS. A hop that would carry the
 * body to another origin (a `307` / `308`) fails with a `cross-origin-body`
 * {@link RedirectRejected} unless `allowCrossOriginBody` is set.
 *
 * Each request is an `HttpClient` request over `options.fetch`, so
 * interrupting the effect (a timeout, a cancelled fiber) aborts the request
 * in flight. A `signal` in `init` (e.g. `AbortSignal.timeout(...)`) aborts
 * it too, and is shared by the whole redirect chain.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { followRedirects } from "@thomasfosterau/effect-ext/Net"
 *
 * const stub: typeof fetch = async (input) =>
 *   String(input) === "https://example.com/"
 *     ? new Response(null, { status: 302, headers: { location: "https://example.org/final" } })
 *     : new Response("ok")
 *
 * const { finalUrl } = await Effect.runPromise(followRedirects("https://example.com/", {}, { fetch: stub }))
 * finalUrl // "https://example.org/final"
 *
 * const refused = await Effect.runPromise(Effect.flip(followRedirects("http://127.0.0.1/", {}, { fetch: stub })))
 * refused._tag // "UnsafeUrl"
 * ```
 *
 * @since 0.1.0
 * @category fetching
 */
export const followRedirects = (
  url: string,
  init: RequestInit,
  options: FollowRedirectsOptions = {},
): Effect.Effect<FollowedResponse, UnsafeUrl | RedirectRejected | FetchFailed> => {
  const request = HttpClientRequest.makeWith(
    normaliseMethod(init.method ?? "GET"),
    url,
    UrlParams.empty,
    Option.none(),
    Headers.fromInput(init.headers),
    Predicate.isNullish(init.body) ? HttpBody.empty : HttpBody.raw(init.body),
  );
  const client = withSafeRedirects(options)(
    manualFetchClient(options.fetch ?? globalThis.fetch, init),
  );
  return Effect.gen(function* () {
    const response = yield* client.execute(request);
    const finalUrl = Option.match(response.request.hash, {
      onNone: () => response.request.url,
      onSome: (hash) => `${response.request.url}#${hash}`,
    });
    // `manualFetchClient`'s responses always wrap the `Response` `fetch`
    // returned, so the Web response is always there to hand back.
    const web = yield* Effect.orDie(Effect.fromOption(HttpClientResponse.toWeb(response)));

    return { response: web, finalUrl };
  }).pipe(
    Effect.catchTag("HttpClientError", (error) =>
      Effect.fail(new FetchFailed({ url: requestUrl(error.request), cause: error.cause })),
    ),
  );
};

/**
 * {@link followRedirects} for plain (non-Effect) callers, with the same
 * per-hop revalidation (SEC-SSRF-003), so it composes into whichever failure
 * channel the caller uses. An {@link UnsafeUrl} or {@link RedirectRejected}
 * rejects with a plain `Error` carrying the failure's message, whose `cause`
 * is that tagged failure (read `reason` and `url` from it without running
 * Effect). A `fetch` failure ({@link FetchFailed}) rejects with the original
 * value `fetch` rejected with, unwrapped. The structured `cause` can be read
 * in the same realm only: across `structuredClone` / `postMessage` / Workers
 * RPC it arrives as a plain `Error` that keeps only its message.
 *
 * @example
 * ```ts
 * import { fetchFollowingRedirects, UnsafeUrl } from "@thomasfosterau/effect-ext/Net"
 *
 * const stub: typeof fetch = async () => new Response("ok")
 * const { response, finalUrl } = await fetchFollowingRedirects("https://example.com/page", {}, 5, stub)
 * finalUrl // "https://example.com/page"
 * response.status // 200
 *
 * const refused = await fetchFollowingRedirects("http://127.0.0.1/", {}, 5, stub).then(
 *   () => undefined,
 *   (error: Error) => error,
 * )
 * refused?.message // "blocked host '127.0.0.1'"
 * refused?.cause instanceof UnsafeUrl // true
 * ```
 *
 * @since 0.1.0
 * @category fetching
 */
export const fetchFollowingRedirects = (
  url: string,
  init: RequestInit,
  maxHops: number = MAX_REDIRECT_HOPS,
  fetchImpl?: typeof globalThis.fetch,
): Promise<FollowedResponse> =>
  // oxlint-disable-next-line effect/effect-run-in-body -- boundary: the plain-`Promise` form of `followRedirects`, for callers with no Effect runtime to run it inside.
  Effect.runPromise(
    followRedirects(url, init, { maxHops, ...optionalKey("fetch", fetchImpl) }).pipe(
      Effect.catchTag("FetchFailed", (error) => Effect.die(error.cause)),
      // oxlint-disable-next-line effect/avoid-untagged-errors -- the plain-`Error` rejection IS the contract: its message is pinned by callers' tests, the tagged failure rides as its `cause`.
      Effect.catch((error) => Effect.die(new Error(error.message, { cause: error }))),
    ),
  );
