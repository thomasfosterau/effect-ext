/**
 * Unit tests for the shared outbound-request safety primitives — the lexical
 * SSRF host block list and the redirect-revalidating fetch built on it
 * (SEC-SSRF / SEC-SSRF-003): the plain API (`assertAllowedUrl`,
 * `fetchFollowingRedirects`) and the Effect-native surface (`checkUrl`,
 * `followRedirects`) it wraps.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import {
  assertAllowedUrl,
  checkUrl,
  fetchFollowingRedirects,
  followRedirects,
  isBlockedHost,
  RedirectRejected,
  UnsafeUrl,
} from "@thomasfosterau/effect-ext/Net";

/** The URL a stubbed `fetch` was called with, whatever form it took. */
const urlOf = (input: Parameters<typeof fetch>[0]): string =>
  Predicate.isString(input) ? input : input instanceof URL ? input.href : input.url;

// `toStrictEqual` against a bare `Error` checks the prototype as well as the
// message, so a rethrown `UnsafeUrl` / `RedirectRejected` (an `Error` subclass
// with the same message) fails it.
// oxlint-disable-next-line effect/avoid-untagged-errors -- the expected value of the plain-Promise contract under test: the adapter's documented rejection IS a bare `Error`.
const plainError = (message: string): Error => new Error(message);

/**
 * Asserts the plain adapters' failure shape: `failure` rejects with exactly a
 * plain `Error` carrying the tagged failure's message, whose `cause` is an
 * instance of the tagged class with the expected fields. `toStrictEqual`
 * against `new Error(message)` passes whatever `cause` holds, so the cause
 * is pinned explicitly.
 */
const expectPlainErrorCausedBy = async (
  failure: Promise<unknown>,
  tagged: typeof UnsafeUrl | typeof RedirectRejected,
  expected: {
    readonly _tag: "UnsafeUrl" | "RedirectRejected";
    readonly url: string;
    readonly reason: string;
    readonly message: string;
  },
): Promise<void> => {
  await expect(failure).rejects.toStrictEqual(plainError(expected.message));
  await expect(failure).rejects.toHaveProperty("cause", expect.any(tagged));
  await expect(failure).rejects.toHaveProperty("cause", expect.objectContaining(expected));
};

