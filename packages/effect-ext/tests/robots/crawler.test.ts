/**
 * The crawlers' side: `evaluateRobots` over the parsed file (crawler cases
 * stated against the library's `RobotsTxt` shape), and the cached
 * `checkRobots` decision over a stub `HttpClient` and the in-memory cache.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as fc from "fast-check";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import {
  encode,
  evaluateRobots,
  fetchRobots,
  isAllowed,
  isRobotsBody,
  makeRobotsChecker,
  memoryRobotsCache,
  parse,
  ROBOTS_CACHE_TTL_SECONDS,
  ROBOTS_INVALID_URL_REASON,
  ROBOTS_NO_RESTRICTIONS,
  ROBOTS_REFUSED_REASON,
  ROBOTS_REFUSED_SENTINEL,
  ROBOTS_UNAVAILABLE_REASON,
  ROBOTS_UNAVAILABLE_SENTINEL,
  ROBOTS_UNAVAILABLE_TTL_SECONDS,
  type RobotsCache,
} from "@thomasfosterau/effect-ext/Robots";

const UA = "thomasfoster-archiver";
const evaluate = (body: string, path: string) => evaluateRobots(parse(body), UA, path);

/** The wildcard grammar read as a regular expression: the matcher's reference. */
const regexMatches = (rule: string, path: string): boolean => {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
};

describe("parse — the crawlers' cases", () => {
  it("parses groups with multiple user agents", () => {
    const parsed = parse(
      [
        "User-agent: a",
        "User-agent: b",
        "Disallow: /private",
        "",
        "User-agent: c",
        "Allow: /",
      ].join("\n"),
    );
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.groups[0]?.userAgents).toEqual(["a", "b"]);
    expect(parsed.groups[0]?.rules).toHaveLength(1);
    expect(parsed.groups[1]?.userAgents).toEqual(["c"]);
  });

  it("ignores comments and blank lines", () => {
    const parsed = parse(
      ["# top comment", "", "User-agent: * # inline comment", "Disallow: /a # trailing"].join("\n"),
    );
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]?.rules[0]?.path).toBe("/a");
  });

  it("handles \\r\\n line endings", () => {
    const parsed = parse("User-agent: *\r\nDisallow: /x\r\n");
    expect(parsed.groups[0]?.rules[0]?.path).toBe("/x");
  });

  it("handles bare \\r line endings, failing closed rather than open", () => {
    const parsed = parse("User-agent: *\rDisallow: /\r");
    expect(evaluateRobots(parsed, "examplebot", "/x").allowed).toBe(false);
  });

  it("ignores rules and a Crawl-delay that appear before any user-agent line", () => {
    const parsed = parse("Crawl-delay: 5\nDisallow: /orphan\nUser-agent: *\nDisallow: /x");
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]?.rules).toHaveLength(1);
    expect(parsed.groups[0]?.crawlDelay).toEqual(Option.none());
  });

  it("ignores an invalid Crawl-delay, keeping any prior valid value", () => {
    const parsed = parse(
      ["User-agent: *", "Crawl-delay: 7", "Crawl-delay: notanumber", "Crawl-delay: -3"].join("\n"),
    );
    expect(parsed.groups[0]?.crawlDelay).toEqual(Option.some(7));
  });

  it("ignores lines with no colon and unknown directives, and collects Sitemap", () => {
    const parsed = parse(
      ["User-agent: *", "garbage-no-colon", "Sitemap: https://x/s.xml", "Disallow: /a"].join("\n"),
    );
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]?.rules).toHaveLength(1);
    expect(parsed.sitemaps).toEqual(["https://x/s.xml"]);
  });

  it("starts a fresh group when a User-agent line follows a rule line", () => {
    const parsed = parse(
      ["User-agent: a", "Disallow: /x", "User-agent: b", "Disallow: /y"].join("\n"),
    );
    expect(parsed.groups.map((group) => group.userAgents)).toEqual([["a"], ["b"]]);
  });
});

