import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as TestClock from "effect/testing/TestClock";
import { EmailAddress } from "@thomasfosterau/effect-ext/EmailAddress";
import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl";
import { HostResolver } from "@thomasfosterau/effect-ext/Net";
import { pathsOf, scripted, settled, withStores } from "./support.ts";

const identity = {
  token: "ExampleBot",
  userAgent: "ExampleBot/1.0 (+https://example.com/bot)",
  from: Option.some(EmailAddress.make("bots@example.com")),
};

type Respond = (
  request: HttpClientRequest.HttpClientRequest,
  index: number,
) => Response | Effect.Effect<Response>;

/** A site whose robots.txt is `robots()` and whose pages `respond`. */
const site = (robots: () => Response, respond: Respond) =>
  scripted((request, index) =>
    new URL(request.url).pathname === "/robots.txt" ? robots() : respond(request, index),
  );

const robotsTxt = (body: string) => () => new Response(body);
const robotsStatus = (status: number) => () => new Response("", { status });
const anyRobots = robotsStatus(404);

const politeOver = (
  origin: ReturnType<typeof scripted>,
  options: Partial<PoliteClient.Options> = {},
) =>
  PoliteClient.make({ identity, ...options }).pipe(
    Effect.provideService(HttpClient.HttpClient, origin.client),
  );

/** The epoch milliseconds at which a request arrived, with the page it got. */
const stamped = (times: Array<number>, response: () => Response) =>
  Effect.map(
    Effect.clockWith((clock) => clock.currentTimeMillis),
    (now) => {
      times.push(now);
      return response();
    },
  );

const anonymous = { ...identity, from: Option.none() };