describe("isBlockedHost", () => {
  it("blocks loopback, private, link-local, CGNAT, and internal hosts", () => {
    Array.forEach(
      [
        "localhost",
        "foo.localhost",
        "db.internal",
        "gateway.home.arpa",
        "127.0.0.1",
        "10.0.0.1",
        "192.168.1.1",
        "172.16.0.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "[::1]",
        "[fc00::1]",
        "[fe80::1]",
      ],
      (host) => {
        expect(isBlockedHost(host)).toBe(true);
      },
    );
  });

  it("blocks IPv4-mapped and NAT64 IPv6 literals carrying private IPv4 addresses", () => {
    Array.forEach(
      [
        // Hex-group form — what `new URL("http://[::ffff:127.0.0.1]/")`
        // canonicalises `hostname` to.
        "[::ffff:7f00:1]",
        "[::ffff:a00:1]",
        "[::ffff:c0a8:101]",
        "[64:ff9b::7f00:1]",
        // Dotted form, in case a caller hands us an un-canonicalised literal.
        "[::ffff:127.0.0.1]",
        "[::ffff:169.254.169.254]",
      ],
      (host) => {
        expect(isBlockedHost(host)).toBe(true);
      },
    );
  });

  /**
   * The fully-qualified (trailing-root-dot) spelling of every blocked name.
   *
   * `new URL("http://localhost./")` keeps the dot in `.hostname`, and DNS
   * resolves `localhost.` exactly as it resolves `localhost` — so without the
   * normalisation this is a live bypass of both the exact-match and the
   * suffix-match arm.
   */
  it("blocks the trailing-root-dot spelling of a blocked host", () => {
    Array.forEach(
      [
        "localhost.",
        "foo.localhost.",
        "db.internal.",
        "gateway.home.arpa.",
        "printer.local.",
        // Repeated dots are not resolvable, but normalising them costs nothing
        // and keeps the check total.
        "localhost..",
        // Case is normalised alongside the dot, not instead of it.
        "LOCALHOST.",
      ],
      (host) => {
        expect(isBlockedHost(host)).toBe(true);
      },
    );
  });

  it("treats an out-of-range dotted quad as private rather than public", () => {
    // `999.1.1.1` matches the dotted-quad shape but is not a valid address.
    // The guard fails safe: an unparseable quad is blocked, never allowed
    // through on the grounds that it did not match a known-private range.
    Array.forEach(["999.1.1.1", "256.1.1.1", "1.2.3.999"], (host) => {
      expect(isBlockedHost(host)).toBe(true);
    });
  });

  it("blocks an IPv6 literal it cannot parse, and judges a well-formed one by its bits", () => {
    // Fail closed: a bracketed host that is not an IPv6 address cannot be
    // requested, so nothing is lost by refusing it.
    expect(isBlockedHost("[::ffff:zzzz:1]")).toBe(true);
    // `::ffff:1:2:3` is a well-formed address outside every blocked range,
    // not an IPv4-mapped literal.
    expect(isBlockedHost("[::ffff:1:2:3]")).toBe(false);
  });

  it("blocks multicast, broadcast and the other special-purpose ranges", () => {
    Array.forEach(
      [
        // IPv4 multicast 224.0.0.0/4, both ends.
        "224.0.0.1",
        "239.255.255.255",
        // Limited broadcast, and the rest of 240.0.0.0/4.
        "255.255.255.255",
        "240.0.0.1",
        // Benchmarking 198.18.0.0/15, both ends.
        "198.18.0.1",
        "198.19.255.255",
        // IETF protocol assignments and the documentation ranges.
        "192.0.0.1",
        "192.0.2.1",
        "198.51.100.1",
        "203.0.113.1",
        // The edges of the ranges the old octet table covered.
        "10.255.255.255",
        "172.31.255.255",
        "100.127.255.255",
        "169.254.0.1",
        "127.255.255.255",
        // IPv6 multicast, deprecated site-local, documentation, discard.
        "[ff02::1]",
        "[ff0e::1]",
        "[fec0::1]",
        "[2001:db8::1]",
        "[100::1]",
        // Unspecified, unique-local and link-local edges.
        "[::]",
        "[fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]",
        "[febf::1]",
        // The deprecated IPv4-compatible form, which URL parsing makes of
        // `[::127.0.0.1]`, of loopback and of a public address alike.
        "[::7f00:1]",
        "[::808:808]",
        // NAT64 local use (RFC 8215), whatever the embedded address.
        "[64:ff9b:1::7f00:1]",
        "[64:ff9b:1::808:808]",
        // NAT64 well-known prefix and 6to4 carrying blocked IPv4 addresses.
        "[64:ff9b::e000:1]",
        "[2002:7f00:1::1]",
        "[2002:a9fe:a9fe::]",
        // Teredo: the client IPv4 address is the last 32 bits, inverted
        // (127.0.0.1 → 80ff:fffe, 10.0.0.5 → f5ff:fffa).
        "[2001:0:4136:e378:8000:63bf:80ff:fffe]",
        "[2001::f5ff:fffa]",
        "[::ffff:e000:1]",
        "[::ffff:ffff:ffff]",
      ],
      (host) => {
        expect(isBlockedHost(host), host).toBe(true);
      },
    );
  });

  it("blocks 6to4 relay anycast and the reserved IPv6 documentation and benchmarking ranges", () => {
    Array.forEach(
      [
        "192.88.99.0",
        "192.88.99.255",
        "[3fff::]",
        "[3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff]",
        "[2001:2::]",
        "[2001:2:0:ffff:ffff:ffff:ffff:ffff]",
      ],
      (host) => {
        expect(isBlockedHost(host), host).toBe(true);
      },
    );
  });

  it("reads the host as the URL parser does, so no spelling of an address escapes", () => {
    Array.forEach(
      [
        "0x7f.1",
        "2130706433",
        "0177.0.0.1",
        "127.1",
        "0x7f000001",
        "[::127.0.0.1]",
        "[0:0:0:0:0:ffff:127.0.0.1]",
        "local%68ost",
        "127.0.0.1.",
      ],
      (host) => {
        expect(isBlockedHost(host), host).toBe(true);
      },
    );
    // A host the URL parser refuses cannot be requested: blocked.
    Array.forEach(["exa mple.com", "1.2.3.4.5", ""], (host) => {
      expect(isBlockedHost(host), host).toBe(true);
    });
  });

  it("allows the public addresses just outside each blocked range", () => {
    Array.forEach(
      [
        "223.255.255.255",
        "100.63.255.255",
        "100.128.0.0",
        "172.15.255.255",
        "172.32.0.0",
        "198.17.255.255",
        "198.20.0.0",
        "11.0.0.1",
        "1.1.1.1",
        "[fbff::1]",
        // `[fc::1]` is `00fc::1`: outside fc00::/7 and outside ::/96.
        "[fc::1]",
        "[2002:808:808::1]",
        "[2001:4860:4860::8888]",
        // Teredo whose client is 8.8.8.8 (inverted f7f7:f7f7).
        "[2001:0:4136:e378:8000:63bf:f7f7:f7f7]",
      ],
      (host) => {
        expect(isBlockedHost(host), host).toBe(false);
      },
    );
  });

  it("allows public hostnames and addresses", () => {
    Array.forEach(
      [
        "example.com",
        "sub.example.org",
        "93.184.216.34",
        "8.8.8.8",
        "[2606:4700:4700::1111]",
        // IPv4-mapped / NAT64 forms of *public* IPv4 addresses stay allowed.
        "[::ffff:5db8:d822]",
        "[64:ff9b::808:808]",
        // A public name is not blocked merely for being fully qualified.
        "example.com.",
      ],
      (host) => {
        expect(isBlockedHost(host)).toBe(false);
      },
    );
  });
});