describe("evaluateRobots", () => {
  it("allows everything when there are no rules", () => {
    expect(evaluate("", "/any/path").allowed).toBe(true);
  });

  it("applies the wildcard group when no specific group matches", () => {
    const body = "User-agent: *\nDisallow: /private/";
    expect(evaluate(body, "/private/page").allowed).toBe(false);
    expect(evaluate(body, "/public/page").allowed).toBe(true);
  });

  it("prefers a specific user-agent group over the wildcard group", () => {
    const body = ["User-agent: *", "Disallow: /", "", `User-agent: ${UA}`, "Allow: /"].join("\n");
    expect(evaluate(body, "/anything").allowed).toBe(true);
  });

  it("matches user-agent tokens case-insensitively", () => {
    const body = "User-agent: ThomasFoster-Archiver\nDisallow: /denied";
    expect(evaluate(body, "/denied").allowed).toBe(false);
  });

  it("treats empty Disallow as allow-all", () => {
    expect(evaluate("User-agent: *\nDisallow:", "/anything").allowed).toBe(true);
  });

  it("applies longest-match precedence with Allow winning ties", () => {
    const body = ["User-agent: *", "Disallow: /folder/", "Allow: /folder/public/"].join("\n");
    expect(evaluate(body, "/folder/secret").allowed).toBe(false);
    expect(evaluate(body, "/folder/public/page").allowed).toBe(true);
  });

  it("supports * wildcards and the $ end anchor", () => {
    expect(evaluate("User-agent: *\nDisallow: /*.pdf", "/files/report.pdf").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /*.pdf", "/files/report.html").allowed).toBe(true);
    expect(evaluate("User-agent: *\nDisallow: /exact$", "/exact").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /exact$", "/exact/sub").allowed).toBe(true);
  });

  it("collapses runs of * and matches a wildcard-heavy rule in linear time", () => {
    expect(evaluate("User-agent: *\nDisallow: /a**b***c", "/axbyyc").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /*$", "/anything").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /x*$", "/y").allowed).toBe(true);
    expect(evaluate("User-agent: *\nDisallow: /ab*ba$", "/aba").allowed).toBe(true);
    // A backtracking `.*` regex takes far longer than any test timeout here.
    const hostile = `User-agent: *\nDisallow: /${"*a".repeat(40)}*!`;
    const started = performance.now();
    expect(evaluate(hostile, `/${"a".repeat(5000)}`).allowed).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("agrees with a regular-expression reading of the wildcard grammar", () => {
    const alphabet = fc.constantFrom("a", "b", "/", "*", "$", ".");
    fc.assert(
      fc.property(
        fc.array(alphabet, { maxLength: 8 }).map((cs) => `/${cs.join("")}`),
        fc
          .array(fc.constantFrom("a", "b", "/", "."), { maxLength: 10 })
          .map((cs) => `/${cs.join("")}`),
        (rule, path) => {
          const robots = `User-agent: *\nDisallow: ${rule}`;
          const matched = Option.isSome(evaluate(robots, path).matchedPattern);
          expect(matched).toBe(rule === "/" || regexMatches(rule, path));
        },
      ),
    );
  });

  it("matches the query string and escapes regex metacharacters in patterns", () => {
    const body = "User-agent: *\nDisallow: /search?q=(secret)";
    expect(evaluate(body, "/search?q=(secret)").allowed).toBe(false);
    expect(evaluate(body, "/searchXq=Xsecret)").allowed).toBe(true);
  });

  it("escapes a literal mid-string $ rather than treating it as the end anchor", () => {
    const body = "User-agent: *\nDisallow: /foo$bar";
    expect(evaluate(body, "/foo$bar").allowed).toBe(false);
    expect(evaluate(body, "/foo$barbaz").allowed).toBe(false);
    expect(evaluate(body, "/foo").allowed).toBe(true);
  });

  it("strips a fragment from the path before matching (a `#` in a rule is a comment)", () => {
    expect(evaluate("User-agent: *\nDisallow: /a#b", "/ab").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /a", "/a#section").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /a$", "/a#section").allowed).toBe(false);
  });

  it("reports the crawl delay from the selected group, capped, and the matched pattern", () => {
    const body = `User-agent: ${UA}\nCrawl-delay: 5\nDisallow: /private`;
    const result = evaluate(body, "/private/x");
    expect(result.crawlDelaySeconds).toEqual(Option.some(5));
    expect(result.matchedPattern).toEqual(Option.some("/private"));
    expect(
      evaluate("User-agent: *\nCrawl-delay: 3600\nDisallow: /x", "/y").crawlDelaySeconds,
    ).toEqual(Option.some(30));
    expect(
      evaluateRobots(parse("User-agent: *\nCrawl-delay: 3600\nDisallow: /x"), UA, "/y", {
        maxCrawlDelaySeconds: 60,
      }).crawlDelaySeconds,
    ).toEqual(Option.some(60));
    expect(evaluate("User-agent: *\nCrawl-delay: 0\nDisallow: /x", "/y").crawlDelaySeconds).toEqual(
      Option.none(),
    );
  });

  it("allows everything when no group's agent token matches and there is no wildcard group", () => {
    const result = evaluate("User-agent: googlebot\nDisallow: /", "/anything");
    expect(result.allowed).toBe(true);
    expect(result.matchedPattern).toEqual(Option.none());
    expect(result.crawlDelaySeconds).toEqual(Option.none());
  });

  it("binds the whole token only, never a group whose token is a prefix of it", () => {
    const body = [
      "User-agent: thomasfoster",
      "Disallow: /",
      "",
      `User-agent: ${UA}`,
      "Allow: /",
    ].join("\n");
    expect(evaluate(body, "/anything").allowed).toBe(true);
  });

  // A product token ends at the first character outside RFC 9309's token
  // alphabet, so a version on either side does not stop the match.
  it("binds a versioned User-agent line to the bare crawler token", () => {
    expect(
      evaluateRobots(parse("User-agent: GardeneriaBot/1.0\nDisallow: /"), "GardeneriaBot", "/x")
        .allowed,
    ).toBe(false);
    const body = "User-agent: GardeneriaBot/1.0\nDisallow: /private\n\nUser-agent: *\nAllow: /";
    const result = evaluateRobots(parse(body), "GardeneriaBot", "/private/x");
    expect(result.allowed).toBe(false);
  });

  it("finds the bare group for a crawler that passes its versioned name", () => {
    const body = "User-agent: GardeneriaBot\nDisallow: /private\n\nUser-agent: *\nAllow: /";
    expect(evaluateRobots(parse(body), "GardeneriaBot/1.0", "/private/x").allowed).toBe(false);
    expect(
      evaluateRobots(parse(body), "GardeneriaBot/1.0 (+https://example.com/bot)", "/private/x")
        .allowed,
    ).toBe(false);
    expect(isAllowed(parse(body), "gardeneriabot/2.3", "/private/x")).toBe(false);
  });

  it("still never binds by substring, and a token-less line matches nothing", () => {
    const body = "User-agent: bot/1.0\nDisallow: /\n\nUser-agent: 1.0\nDisallow: /";
    expect(evaluateRobots(parse(body), "Googlebot/2.1", "/x").allowed).toBe(true);
    expect(evaluateRobots(parse(body), "bot/9", "/x").allowed).toBe(false);
  });

  it("keeps Allow on an equal-length tie whichever side it appears on", () => {
    expect(evaluate("User-agent: *\nAllow: /page\nDisallow: /page", "/page").allowed).toBe(true);
    expect(evaluate("User-agent: *\nDisallow: /page\nAllow: /page", "/page").allowed).toBe(true);
  });

  it("ignores an empty Allow pattern as a non-match", () => {
    expect(evaluate("User-agent: *\nAllow:\nDisallow: /x", "/x").allowed).toBe(false);
  });

  it("ends a group at an empty Disallow, so the next group's rules stay its own", () => {
    const body = "User-agent: Googlebot\nDisallow:\n\nUser-agent: *\nDisallow: /";
    expect(parse(body).groups.length).toBe(2);
    expect(evaluateRobots(parse(body), "Googlebot", "/page").allowed).toBe(true);
    expect(evaluateRobots(parse(body), "OtherBot", "/page").allowed).toBe(false);
  });

  it("round-trips a group with no rules through encode", () => {
    const robots = parse("User-agent: Googlebot\nDisallow:\n\nUser-agent: *\nDisallow: /");
    expect(parse(encode(robots)).groups.map((group) => group.userAgents)).toEqual([
      ["Googlebot"],
      ["*"],
    ]);
  });

  it("combines every group for the same user agent", () => {
    const body = "User-agent: *\nDisallow: /a\n\nUser-agent: *\nDisallow: /b\nCrawl-delay: 4";
    expect(evaluate(body, "/a").allowed).toBe(false);
    expect(evaluate(body, "/b").allowed).toBe(false);
    expect(evaluate(body, "/c").crawlDelaySeconds).toEqual(Option.some(4));
    const named = `User-agent: ${UA}\nDisallow: /a\n\nUser-agent: *\nDisallow: /\n\nUser-agent: ${UA}\nDisallow: /b`;
    expect(evaluate(named, "/b").allowed).toBe(false);
    expect(evaluate(named, "/c").allowed).toBe(true);
  });

  it("does not bind a crawler to a group whose token is only a prefix of its own", () => {
    const body = "User-agent: Google\nDisallow: /\n\nUser-agent: *\nAllow: /";
    expect(evaluateRobots(parse(body), "googlebot", "/x").allowed).toBe(true);
    expect(evaluateRobots(parse(body), "google", "/x").allowed).toBe(false);
  });

  it("compares paths and patterns after percent-encoding normalisation", () => {
    expect(evaluate("User-agent: *\nDisallow: /café", "/caf%C3%A9").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /caf%c3%a9", "/café").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /%7Euser", "/~user").allowed).toBe(false);
    expect(evaluate("User-agent: *\nDisallow: /~user", "/%7euser").allowed).toBe(false);
    // An escaped `*` is a literal, not a wildcard.
    expect(evaluate("User-agent: *\nDisallow: /a%2Ab", "/axb").allowed).toBe(true);
    expect(evaluate("User-agent: *\nDisallow: /a%2Ab", "/a%2ab").allowed).toBe(false);
  });
});

// ── The checker over a stub site ────────────────────────────────────────

type Answer = Response | "transport-error" | "refused";

/** The description the stub's `refused` answer fails with: the caller's guard refusing the request. */
const REFUSED_BY_GUARD = "refused by the SSRF guard";
const isRefusal = (error: HttpClientError.HttpClientError): boolean =>
  error.reason.description === REFUSED_BY_GUARD;

/** A stub `HttpClient` answering from a pathname table, recording every request. */
const siteFrom = (routes: Record<string, () => Answer>) => {
  const requests: Array<string> = [];
  const client = HttpClient.make((request, url) => {
    requests.push(url.href);
    const answer = routes[url.pathname]?.() ?? new Response("not found", { status: 404 });
    return answer === "transport-error" || answer === "refused"
      ? Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              description: answer === "refused" ? REFUSED_BY_GUARD : "connection refused",
            }),
          }),
        )
      : Effect.succeed(HttpClientResponse.fromWeb(request, answer));
  });
  return { client, requests };
};
const text =
  (body: string, status = 200) =>
  () =>
    new Response(body, { status, headers: { "content-type": "text/plain" } });

