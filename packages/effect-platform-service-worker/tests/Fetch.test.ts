/**
 * Unit tests for the service worker's fetch handling: the cacheability
 * predicate, the five strategies, precache, and `onFetch`'s event wiring (`respondWith` / `waitUntil`),
 * all against `memoryCacheStorage` and a stubbed `FetchHttpClient.Fetch`.
 */

import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import {
  cacheNames,
  Caches,
  memoryCacheStorage,
} from "@thomasfosterau/effect-platform-worker-shared/Caches";
import {
  EventLifetime,
  type EventLifetimeService,
  onEvent,
} from "@thomasfosterau/effect-platform-service-worker/Events";
import {
  cacheFirst,
  cacheOnly,
  type FetchEventLike,
  FetchFailed,
  isCacheable,
  isNavigationRequest,
  networkFirst,
  networkOnly,
  onFetch,
  precache,
  route,
  staleWhileRevalidate,
} from "@thomasfosterau/effect-platform-service-worker/Fetch";
import {
  listen,
  make,
  type ServiceWorker,
} from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { buggy } from "./helpers.ts";

const URL_A = "https://example.com/a";

/** A scripted `fetch`: records every call and answers with `respond`. */
const stubFetch = (respond: (request: Request, init?: RequestInit) => Promise<Response>) => {
  const calls: Array<{ readonly request: Request; readonly init: Option.Option<RequestInit> }> = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const request = input instanceof Request ? input : new Request(input);
    calls.push({ request, init: Option.fromUndefinedOr(init) });
    return respond(request, init);
  };
  return { fetch, calls };
};

const offline = () => Promise.reject(new TypeError("Failed to fetch"));

/**
 * An {@link EventLifetime} that keeps every background fiber, so a test can
 * wait for the writes a strategy started before asserting on the cache.
 */
const collectingLifetime = () => {
  const fibers: Array<Fiber.Fiber<unknown, unknown>> = [];
  const service: EventLifetimeService = {
    extend: (effect) =>
      Effect.asVoid(
        Effect.tap(Effect.forkDetach(effect), (fiber) => Effect.sync(() => fibers.push(fiber))),
      ),
  };
  // Settles everything started so far, including work started by work.
  const settleFrom = async (index: number): Promise<ReadonlyArray<Exit.Exit<unknown, unknown>>> => {
    const fiber = fibers[index];
    if (fiber === undefined) return [];
    const exit = await Effect.runPromise(Fiber.await(fiber));
    return [exit, ...(await settleFrom(index + 1))];
  };
  const settle = () => settleFrom(0);
  return { service, settle };
};

/** Runs `effect` against a fresh in-memory storage, a stubbed fetch and a collecting lifetime. */
const harness = (respond: Parameters<typeof stubFetch>[0]) => {
  const storage = memoryCacheStorage();
  const network = stubFetch(respond);
  const lifetime = collectingLifetime();
  const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(Caches, storage),
        Effect.provideService(FetchHttpClient.Fetch, network.fetch),
        Effect.provideService(EventLifetime, lifetime.service),
      ),
    );
  const cached = async (cacheName: string, url: string) =>
    (await (await storage.open(cacheName)).match(url))?.text();
  return { storage, network, lifetime, run, cached };
};

const get = () => new Request(URL_A);