describe("assertAllowedUrl", () => {
  it("returns the parsed URL for an allowed public http(s) target", () => {
    expect(assertAllowedUrl("https://example.com/page").href).toBe("https://example.com/page");
  });

  it("rejects an unparsable URL", () => {
    expect(() => assertAllowedUrl("not a url at all")).toThrow("invalid URL");
  });

  it("rejects a non-http(s) scheme", () => {
    expect(() => assertAllowedUrl("ftp://example.com/file")).toThrow("unsupported scheme");
  });

  it("rejects embedded credentials", () => {
    expect(() => assertAllowedUrl("https://user:pass@example.com/")).toThrow(
      "embedded credentials",
    );
  });

  it("rejects a blocked host", () => {
    expect(() => assertAllowedUrl("http://127.0.0.1/")).toThrow("blocked host");
  });

  it.each([
    ["not a url at all", "invalid", "invalid URL 'not a url at all'"],
    ["ftp://example.com/file", "scheme", "unsupported scheme 'ftp:'"],
    [
      "https://user:pass@example.com/",
      "credentials",
      "embedded credentials in 'https://user:pass@example.com/'",
    ],
    ["http://127.0.0.1/", "blocked-host", "blocked host '127.0.0.1'"],
  ] as const)(
    "throws a plain Error whose cause is the UnsafeUrl for %s",
    async (url, reason, message) => {
      // The `then` turns the synchronous throw into the rejection the helper
      // reads; the `toThrow` tests above pin that it is synchronous.
      await expectPlainErrorCausedBy(
        Promise.resolve().then(() => assertAllowedUrl(url)),
        UnsafeUrl,
        { _tag: "UnsafeUrl", url, reason, message },
      );
    },
  );
});

const reasonOf = (url: string) =>
  Result.match(checkUrl(url), {
    onFailure: (error) => error.reason,
    onSuccess: () => "allowed",
  });