const checker = (cache: RobotsCache) =>
  makeRobotsChecker({
    userAgent: "thomasfoster-archiver/1.0 (+https://thomasfoster.au)",
    userAgentToken: UA,
    cache,
  });

describe("fetchRobots", () => {
  it.effect("folds 2xx / 4xx / 5xx / transport failure into the cache values", () =>
    Effect.gen(function* () {
      const cases = [
        [text("User-agent: *\nDisallow: /x"), "User-agent: *\nDisallow: /x"],
        [text("gone", 404), ROBOTS_NO_RESTRICTIONS],
        [text("boom", 503), ROBOTS_UNAVAILABLE_SENTINEL],
        [() => "transport-error" as const, ROBOTS_UNAVAILABLE_SENTINEL],
      ] as const;
      yield* Effect.forEach(
        cases,
        ([answer, expected]) => {
          const site = siteFrom({ "/robots.txt": answer });
          return fetchRobots(Origin.make("https://feed.test"), { userAgent: "bot/1.0" }).pipe(
            Effect.provideService(HttpClient.HttpClient, site.client),
            Effect.tap((got) =>
              Effect.sync(() => {
                expect(got).toBe(expected);
                expect(site.requests).toEqual(["https://feed.test/robots.txt"]);
              }),
            ),
          );
        },
        { concurrency: 1, discard: true },
      );
    }),
  );

  it.effect("reports a failure isRefusal identifies as refused, and any other as unavailable", () =>
    Effect.gen(function* () {
      const cases = [
        ["refused", ROBOTS_REFUSED_SENTINEL],
        ["transport-error", ROBOTS_UNAVAILABLE_SENTINEL],
      ] as const;
      yield* Effect.forEach(
        cases,
        ([answer, expected]) =>
          fetchRobots(Origin.make("https://feed.test"), { userAgent: "bot/1.0", isRefusal }).pipe(
            Effect.provideService(
              HttpClient.HttpClient,
              siteFrom({ "/robots.txt": () => answer }).client,
            ),
            Effect.tap((got) => Effect.sync(() => expect(got).toBe(expected))),
          ),
        { concurrency: 1, discard: true },
      );
    }),
  );

  it.effect("treats a refusal as unavailability without the isRefusal option", () =>
    Effect.gen(function* () {
      const got = yield* fetchRobots(Origin.make("https://feed.test"), {
        userAgent: "bot/1.0",
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          siteFrom({ "/robots.txt": () => "refused" }).client,
        ),
      );
      expect(got).toBe(ROBOTS_UNAVAILABLE_SENTINEL);
    }),
  );

  it.effect("caps the body at maxBytes and sends the User-Agent", () =>
    Effect.gen(function* () {
      let userAgent = "";
      const client = HttpClient.make((request) => {
        userAgent = request.headers["user-agent"] ?? "";
        return Effect.succeed(HttpClientResponse.fromWeb(request, new Response("x".repeat(100))));
      });
      const got = yield* fetchRobots(Origin.make("https://feed.test"), {
        userAgent: "bot/1.0",
        maxBytes: 10,
      }).pipe(Effect.provideService(HttpClient.HttpClient, client));
      expect(got).toBe("x".repeat(10));
      expect(userAgent).toBe("bot/1.0");
    }),
  );

  it.effect("stops reading an endless body at the cap", () =>
    Effect.gen(function* () {
      let pulled = 0;
      const endless = new ReadableStream<Uint8Array>({
        pull: (controller) => {
          pulled += 1;
          controller.enqueue(new TextEncoder().encode("Disallow: /x\n".repeat(100)));
        },
      });
      const client = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(endless))),
      );
      const got = yield* fetchRobots(Origin.make("https://feed.test"), {
        userAgent: "bot/1.0",
        maxBytes: 4096,
      }).pipe(Effect.provideService(HttpClient.HttpClient, client));
      expect(new TextEncoder().encode(got).byteLength).toBe(4096);
      expect(pulled).toBeLessThan(10);
    }),
  );

  it.effect("reads a 2xx with no body as no restrictions", () =>
    Effect.gen(function* () {
      const client = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }))),
      );
      const got = yield* fetchRobots(Origin.make("https://feed.test"), {
        userAgent: "bot/1.0",
      }).pipe(Effect.provideService(HttpClient.HttpClient, client));
      expect(got).toBe(ROBOTS_NO_RESTRICTIONS);
    }),
  );

  it("isRobotsBody distinguishes a body from the sentinels", () => {
    expect(isRobotsBody("User-agent: *")).toBe(true);
    expect(isRobotsBody(ROBOTS_NO_RESTRICTIONS)).toBe(false);
    expect(isRobotsBody(ROBOTS_UNAVAILABLE_SENTINEL)).toBe(false);
    expect(isRobotsBody(ROBOTS_REFUSED_SENTINEL)).toBe(false);
  });
});