describe("isCacheable", () => {
  it("accepts a plain 200 to a GET", () => {
    expect(isCacheable(get(), new Response("ok"))).toBe(true);
    expect(
      isCacheable(get(), new Response("ok", { headers: { "cache-control": "max-age=60" } })),
    ).toBe(true);
    expect(isCacheable(get(), new Response("ok", { headers: { vary: "accept" } }))).toBe(true);
  });

  it("refuses what Cache.put would reject or the origin forbade", () => {
    expect(isCacheable(new Request(URL_A, { method: "POST" }), new Response("ok"))).toBe(false);
    expect(isCacheable(get(), new Response("", { status: 404 }))).toBe(false);
    expect(isCacheable(get(), new Response("", { status: 206 }))).toBe(false);
    expect(isCacheable(get(), Response.error())).toBe(false);
    expect(isCacheable(get(), new Response("ok", { headers: { vary: " * " } }))).toBe(false);
    Array.forEach(
      ["no-store", "private, no-store", "No-Store , max-age=0", "no-store=1"],
      (value) => {
        expect(
          isCacheable(get(), new Response("ok", { headers: { "cache-control": value } })),
        ).toBe(false);
      },
    );
  });

  it("matches no-store as a whole directive only", () => {
    expect(
      isCacheable(get(), new Response("ok", { headers: { "cache-control": "no-storey" } })),
    ).toBe(true);
  });
});