describe("checkUrl (the Result form)", () => {
  it("classifies every rejection with a tagged reason", () => {
    expect(reasonOf("not a url at all")).toBe("invalid");
    expect(reasonOf("ftp://example.com/file")).toBe("scheme");
    expect(reasonOf("https://user:pass@example.com/")).toBe("credentials");
    expect(reasonOf("http://127.0.0.1/")).toBe("blocked-host");
    expect(reasonOf("https://example.com/")).toBe("allowed");
  });

  it.effect("is a tagged error a caller can catch by tag", () =>
    Effect.gen(function* () {
      const tag = yield* Effect.fromResult(checkUrl("http://localhost/")).pipe(
        Effect.as("allowed"),
        Effect.catchTag("UnsafeUrl", (error) => Effect.succeed(error._tag)),
      );
      expect(tag).toBe("UnsafeUrl");
    }),
  );
});

/**
 * Runs `fn` with `globalThis.fetch` stubbed to `impl` (keyed on the request
 * URL), restoring the real fetch afterward. No `vi` dependency — the suite is
 * otherwise mock-free. Stubbing the global (rather than passing `fetch` in
 * the options) is deliberate: it proves the default resolves at call time.
 */
const withMockFetch = async (
  impl: (url: string) => Response,
  fn: () => Promise<void>,
): Promise<void> => {
  const original = globalThis.fetch;
  // The stub honours the one call shape the guard makes (`fetch(url, init)`) and ignores `init`.
  globalThis.fetch = (input: Parameters<typeof fetch>[0]) => Promise.resolve(impl(urlOf(input)));
  // oxlint-disable-next-line effect/avoid-try-catch -- try/**finally**, not try/catch: nothing is caught, so no error channel is being swallowed. `finally` is what restores the real `globalThis.fetch` when the assertion inside `fn` throws.
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
  }
};

const redirectTo = (location: string, status = 302): Response =>
  new Response(null, { status, headers: { location } });

const redirectingElsewhere: typeof fetch = () =>
  Promise.resolve(redirectTo("https://example.org/elsewhere"));

const unresolvable: typeof fetch = () => Promise.resolve(redirectTo("http://"));

const redirectingToMetadata: typeof fetch = () =>
  Promise.resolve(redirectTo("http://169.254.169.254/latest/meta-data"));

const unreached: typeof fetch = () => expect.unreachable("fetch was called");

const locationless: typeof fetch = () => Promise.resolve(new Response(null, { status: 302 }));