describe("PoliteClient", () => {
  it.effect("identifies itself and reads robots.txt once per origin", () =>
    Effect.gen(function* () {
      const origin = site(robotsTxt("User-agent: *\nAllow: /"), () => new Response("page"));
      const client = yield* politeOver(origin);
      yield* settled(
        Effect.all([client.get("https://example.com/a"), client.get("https://example.com/b")], {
          concurrency: 1,
        }),
      );
      expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/a", "/b"]);
      expect(origin.requests.map((request) => request.headers["user-agent"])).toStrictEqual(
        origin.requests.map(() => identity.userAgent),
      );
      expect(origin.requests[1]?.headers["from"]).toBe("bots@example.com");
    }).pipe(withStores),
  );

  it.effect(
    "refuses what robots.txt disallows, and everything when robots.txt is unavailable",
    () =>
      Effect.gen(function* () {
        const strict = site(
          robotsTxt("User-agent: examplebot\nDisallow: /private"),
          () => new Response("page"),
        );
        const client = yield* politeOver(strict);
        const refused = yield* Effect.flip(client.get("https://example.com/private/x"));
        expect(refused._tag).toBe("RobotsDisallowed");
        expect(pathsOf(strict.requests)).toStrictEqual(["/robots.txt"]);

        const down = site(robotsStatus(503), () => new Response("page"));
        const downClient = yield* politeOver(down);
        const unavailable = yield* Effect.flip(downClient.get("https://example.com/"));
        expect(unavailable).toMatchObject({
          _tag: "RobotsDisallowed",
          reason: expect.stringMatching(/unavailable/),
        });

        const missing = site(robotsStatus(404), () => new Response("page"));
        const missingClient = yield* politeOver(missing);
        expect((yield* settled(missingClient.get("https://example.com/"))).status).toBe(200);
      }).pipe(withStores),
  );

  it.effect("refuses private hosts, out-of-scope URLs and redirects to either", () =>
    Effect.gen(function* () {
      const origin = site(anyRobots, (request) =>
        request.url.endsWith("/moved")
          ? new Response(null, { status: 302, headers: { location: "http://10.0.0.1/admin" } })
          : new Response("page"),
      );
      const client = yield* politeOver(origin, {
        inScope: (url) => url.hostname === "example.com" || url.hostname === "10.0.0.1",
      });
      expect((yield* Effect.flip(client.get("http://127.0.0.1/")))._tag).toBe("UnsafeUrl");
      expect((yield* Effect.flip(client.get("https://elsewhere.example/")))._tag).toBe(
        "OutOfScope",
      );
      const redirected = yield* Effect.flip(settled(client.get("https://example.com/moved")));
      expect(redirected._tag).toBe("UnsafeUrl");
      expect(origin.requests.some((request) => request.url.includes("10.0.0.1"))).toBe(false);
    }).pipe(withStores),
  );

  it.effect("judges resolved addresses when a HostResolver is in context", () =>
    Effect.gen(function* () {
      const origin = site(anyRobots, () => new Response("page"));
      const rebinding = HostResolver.of({
        resolve: (host) =>
          Effect.succeed(host === "rebind.example" ? ["169.254.169.254"] : ["93.184.216.34"]),
      });
      const client = yield* politeOver(origin).pipe(Effect.provideService(HostResolver, rebinding));
      const refused = yield* Effect.flip(client.get("https://rebind.example/"));
      expect(refused._tag).toBe("UnsafeUrl");
      expect((yield* settled(client.get("https://example.com/"))).status).toBe(200);
      expect(origin.requests.some((request) => request.url.includes("rebind"))).toBe(false);
    }).pipe(withStores),
  );

  it.effect(
    "follows redirects under Net's policy: credentials stay home, a broken chain fails",
    () =>
      Effect.gen(function* () {
        const origin = site(anyRobots, (request) =>
          request.url.endsWith("/loop")
            ? new Response(null, { status: 302, headers: { location: "/loop" } })
            : request.url.endsWith("/away")
              ? new Response(null, {
                  status: 302,
                  headers: { location: "https://other.example/landing" },
                })
              : new Response("page"),
        );
        const client = yield* politeOver(origin, {
          maxRedirects: 2,
          sensitiveHeaders: ["X-API-Key"],
        });
        const looped = yield* Effect.flip(settled(client.get("https://example.com/loop")));
        expect(looped).toMatchObject({ _tag: "RedirectRejected", reason: "too-many-hops" });

        const landed = yield* settled(
          client.get("https://example.com/away", {
            headers: {
              authorization: "Bearer secret",
              cookie: "session=1",
              "proxy-authorization": "Basic secret",
              baggage: "tenant=1",
              signature: "sig1=:c2lnbmF0dXJl:",
              "signature-input": 'sig1=("@authority");created=1',
              "x-api-key": "key",
              accept: "text/html",
            },
          }),
        );
        expect(landed.status).toBe(200);
        const sent = (path: string) =>
          origin.requests.find((request) => new URL(request.url).pathname === path);
        expect(sent("/away")?.headers["authorization"]).toBe("Bearer secret");
        expect(sent("/away")?.headers["signature"]).toBe("sig1=:c2lnbmF0dXJl:");
        expect(sent("/landing")?.headers["authorization"]).toBeUndefined();
        expect(sent("/landing")?.headers["cookie"]).toBeUndefined();
        expect(sent("/landing")?.headers["proxy-authorization"]).toBeUndefined();
        expect(sent("/landing")?.headers["baggage"]).toBeUndefined();
        expect(sent("/landing")?.headers["signature"]).toBeUndefined();
        expect(sent("/landing")?.headers["signature-input"]).toBeUndefined();
        expect(sent("/landing")?.headers["x-api-key"]).toBeUndefined();
        expect(sent("/landing")?.headers["accept"]).toBe("text/html");
      }).pipe(withStores),
  );

  it.effect("refuses plain-HTTP initial URLs and downgrade hops when httpsOnly is set", () =>
    Effect.gen(function* () {
      const origin = site(anyRobots, (request) =>
        request.url.endsWith("/moved")
          ? new Response(null, {
              status: 302,
              headers: { location: "http://example.com/insecure" },
            })
          : new Response("page"),
      );
      const client = yield* politeOver(origin, { httpsOnly: true });
      const initial = yield* Effect.flip(settled(client.get("http://example.com/")));
      expect(initial).toMatchObject({ _tag: "UnsafeUrl", reason: "scheme" });
      expect(origin.requests).toHaveLength(0);

      const redirected = yield* Effect.flip(settled(client.get("https://example.com/moved")));
      expect(redirected).toMatchObject({
        _tag: "UnsafeUrl",
        url: "http://example.com/insecure",
        reason: "scheme",
      });
      expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/moved"]);
    }).pipe(withStores),
  );

  it.effect("refuses to replay a body to another origin unless allowed", () =>
    Effect.gen(function* () {
      const origin = site(anyRobots, (request) =>
        request.url.endsWith("/moved")
          ? new Response(null, {
              status: 307,
              headers: { location: "https://other.example/landing" },
            })
          : new Response("page"),
      );
      const refusedClient = yield* politeOver(origin);
      const refused = yield* Effect.flip(
        settled(
          refusedClient.post("https://example.com/moved", { body: HttpBody.text("payload") }),
        ),
      );
      expect(refused).toMatchObject({
        _tag: "RedirectRejected",
        reason: "cross-origin-body",
      });
      expect(origin.requests.some((request) => request.url.endsWith("/landing"))).toBe(false);

      const allowedClient = yield* politeOver(origin, { allowCrossOriginBody: true });
      const landed = yield* settled(
        allowedClient.post("https://example.com/moved", { body: HttpBody.text("payload") }),
      );
      expect(landed.status).toBe(200);
      const replayed = origin.requests.find((request) => request.url.endsWith("/landing"));
      expect(replayed?.method).toBe("POST");
      expect(replayed?.body._tag).not.toBe("Empty");
    }).pipe(withStores),
  );

  it.effect("waits the robots.txt Crawl-delay between requests to one origin", () =>
    Effect.gen(function* () {
      const starts: Array<number> = [];
      const origin = site(robotsTxt("User-agent: *\nCrawl-delay: 5"), () =>
        stamped(starts, () => new Response("page")),
      );
      const client = yield* politeOver(origin, { cache: false });
      yield* settled(
        Effect.all([client.get("https://example.com/a"), client.get("https://example.com/b")], {
          concurrency: "unbounded",
        }),
      );
      expect(starts).toStrictEqual([0, 5000]);
    }).pipe(withStores),
  );

  it.effect("does not hold a global slot while waiting out one origin's crawl delay", () =>
    Effect.gen(function* () {
      const starts: Array<string> = [];
      const origin = site(robotsTxt("User-agent: *\nCrawl-delay: 5"), (request) =>
        Effect.map(
          Effect.clockWith((clock) => clock.currentTimeMillis),
          (now) => {
            starts.push(`${new URL(request.url).host}@${now}`);
            return new Response("page");
          },
        ),
      );
      const client = yield* politeOver(origin, { cache: false, maxConcurrency: 1 });
      yield* settled(
        Effect.all(
          [
            client.get("https://a.example/1"),
            client.get("https://a.example/2"),
            client.get("https://b.example/1"),
          ],
          { concurrency: "unbounded" },
        ),
      );
      // b runs while a waits out its delay, not after it.
      const hosts = starts.map((entry) => entry.split("@")[0]);
      const times = starts.map((entry) => Number(entry.split("@")[1]));
      expect(hosts).toStrictEqual(["a.example", "b.example", "a.example"]);
      expect(Math.max(...times.slice(0, 2))).toBeLessThan(5000);
      expect(times.slice(2)).toStrictEqual([5000]);
    }).pipe(withStores),
  );

  it.effect("waits out a 429's Retry-After before retrying", () =>
    Effect.gen(function* () {
      const times: Array<number> = [];
      const origin = site(anyRobots, (_, index) =>
        stamped(times, () =>
          index === 1
            ? new Response("slow down", { status: 429, headers: { "retry-after": "20" } })
            : new Response("page"),
        ),
      );
      const client = yield* politeOver(origin, { cache: false });
      const response = yield* settled(client.get("https://example.com/"));
      expect(response.status).toBe(200);
      expect(times).toHaveLength(2);
      expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(20_000);
    }).pipe(withStores),
  );

  it.effect("returns a throttle whose Retry-After is too long rather than waiting", () =>
    Effect.gen(function* () {
      const origin = site(
        anyRobots,
        () => new Response("", { status: 503, headers: { "retry-after": "86400" } }),
      );
      const client = yield* politeOver(origin, { cache: false, maxRetryAfter: "1 minute" });
      const response = yield* settled(client.get("https://example.com/"));
      expect(response.status).toBe(503);
      expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/"]);
    }).pipe(withStores),
  );

  it.effect("caps the body and the time a request may take", () =>
    Effect.gen(function* () {
      const origin = site(anyRobots, (request) =>
        request.url.endsWith("/big")
          ? new Response("x".repeat(2048))
          : Effect.as(Effect.sleep("1 minute"), new Response("late")),
      );
      const client = yield* politeOver(origin, {
        maxBodyBytes: 1024,
        timeout: "5 seconds",
        retries: 0,
      });
      const big = yield* Effect.flip(settled(client.get("https://example.com/big")));
      expect(big._tag).toBe("ResponseTooLarge");
      const slow = yield* Effect.flip(settled(client.get("https://example.com/slow")));
      expect(slow._tag).toBe("RequestTimedOut");
    }).pipe(withStores),
  );

  it.effect(
    "refuses before reading a body whose Content-Length is over the cap, and holds no body for a 204",
    () =>
      Effect.gen(function* () {
        const origin = site(anyRobots, (request) =>
          request.url.endsWith("/declared")
            ? new Response("x", { headers: { "content-length": "4096" } })
            : new Response(null, { status: 204 }),
        );
        const client = yield* politeOver(origin, { maxBodyBytes: 1024, identity: anonymous });
        const declared = yield* Effect.flip(settled(client.get("https://example.com/declared")));
        expect(declared._tag).toBe("ResponseTooLarge");
        const empty = yield* settled(client.get("https://example.com/empty"));
        expect(empty.status).toBe(204);
        expect(origin.requests.at(-1)?.headers["from"]).toBeUndefined();
      }).pipe(withStores),
  );

  it.effect(
    "pauses the origin for the throttle default when Retry-After is missing or unreadable",
    () =>
      Effect.gen(function* () {
        const times: Array<number> = [];
        const origin = site(anyRobots, (_, index) =>
          stamped(times, () =>
            index === 1
              ? new Response("", { status: 503 })
              : index === 2
                ? new Response("", { status: 429, headers: { "retry-after": "soon" } })
                : new Response("page"),
          ),
        );
        const client = yield* politeOver(origin, { cache: false, throttlePause: "10 seconds" });
        const response = yield* settled(client.get("https://example.com/"));
        expect(response.status).toBe(200);
        expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(10_000);
        expect((times[2] ?? 0) - (times[1] ?? 0)).toBeGreaterThanOrEqual(10_000);
      }).pipe(withStores),
  );

  it.effect(
    "treats a robots.txt that redirects to a private host as refused, and does not cache it",
    () =>
      Effect.gen(function* () {
        const origin = site(
          () =>
            new Response(null, {
              status: 302,
              headers: { location: "http://127.0.0.1/robots.txt" },
            }),
          () => new Response("page"),
        );
        const client = yield* politeOver(origin);
        const first = yield* Effect.flip(settled(client.get("https://example.com/")));
        expect(first).toMatchObject({
          _tag: "RobotsDisallowed",
          reason: expect.stringMatching(/refused/),
        });
        yield* Effect.flip(settled(client.get("https://example.com/")));
        expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/robots.txt"]);
      }).pipe(withStores),
  );

  it.effect("treats a broken robots.txt redirect chain as refused, and does not cache it", () =>
    Effect.gen(function* () {
      const origin = site(
        () => new Response(null, { status: 302 }),
        () => new Response("page"),
      );
      const client = yield* politeOver(origin);
      const first = yield* Effect.flip(settled(client.get("https://example.com/")));
      expect(first).toMatchObject({
        _tag: "RobotsDisallowed",
        reason: expect.stringMatching(/refused/),
      });
      yield* Effect.flip(settled(client.get("https://example.com/")));
      expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/robots.txt"]);
    }).pipe(withStores),
  );

  it.effect("rereads robots.txt once its cache entry expires", () =>
    Effect.gen(function* () {
      const origin = site(anyRobots, () => new Response("page"));
      const client = yield* politeOver(origin, { cache: false });
      yield* settled(client.get("https://example.com/"));
      yield* TestClock.adjust("25 hours");
      yield* settled(client.get("https://example.com/"));
      expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/", "/robots.txt", "/"]);
    }).pipe(withStores),
  );

  it.effect("serves a fresh page from the cache without asking the origin again", () =>
    Effect.gen(function* () {
      const origin = site(
        anyRobots,
        () => new Response("page", { headers: { "cache-control": "max-age=3600" } }),
      );
      const client = yield* politeOver(origin);
      yield* settled(client.get("https://example.com/"));
      const again = yield* client.get("https://example.com/");
      expect(yield* again.text).toBe("page");
      expect(pathsOf(origin.requests)).toStrictEqual(["/robots.txt", "/"]);
    }).pipe(withStores),
  );
});