describe("cacheFirst", () => {
  it("serves a hit without the network", async () => {
    const harnessResult = harness(offline);
    await (await harnessResult.storage.open("assets")).put(URL_A, new Response("cached"));
    const response = await harnessResult.run(
      cacheFirst({ cacheName: "assets" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("cached");
    expect(harnessResult.network.calls).toHaveLength(0);
  });

  it("fetches a miss and writes it back in the background", async () => {
    const harnessResult = harness(async () => new Response("fresh"));
    const response = await harnessResult.run(
      cacheFirst({ cacheName: "assets" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("fresh");
    await harnessResult.lifetime.settle();
    expect(await harnessResult.cached("assets", URL_A)).toBe("fresh");
  });

  it("writes back only what `cacheable` accepts", async () => {
    const harnessResult = harness(async () => new Response("", { status: 500 }));
    const response = await harnessResult.run(
      cacheFirst({ cacheName: "assets" })(new Request(URL_A)),
    );
    expect(response.status).toBe(500);
    expect(await harnessResult.lifetime.settle()).toHaveLength(0);

    const custom = harness(async () => new Response("", { status: 500 }));
    await custom.run(
      cacheFirst({ cacheName: "assets", cacheable: () => true })(new Request(URL_A)),
    );
    await custom.lifetime.settle();
    expect(await custom.cached("assets", URL_A)).toBe("");
  });

  it("passes matchOptions to the cache", async () => {
    const harnessResult = harness(offline);
    await (await harnessResult.storage.open("assets")).put(URL_A, new Response("cached"));
    const strategy = cacheFirst({ cacheName: "assets", matchOptions: { ignoreSearch: true } });
    const response = await harnessResult.run(strategy(new Request(`${URL_A}?v=2`)));
    expect(await response.text()).toBe("cached");
  });

  it("fails with FetchFailed when the miss cannot be fetched", async () => {
    const harnessResult = harness(offline);
    const error = await harnessResult.run(
      Effect.flip(cacheFirst({ cacheName: "assets" })(new Request(URL_A))),
    );
    expect(error).toBeInstanceOf(FetchFailed);
    expect(error).toMatchObject({ url: URL_A });
  });
});

/** A network that answers after `ms`, or rejects when its signal aborts. */
const slow = (ms: number) => (_request: Request, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => resolve(new Response("fresh")), ms);
    init?.signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(init.signal?.reason);
    });
  });

describe("networkFirst", () => {
  it("serves the network and writes it back", async () => {
    const harnessResult = harness(async () => new Response("fresh"));
    await (await harnessResult.storage.open("pages")).put(URL_A, new Response("stale"));
    const response = await harnessResult.run(
      networkFirst({ cacheName: "pages" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("fresh");
    await harnessResult.lifetime.settle();
    expect(await harnessResult.cached("pages", URL_A)).toBe("fresh");
  });

  it("falls back to the cache when the network fails", async () => {
    const harnessResult = harness(offline);
    await (await harnessResult.storage.open("pages")).put(URL_A, new Response("stale"));
    const response = await harnessResult.run(
      networkFirst({ cacheName: "pages" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("stale");
  });

  it("fails with the network's FetchFailed when the cache misses too", async () => {
    const harnessResult = harness(offline);
    const error = await harnessResult.run(
      Effect.flip(networkFirst({ cacheName: "pages" })(new Request(URL_A))),
    );
    expect(error).toBeInstanceOf(FetchFailed);
  });

  it("serves the cache once the timeout elapses, aborting the network", async () => {
    const harnessResult = harness(slow(5_000));
    await (await harnessResult.storage.open("pages")).put(URL_A, new Response("stale"));
    const strategy = networkFirst({ cacheName: "pages", timeout: "20 millis" });
    const response = await harnessResult.run(strategy(new Request(URL_A)));
    expect(await response.text()).toBe("stale");
    expect(
      Option.fromUndefinedOr(harnessResult.network.calls[0]).pipe(
        Option.flatMap((call) => call.init),
        Option.map((init) => init.signal?.aborted),
      ),
    ).toEqual(Option.some(true));
  });

  it("keeps waiting on the network when the timeout elapses on a miss", async () => {
    const harnessResult = harness(slow(60));
    const strategy = networkFirst({ cacheName: "pages", timeout: "10 millis" });
    const response = await harnessResult.run(strategy(new Request(URL_A)));
    expect(await response.text()).toBe("fresh");
  });

  it("serves the network when it beats the timeout", async () => {
    const harnessResult = harness(async () => new Response("fresh"));
    await (await harnessResult.storage.open("pages")).put(URL_A, new Response("stale"));
    const strategy = networkFirst({ cacheName: "pages", timeout: "1 second" });
    expect(await (await harnessResult.run(strategy(new Request(URL_A)))).text()).toBe("fresh");
  });

  it("fails fast when the network fails before the timeout on a miss", async () => {
    const harnessResult = harness(offline);
    const strategy = networkFirst({ cacheName: "pages", timeout: "1 minute" });
    const error = await harnessResult.run(Effect.flip(strategy(new Request(URL_A))));
    expect(error).toBeInstanceOf(FetchFailed);
  });
});

describe("staleWhileRevalidate", () => {
  it("serves the hit and revalidates it in the background", async () => {
    const harnessResult = harness(async () => new Response("v2"));
    await (await harnessResult.storage.open("avatars")).put(URL_A, new Response("v1"));
    const response = await harnessResult.run(
      staleWhileRevalidate({ cacheName: "avatars" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("v1");
    await harnessResult.lifetime.settle();
    expect(harnessResult.network.calls).toHaveLength(1);
    expect(await harnessResult.cached("avatars", URL_A)).toBe("v2");
  });

  it("fetches a miss", async () => {
    const harnessResult = harness(async () => new Response("v1"));
    const response = await harnessResult.run(
      staleWhileRevalidate({ cacheName: "avatars" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("v1");
    await harnessResult.lifetime.settle();
    expect(await harnessResult.cached("avatars", URL_A)).toBe("v1");
  });

  it("keeps the hit when revalidation fails, and never surfaces the failure", async () => {
    const harnessResult = harness(offline);
    await (await harnessResult.storage.open("avatars")).put(URL_A, new Response("v1"));
    const response = await harnessResult.run(
      staleWhileRevalidate({ cacheName: "avatars" })(new Request(URL_A)),
    );
    expect(await response.text()).toBe("v1");
    const [exit] = await harnessResult.lifetime.settle();
    expect(exit !== undefined && Exit.isFailure(exit)).toBe(true);
    expect(await harnessResult.cached("avatars", URL_A)).toBe("v1");
  });
});

describe("cacheOnly and networkOnly", () => {
  it("cacheOnly serves a hit and fails a miss with CacheMiss", async () => {
    const harnessResult = harness(offline);
    await (await harnessResult.storage.open("shell")).put(URL_A, new Response("shell"));
    const strategy = cacheOnly({ cacheName: "shell" });
    expect(await (await harnessResult.run(strategy(new Request(URL_A)))).text()).toBe("shell");
    const miss = await harnessResult.run(
      Effect.flip(strategy(new Request("https://example.com/b"))),
    );
    expect(miss).toMatchObject({
      _tag: "CacheMiss",
      cacheName: "shell",
      url: "https://example.com/b",
    });
  });

  it("networkOnly fetches and writes nothing", async () => {
    const harnessResult = harness(async () => new Response("live"));
    expect(await (await harnessResult.run(networkOnly(new Request(URL_A)))).text()).toBe("live");
    expect(await harnessResult.lifetime.settle()).toHaveLength(0);
    expect(await harnessResult.run(cacheNames)).toStrictEqual([]);
  });
});

describe("precache", () => {
  it("installs every URL, fetched past the HTTP cache", async () => {
    const harnessResult = harness(async (request) => new Response(request.url));
    await harnessResult.run(precache("shell-v1", [URL_A, new URL("https://example.com/b")]));
    expect(harnessResult.network.calls.map(({ request }) => request.cache)).toStrictEqual([
      "reload",
      "reload",
    ]);
    expect(await harnessResult.cached("shell-v1", URL_A)).toBe(URL_A);
    expect(await harnessResult.cached("shell-v1", "https://example.com/b")).toBe(
      "https://example.com/b",
    );
  });

  it("writes nothing when any URL is not a 200", async () => {
    const harnessResult = harness(async (request) =>
      request.url.endsWith("/b") ? new Response("", { status: 404 }) : new Response("ok"),
    );
    const error = await harnessResult.run(
      Effect.flip(precache("shell-v1", [URL_A, "https://example.com/b"])),
    );
    expect(error).toMatchObject({
      _tag: "PrecacheRejected",
      url: "https://example.com/b",
      status: 404,
    });
    expect(await harnessResult.run(cacheNames)).toStrictEqual([]);
  });

  it("writes nothing when any URL fails to fetch", async () => {
    const harnessResult = harness(offline);
    const error = await harnessResult.run(Effect.flip(precache("shell-v1", [URL_A])));
    expect(error).toBeInstanceOf(FetchFailed);
    expect(await harnessResult.run(cacheNames)).toStrictEqual([]);
  });
});

describe("route and isNavigationRequest", () => {
  it("builds a route from a predicate and a strategy", () => {
    const assets = route((request) => request.url.endsWith(".js"), networkOnly);
    expect(assets.match(new Request("https://example.com/app.js"))).toBe(true);
    expect(assets.handle).toBe(networkOnly);
  });

  it("recognises only navigations", () => {
    expect(isNavigationRequest(new Request(URL_A))).toBe(false);
    // The `Request` constructor rejects `mode: "navigate"`, so an own
    // property shadows the prototype's getter instead.
    const navigation = Object.defineProperty(new Request(URL_A), "mode", { value: "navigate" });
    expect(isNavigationRequest(navigation)).toBe(true);
  });
});

/** A fake `FetchEvent` that records what the listener did with it. */
const fakeFetchEvent = (url: string) => {
  const extended: Array<Promise<unknown>> = [];
  let response: Option.Option<PromiseLike<Response> | Response> = Option.none();
  const event: FetchEventLike = {
    request: new Request(url),
    respondWith: (answer) => {
      response = Option.some(answer);
    },
    waitUntil: (promise) => {
      extended.push(promise);
    },
  };
  return {
    event,
    extended,
    responded: () => Option.isSome(response),
    response: () => Promise.resolve(Option.getOrUndefined(response)),
  };
};

/** Sends `worker` a fetch event, as the browser would. */
const build = (worker: ServiceWorker, storage: CacheStorage, fetch: typeof globalThis.fetch) => {
  const self = new EventTarget();
  const services = Layer.merge(
    Layer.succeed(Caches, storage),
    Layer.succeed(FetchHttpClient.Fetch, fetch),
  );
  listen(self, worker, services);
  return (event: FetchEventLike): void => {
    self.dispatchEvent(Object.assign(new Event("fetch"), event));
  };
};

describe("onFetch", () => {
  it("answers through the first matching route", async () => {
    const network = stubFetch(async () => new Response("network"));
    const dispatch = build(
      make(
        onFetch([
          route(
            (request) => request.url.endsWith(".js"),
            () => Effect.succeed(new Response("first")),
          ),
          route(() => true, networkOnly),
        ]),
      ),
      memoryCacheStorage(),
      network.fetch,
    );
    const js = fakeFetchEvent("https://example.com/app.js");
    dispatch(js.event);
    expect(await (await js.response())?.text()).toBe("first");
    const page = fakeFetchEvent(URL_A);
    dispatch(page.event);
    expect(await (await page.response())?.text()).toBe("network");
  });

  it("leaves an unmatched request to the browser", () => {
    const dispatch = build(
      make(onFetch([route(() => false, networkOnly)])),
      memoryCacheStorage(),
      stubFetch(offline).fetch,
    );
    const fake = fakeFetchEvent(URL_A);
    dispatch(fake.event);
    expect(fake.responded()).toBe(false);
    expect(fake.extended).toHaveLength(0);
  });

  it("binds background writes to the event's waitUntil", async () => {
    const storage = memoryCacheStorage();
    const dispatch = build(
      make(onFetch([route(() => true, cacheFirst({ cacheName: "assets" }))])),
      storage,
      stubFetch(async () => new Response("fresh")).fetch,
    );
    const fake = fakeFetchEvent(URL_A);
    dispatch(fake.event);
    expect(await (await fake.response())?.text()).toBe("fresh");
    expect(fake.extended).toHaveLength(1);
    await Promise.all(fake.extended);
    expect(await (await (await storage.open("assets")).match(URL_A))?.text()).toBe("fresh");
  });

  it("rejects respondWith when the answer fails", async () => {
    const dispatch = build(
      make(onFetch([route(() => true, networkOnly)])),
      memoryCacheStorage(),
      stubFetch(offline).fetch,
    );
    const fake = fakeFetchEvent(URL_A);
    dispatch(fake.event);
    await expect(fake.response()).rejects.toMatchObject({ _tag: "FetchFailed", url: URL_A });
  });

  it("still answers when a route throws before returning its effect", async () => {
    const dispatch = build(
      make(
        onFetch([
          route(
            () => true,
            (): Effect.Effect<Response> => buggy(),
          ),
        ]),
      ),
      memoryCacheStorage(),
      stubFetch(offline).fetch,
    );
    const fake = fakeFetchEvent(URL_A);
    dispatch(fake.event);
    expect(fake.responded()).toBe(true);
    await expect(fake.response()).rejects.toThrow("handler bug");
  });
});

describe("a handler dispatched without a worker", () => {
  it("has no migration to wait for", async () => {
    const pending: Array<Promise<unknown>> = [];
    onEvent("contentdelete", () => Effect.succeed("ran")).dispatch(
      { waitUntil: (promise) => void pending.push(promise) },
      Effect.runPromise,
    );
    await expect(pending[0]).resolves.toBe("ran");
  });
});

describe("EventLifetime default", () => {
  it("runs background work detached and swallows its failure", async () => {
    // The work is detached, so the answer may come back before it runs: wait
    // for the work itself (bounded), never for a fixed interval.
    const answered = await Effect.runPromise(
      Effect.gen(function* () {
        const ran = yield* Deferred.make<void>();
        const lifetime = yield* EventLifetime;
        yield* lifetime.extend(
          Deferred.succeed(ran, undefined).pipe(Effect.andThen(Effect.fail("boom"))),
        );
        yield* Deferred.await(ran).pipe(Effect.timeout("1 second"));

        return "answered";
      }),
    );
    expect(answered).toBe("answered");
  });
});