describe("fetchFollowingRedirects (SEC-SSRF-003)", () => {
  it("returns directly when there is no redirect", async () => {
    await withMockFetch(
      () => new Response("hi", { status: 200 }),
      async () => {
        const { response, finalUrl } = await fetchFollowingRedirects(
          "https://example.com/page",
          {},
        );
        expect(finalUrl).toBe("https://example.com/page");
        expect(response.status).toBe(200);
      },
    );
  });

  it("follows redirects through public hosts and returns the validated final URL", async () => {
    await withMockFetch(
      (url) =>
        url === "https://example.com/"
          ? redirectTo("https://example.org/final")
          : new Response("ok", { status: 200 }),
      async () => {
        const { finalUrl, response } = await fetchFollowingRedirects("https://example.com/", {});
        expect(finalUrl).toBe("https://example.org/final");
        expect(response.status).toBe(200);
      },
    );
  });

  it("rejects when the initial host is blocked, without making a request", async () => {
    let called = false;
    await withMockFetch(
      () => {
        called = true;
        return new Response("nope", { status: 200 });
      },
      async () => {
        await expect(fetchFollowingRedirects("http://127.0.0.1/", {})).rejects.toThrow(
          "blocked host",
        );
      },
    );
    expect(called).toBe(false);
  });

  it("rejects a redirect into a link-local / private host", async () => {
    await withMockFetch(
      (url) =>
        url === "https://example.com/"
          ? redirectTo("http://169.254.169.254/latest/meta-data")
          : new Response("should not be reached", { status: 200 }),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {})).rejects.toThrow(
          "blocked host",
        );
      },
    );
  });

  it("rejects a redirect to the trailing-dot spelling of a loopback host", async () => {
    await withMockFetch(
      (url) =>
        url === "https://example.com/"
          ? redirectTo("http://localhost./admin")
          : new Response("should not be reached", { status: 200 }),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {})).rejects.toThrow(
          "blocked host",
        );
      },
    );
  });

  it("rejects a redirect to a non-http(s) scheme", async () => {
    await withMockFetch(
      (url) =>
        url === "https://example.com/"
          ? redirectTo("ftp://example.com/x")
          : new Response("x", { status: 200 }),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {})).rejects.toThrow(
          "unsupported scheme",
        );
      },
    );
  });

  it("rejects a redirect into a credentialed URL", async () => {
    await withMockFetch(
      (url) =>
        url === "https://example.com/"
          ? redirectTo("https://user:pass@example.org/admin")
          : new Response("should not be reached", { status: 200 }),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {})).rejects.toThrow(
          "embedded credentials",
        );
      },
    );
  });

  it("rejects an unparsable initial URL without making a request", async () => {
    let called = false;
    await withMockFetch(
      () => {
        called = true;
        return new Response("nope", { status: 200 });
      },
      async () => {
        await expect(fetchFollowingRedirects("not a url at all", {})).rejects.toThrow(
          "invalid URL",
        );
      },
    );
    expect(called).toBe(false);
  });

  it("rejects a redirect whose Location cannot be resolved to a URL", async () => {
    await withMockFetch(
      (url) =>
        url === "https://example.com/"
          ? // A bare scheme+authority marker resolves to nothing, so the hop
            // target is unknowable — refused rather than guessed at.
            redirectTo("http://")
          : new Response("should not be reached", { status: 200 }),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {})).rejects.toThrow(
          "invalid redirect target",
        );
      },
    );
  });

  it("rejects a redirect with no Location header", async () => {
    await withMockFetch(
      () => new Response(null, { status: 302 }),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {})).rejects.toThrow(
          "no Location",
        );
      },
    );
  });

  it("rejects after exceeding the hop limit", async () => {
    let count = 0;
    await withMockFetch(
      () => redirectTo(`https://example.com/${count++}`),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/start", {}, 2)).rejects.toThrow(
          "too many redirects",
        );
      },
    );
  });

  it("refuses to follow any redirect when maxHops is 0", async () => {
    // `maxHops: 0` is the shape for a POST whose redirected replay must never
    // land at a host the caller's validation never covered.
    await withMockFetch(
      () => redirectTo("https://example.org/elsewhere"),
      async () => {
        await expect(fetchFollowingRedirects("https://example.com/", {}, 0)).rejects.toThrow(
          "too many redirects",
        );
      },
    );
  });

  // A budget that never lands exactly on 0 must still terminate.
  it.each([
    [-1, 1],
    [Number.NaN, 1],
    [Number.POSITIVE_INFINITY, 1],
    [1.5, 2],
  ])("bounds the chain when maxHops is %s (%i requests)", async (maxHops, requests) => {
    let calls = 0;
    const counting: typeof fetch = async () => {
      calls += 1;
      if (calls > 50) throw plainError("stopped after 50 requests");
      return redirectTo(`https://example.com/${calls}`);
    };
    await expect(
      fetchFollowingRedirects("https://example.com/start", {}, maxHops, counting),
    ).rejects.toThrow("too many redirects");
    expect(calls).toBe(requests);
  });

  /**
   * The adapter's rejection value is the contract its doc comment and the
   * `effect-web/net` module header describe: the original `fetch` cause for
   * a `FetchFailed`, a plain `Error` carrying the message for `UnsafeUrl` /
   * `RedirectRejected`, with the tagged failure as its `cause`. Message
   * substrings alone would pass with the cause wrapped, dropped or the tagged
   * error rethrown, so these pin the identity, the prototype, the exact
   * wording and the cause's class and fields.
   */
  describe("rejection values", () => {
    it("rejects with the identical object fetch threw", async () => {
      const cause = new TypeError("network down");
      const failing: typeof fetch = () => Promise.reject(cause);
      await expect(fetchFollowingRedirects("https://example.com/", {}, 5, failing)).rejects.toBe(
        cause,
      );
    });

    it("rejects with a plain Error carrying UnsafeUrl's message for a blocked host", async () => {
      let called = false;
      const recording: typeof fetch = () => {
        called = true;
        return Promise.resolve(new Response("nope", { status: 200 }));
      };
      await expect(
        fetchFollowingRedirects("http://127.0.0.1/", {}, 5, recording),
      ).rejects.toStrictEqual(plainError("blocked host '127.0.0.1'"));
      expect(called).toBe(false);
    });

    it("rejects with a plain Error carrying RedirectRejected's message for a missing Location", async () => {
      await expect(
        fetchFollowingRedirects("https://example.com/", {}, 5, locationless),
      ).rejects.toStrictEqual(plainError("redirect with no Location from 'https://example.com/'"));
    });

    it("carries the UnsafeUrl as cause for a blocked initial host", async () => {
      await expectPlainErrorCausedBy(
        fetchFollowingRedirects("http://127.0.0.1/", {}, 5, unreached),
        UnsafeUrl,
        {
          _tag: "UnsafeUrl",
          url: "http://127.0.0.1/",
          reason: "blocked-host",
          message: "blocked host '127.0.0.1'",
        },
      );
    });

    it("carries the UnsafeUrl for the redirect target as cause for a redirect into a blocked host", async () => {
      await expectPlainErrorCausedBy(
        fetchFollowingRedirects("https://example.com/", {}, 5, redirectingToMetadata),
        UnsafeUrl,
        {
          _tag: "UnsafeUrl",
          url: "http://169.254.169.254/latest/meta-data",
          reason: "blocked-host",
          message: "blocked host '169.254.169.254'",
        },
      );
    });

    it("carries the RedirectRejected as cause for a missing Location", async () => {
      await expectPlainErrorCausedBy(
        fetchFollowingRedirects("https://example.com/", {}, 5, locationless),
        RedirectRejected,
        {
          _tag: "RedirectRejected",
          url: "https://example.com/",
          reason: "no-location",
          message: "redirect with no Location from 'https://example.com/'",
        },
      );
    });

    it("carries the RedirectRejected as cause for an unresolvable Location", async () => {
      await expectPlainErrorCausedBy(
        fetchFollowingRedirects("https://example.com/", {}, 5, unresolvable),
        RedirectRejected,
        {
          _tag: "RedirectRejected",
          url: "https://example.com/",
          reason: "invalid-target",
          message: "invalid redirect target 'http://'",
        },
      );
    });

    it("carries the RedirectRejected as cause past the hop limit", async () => {
      await expectPlainErrorCausedBy(
        fetchFollowingRedirects("https://example.com/", {}, 0, redirectingElsewhere),
        RedirectRejected,
        {
          _tag: "RedirectRejected",
          url: "https://example.com/",
          reason: "too-many-hops",
          message: "too many redirects (> 0) from 'https://example.com/'",
        },
      );
    });
  });
});