describe("makeRobotsChecker", () => {
  it.effect("serves the decision from the cache without touching the origin", () =>
    Effect.gen(function* () {
      const cache = memoryRobotsCache();
      yield* cache.put(Origin.make("https://feed.test"), `User-agent: ${UA}\nDisallow: /27966/`, 1);
      const site = siteFrom({});
      const decision = yield* checker(cache)("https://feed.test/27966/Standard/").pipe(
        Effect.provideService(HttpClient.HttpClient, site.client),
      );
      expect(decision).toEqual({
        allowed: false,
        reason: "disallowed by robots.txt rule '/27966/'",
      });
      expect(site.requests).toEqual([]);
    }),
  );

  it.effect("treats a 404 as no restrictions and caches that for a day", () =>
    Effect.gen(function* () {
      const cache = memoryRobotsCache();
      const site = siteFrom({});
      const decision = yield* checker(cache)("https://feed.test/27966/").pipe(
        Effect.provideService(HttpClient.HttpClient, site.client),
      );
      expect(decision).toEqual({ allowed: true, crawlDelaySeconds: Option.none() });
      expect(site.requests).toEqual(["https://feed.test/robots.txt"]);
      expect(cache.entries.get("https://feed.test")).toEqual({
        value: ROBOTS_NO_RESTRICTIONS,
        ttlSeconds: ROBOTS_CACHE_TTL_SECONDS,
      });
    }),
  );

  it.effect("treats a 5xx or a transport failure as disallow-all and caches that for an hour", () =>
    Effect.forEach(
      [text("boom", 503), () => "transport-error" as const],
      (answer) => {
        const cache = memoryRobotsCache();
        const site = siteFrom({ "/robots.txt": answer });
        return checker(cache)("https://feed.test/27966/").pipe(
          Effect.provideService(HttpClient.HttpClient, site.client),
          Effect.tap((decision) =>
            Effect.sync(() => {
              expect(decision).toEqual({ allowed: false, reason: ROBOTS_UNAVAILABLE_REASON });
              expect(cache.entries.get("https://feed.test")?.ttlSeconds).toBe(
                ROBOTS_UNAVAILABLE_TTL_SECONDS,
              );
            }),
          ),
        );
      },
      { concurrency: 1, discard: true },
    ),
  );

  it.effect("disallows a refused check without caching it, so the next check asks again", () =>
    Effect.gen(function* () {
      const cache = memoryRobotsCache();
      const site = siteFrom({ "/robots.txt": () => "refused" });
      const checkRobots = makeRobotsChecker({
        userAgent: "bot/1.0",
        userAgentToken: UA,
        cache,
        isRefusal,
      });
      const decisions = yield* Effect.forEach(
        ["https://feed.test/a", "https://feed.test/b"],
        checkRobots,
        {
          concurrency: 1,
        },
      ).pipe(Effect.provideService(HttpClient.HttpClient, site.client));
      expect(decisions).toEqual([
        { allowed: false, reason: ROBOTS_REFUSED_REASON },
        { allowed: false, reason: ROBOTS_REFUSED_REASON },
      ]);
      expect(cache.entries.size).toBe(0);
      expect(site.requests).toEqual([
        "https://feed.test/robots.txt",
        "https://feed.test/robots.txt",
      ]);
    }),
  );

  it.effect("still caches a 5xx for an hour when isRefusal is given", () =>
    Effect.gen(function* () {
      const cache = memoryRobotsCache();
      const site = siteFrom({ "/robots.txt": text("boom", 503) });
      const decision = yield* makeRobotsChecker({
        userAgent: "bot/1.0",
        userAgentToken: UA,
        cache,
        isRefusal,
      })("https://feed.test/a").pipe(Effect.provideService(HttpClient.HttpClient, site.client));
      expect(decision).toEqual({ allowed: false, reason: ROBOTS_UNAVAILABLE_REASON });
      expect(cache.entries.get("https://feed.test")).toEqual({
        value: ROBOTS_UNAVAILABLE_SENTINEL,
        ttlSeconds: ROBOTS_UNAVAILABLE_TTL_SECONDS,
      });
    }),
  );

  it.effect(
    "evaluates a fetched body for the path and reports the crawl delay, then serves the cache",
    () =>
      Effect.gen(function* () {
        const cache = memoryRobotsCache();
        const site = siteFrom({
          "/robots.txt": text("User-agent: *\nCrawl-delay: 2\nDisallow: /secret/"),
        });
        const check = checker(cache);
        const allowed = yield* check("https://feed.test/27966/").pipe(
          Effect.provideService(HttpClient.HttpClient, site.client),
        );
        expect(allowed).toEqual({ allowed: true, crawlDelaySeconds: Option.some(2) });
        const denied = yield* check("https://feed.test/secret/x").pipe(
          Effect.provideService(HttpClient.HttpClient, site.client),
        );
        expect(denied.allowed).toBe(false);
        expect(site.requests).toEqual(["https://feed.test/robots.txt"]);
      }),
  );

  it.effect(
    "matches the query string by default and the pathname alone with matchQuery: false",
    () =>
      Effect.gen(function* () {
        const body = text("User-agent: *\nDisallow: /search?q=");
        const withQuery = makeRobotsChecker({ userAgent: "bot", userAgentToken: UA });
        const pathOnly = makeRobotsChecker({
          userAgent: "bot",
          userAgentToken: UA,
          matchQuery: false,
        });
        const site = siteFrom({ "/robots.txt": body });
        const firstRobotsDecision = yield* withQuery("https://feed.test/search?q=x").pipe(
          Effect.provideService(HttpClient.HttpClient, site.client),
        );
        const secondRobotsDecision = yield* pathOnly("https://feed.test/search?q=x").pipe(
          Effect.provideService(HttpClient.HttpClient, site.client),
        );
        expect(firstRobotsDecision.allowed).toBe(false);
        expect(secondRobotsDecision.allowed).toBe(true);
      }),
  );

  it.effect("decides an unparseable URL as disallowed rather than dying", () =>
    Effect.gen(function* () {
      const site = siteFrom({});
      const decision = yield* checker(memoryRobotsCache())("not a url").pipe(
        Effect.provideService(HttpClient.HttpClient, site.client),
      );
      expect(decision).toEqual({ allowed: false, reason: ROBOTS_INVALID_URL_REASON });
      // A URL whose origin is opaque has nowhere to fetch a robots.txt from.
      const opaque = yield* checker(memoryRobotsCache())("mailto:ada@example.com").pipe(
        Effect.provideService(HttpClient.HttpClient, site.client),
      );
      expect(opaque).toEqual({ allowed: false, reason: ROBOTS_INVALID_URL_REASON });
      expect(site.requests).toEqual([]);
    }),
  );

  it.live("shares one robots.txt fetch among concurrent checks on an origin", () =>
    Effect.gen(function* () {
      let fetches = 0;
      const slow = HttpClient.make((request) =>
        Effect.sync(() => {
          fetches += 1;
        }).pipe(
          Effect.andThen(Effect.sleep("20 millis")),
          Effect.as(
            HttpClientResponse.fromWeb(request, new Response("User-agent: *\nDisallow: /x")),
          ),
        ),
      );
      const check = checker(memoryRobotsCache());
      const decisions = yield* Effect.forEach(
        Array.makeBy(16, (index) => `https://feed.test/${index % 2 === 0 ? "x" : "y"}/${index}`),
        check,
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(HttpClient.HttpClient, slow));
      expect(fetches).toBe(1);
      expect(decisions.filter((decision) => decision.allowed).length).toBe(8);
    }),
  );

  it.live("keeps the shared load running when the caller that started it is interrupted", () =>
    Effect.gen(function* () {
      let fetches = 0;
      const slow = HttpClient.make((request) =>
        Effect.sync(() => {
          fetches += 1;
        }).pipe(
          Effect.andThen(Effect.sleep("20 millis")),
          Effect.as(HttpClientResponse.fromWeb(request, new Response("User-agent: *\nAllow: /"))),
        ),
      );
      const check = checker(memoryRobotsCache());
      const decision = yield* Effect.gen(function* () {
        const first = yield* Effect.forkChild(check("https://feed.test/a"));
        yield* Effect.sleep("5 millis");
        const second = yield* Effect.forkChild(check("https://feed.test/b"));
        yield* Effect.sleep("1 millis");
        yield* Fiber.interrupt(first);
        return yield* Fiber.join(second);
      }).pipe(Effect.provideService(HttpClient.HttpClient, slow));
      expect(decision).toEqual({ allowed: true, crawlDelaySeconds: Option.none() });
      expect(fetches).toBe(1);
    }),
  );

  it.effect("fetches every time with no cache configured", () =>
    Effect.gen(function* () {
      const site = siteFrom({ "/robots.txt": text("User-agent: *\nDisallow: /nope") });
      const check = makeRobotsChecker({ userAgent: "bot", userAgentToken: UA });
      const decisions = yield* Effect.forEach(
        Array.range(1, 2),
        () =>
          check("https://feed.test/27966/").pipe(
            Effect.provideService(HttpClient.HttpClient, site.client),
          ),
        { concurrency: 1 },
      );
      expect(decisions.map((decision) => decision.allowed)).toEqual([true, true]);
      expect(site.requests).toHaveLength(2);
    }),
  );
});