const stub =
  (impl: (url: string) => Response): typeof fetch =>
  (input) =>
    Promise.resolve(impl(urlOf(input)));

describe("followRedirects (the Effect form)", () => {
  it.effect("fails with UnsafeUrl on a blocked hop and RedirectRejected on a broken chain", () =>
    Effect.gen(function* () {
      const blocked = yield* Effect.flip(
        followRedirects(
          "https://example.com/",
          {},
          {
            fetch: stub((url) =>
              url === "https://example.com/" ? redirectTo("http://10.0.0.1/") : new Response("x"),
            ),
          },
        ),
      );
      expect(blocked._tag).toBe("UnsafeUrl");

      const looping = yield* Effect.flip(
        followRedirects(
          "https://example.com/",
          {},
          { maxHops: 1, fetch: stub(() => redirectTo("https://example.com/again")) },
        ),
      );
      expect(looping._tag).toBe("RedirectRejected");
      expect(Predicate.isTagged(looping, "RedirectRejected") && looping.reason).toBe(
        "too-many-hops",
      );
    }),
  );

  it.effect("refuses a plain-HTTP initial URL when httpsOnly is set, without calling fetch", () =>
    Effect.gen(function* () {
      const refused = yield* Effect.flip(
        followRedirects("http://example.com/", {}, { httpsOnly: true, fetch: unreached }),
      );
      expect(refused).toMatchObject({
        _tag: "UnsafeUrl",
        url: "http://example.com/",
        reason: "scheme",
        message: "unsupported scheme 'http:'",
      });
    }),
  );

  it.effect("fails with FetchFailed carrying the cause when fetch rejects", () =>
    Effect.gen(function* () {
      const cause = new TypeError("socket hang up");
      const failed = yield* Effect.flip(
        followRedirects("https://example.com/", {}, { fetch: () => Promise.reject(cause) }),
      );
      expect(failed._tag).toBe("FetchFailed");
      expect(Predicate.isTagged(failed, "FetchFailed") && failed.cause).toBe(cause);
    }),
  );

  it.effect("sends every hop with redirect: manual and the caller's signal in force", () =>
    Effect.gen(function* () {
      const seen: Array<Option.Option<RequestInit>> = [];
      const { finalUrl } = yield* Effect.abortSignal.pipe(
        Effect.flatMap((signal) =>
          followRedirects(
            "https://example.com/",
            { signal, headers: { "user-agent": "test" } },
            {
              fetch: (input, init) => {
                seen.push(Option.fromUndefinedOr(init));
                return Promise.resolve(
                  urlOf(input) === "https://example.com/"
                    ? redirectTo("/final")
                    : new Response("ok"),
                );
              },
            },
          ),
        ),
        Effect.scoped,
      );
      expect(finalUrl).toBe("https://example.com/final");
      expect(seen).toHaveLength(2);
      // Closing the scope aborted the signal, so each hop that carried it reads aborted.
      Array.forEach(seen, (init) => {
        expect(Option.map(init, (value) => value.redirect)).toEqual(Option.some("manual"));
        expect(Option.map(init, (value) => new Headers(value.headers).get("user-agent"))).toEqual(
          Option.some("test"),
        );
        expect(
          Option.flatMap(init, (value) => Option.fromNullishOr(value.signal?.aborted)),
        ).toEqual(Option.some(true));
      });
    }),
  );

  it.live("aborts the request in flight when the effect is interrupted", () =>
    Effect.gen(function* () {
      const signals: Array<AbortSignal> = [];
      const hanging: typeof fetch = (_input, init) => {
        if (Predicate.isNotNullish(init?.signal)) signals.push(init.signal);
        return new Promise<Response>(() => {});
      };
      const outcome = yield* followRedirects("https://example.com/", {}, { fetch: hanging }).pipe(
        Effect.timeoutOption("10 millis"),
      );
      expect(Option.isNone(outcome)).toBe(true);
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    }),
  );
});

describe("followRedirects — what each hop carries", () => {
  interface Sent {
    readonly url: string;
    readonly method: string;
    readonly headers: Headers;
    readonly body: boolean;
  }

  /** Follows `first` (then `then`) and records what every hop was sent. */
  const follow = (
    init: RequestInit,
    redirects: ReadonlyArray<Response>,
    options: {
      readonly httpsOnly?: boolean;
      readonly sensitiveHeaders?: ReadonlyArray<string>;
      readonly allowCrossOriginBody?: boolean;
    } = {},
  ) => {
    const sent: Array<Sent> = [];
    const fetch: typeof globalThis.fetch = (input, hopInit) => {
      const index = sent.length;
      sent.push({
        url: urlOf(input),
        method: hopInit?.method ?? "GET",
        headers: new Headers(hopInit?.headers),
        body: Predicate.isNotNullish(hopInit?.body),
      });
      return Promise.resolve(redirects[index] ?? new Response("ok"));
    };
    return Effect.map(
      Effect.result(followRedirects("https://api.example.com/start", init, { ...options, fetch })),
      (result) => ({ result, sent }),
    );
  };

  const credentials = {
    authorization: "Bearer secret",
    cookie: "session=1",
    "x-api-key": "key",
    baggage: "tenant=1",
    signature: "sig1=:c2lnbmF0dXJl:",
    "signature-input": 'sig1=("@authority");created=1',
    accept: "application/json",
  };

  it.effect("keeps credentials on a same-origin hop", () =>
    Effect.gen(function* () {
      const { sent } = yield* follow({ headers: credentials }, [redirectTo("/next")]);
      expect(sent[1]?.headers.get("authorization")).toBe("Bearer secret");
      expect(sent[1]?.headers.get("cookie")).toBe("session=1");
      expect(sent[1]?.headers.get("signature")).toBe("sig1=:c2lnbmF0dXJl:");
      expect(sent[1]?.headers.get("signature-input")).toBe('sig1=("@authority");created=1');
    }),
  );

  it.effect("drops credentials, and the caller's sensitive headers, on a cross-origin hop", () =>
    Effect.gen(function* () {
      const { sent } = yield* follow(
        { headers: credentials },
        [redirectTo("https://other.example/")],
        {
          sensitiveHeaders: ["X-API-Key"],
        },
      );
      expect(sent[1]?.url).toBe("https://other.example/");
      expect(sent[1]?.headers.has("authorization")).toBe(false);
      expect(sent[1]?.headers.has("cookie")).toBe(false);
      expect(sent[1]?.headers.has("x-api-key")).toBe(false);
      expect(sent[1]?.headers.has("baggage")).toBe(false);
      expect(sent[1]?.headers.has("signature")).toBe(false);
      expect(sent[1]?.headers.has("signature-input")).toBe(false);
      expect(sent[1]?.headers.get("accept")).toBe("application/json");
    }),
  );

  it.effect("refuses an HTTPS-to-HTTP downgrade before requesting it when httpsOnly is set", () =>
    Effect.gen(function* () {
      const refused = yield* follow({}, [redirectTo("http://api.example.com/insecure")], {
        httpsOnly: true,
      });
      expect(refused.sent).toHaveLength(1);
      expect(Result.getFailure(refused.result)).toEqual(
        Option.some(
          expect.objectContaining({
            _tag: "UnsafeUrl",
            url: "http://api.example.com/insecure",
            reason: "scheme",
            message: "unsupported scheme 'http:'",
          }),
        ),
      );
    }),
  );

  it.effect("does not restore credentials when a later hop returns to the first origin", () =>
    Effect.gen(function* () {
      const { sent } = yield* follow({ headers: credentials }, [
        redirectTo("https://other.example/"),
        redirectTo("https://api.example.com/back"),
      ]);
      expect(sent[2]?.headers.has("authorization")).toBe(false);
    }),
  );

  it.effect("turns a 303, and a 302 of a POST, into a bodiless GET", () =>
    Effect.gen(function* () {
      const post = {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json", authorization: "Bearer secret" },
      };
      const outcomes = yield* Effect.forEach(
        [302, 303],
        (status) => follow(post, [redirectTo("https://other.example/done", status)]),
        { concurrency: 1 },
      );
      Array.forEach(outcomes, ({ sent, result }) => {
        expect(Result.isSuccess(result)).toBe(true);
        expect(sent[1]).toMatchObject({ method: "GET", body: false });
        expect(sent[1]?.headers.has("content-type")).toBe(false);
        expect(sent[1]?.headers.has("authorization")).toBe(false);
      });
    }),
  );

  it.effect("keeps the method and body on a same-origin 307", () =>
    Effect.gen(function* () {
      const { sent } = yield* follow({ method: "PUT", body: "x" }, [redirectTo("/moved", 307)]);
      expect(sent[1]).toMatchObject({ method: "PUT", body: true });
    }),
  );

  it.effect("refuses to replay a body to another origin unless allowed", () =>
    Effect.gen(function* () {
      const refused = yield* follow({ method: "POST", body: "x" }, [
        redirectTo("https://other.example/", 307),
      ]);
      expect(refused.sent).toHaveLength(1);
      expect(Result.getFailure(refused.result)).toEqual(
        Option.some(
          expect.objectContaining({ _tag: "RedirectRejected", reason: "cross-origin-body" }),
        ),
      );

      const allowed = yield* follow(
        { method: "POST", body: "x" },
        [redirectTo("https://other.example/", 308)],
        { allowCrossOriginBody: true },
      );
      expect(allowed.sent[1]).toMatchObject({ method: "POST", body: true });
    }),
  );
});
