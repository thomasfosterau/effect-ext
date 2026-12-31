/**
 * What a real browser does with the lifecycle handlers: whether a version
 * becomes active when its install fails or is cut short, and what happens
 * to activation work it stops. Stopping the worker needs the DevTools
 * protocol, so those cases run in Chromium only.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
// Types `cdp()` as Playwright's session.

import { cdp, server } from "vite-plus/test/browser";

const chromium = server.browser === "chromium";

const attempt = <A>(call: () => Promise<A>) => Effect.tryPromise({ try: call, catch: String });

const script = (kind: string) => {
  const url = new URL("./lifecycle.worker.ts", import.meta.url);
  url.search = `?case=${kind}`;
  return url;
};

/** Registers the worker for `kind` in a scope of its own, unregistered after. */
const register = (kind: string) =>
  Effect.acquireRelease(
    attempt(() =>
      navigator.serviceWorker.register(script(kind), {
        type: "module",
        scope: new URL(`./${kind}/`, script(kind)).pathname,
      }),
    ),
    (registration) => Effect.ignore(attempt(() => registration.unregister())),
  );

/** How a version ended up: `active`, or `discarded` when its install failed. */
const outcome = (registration: ServiceWorkerRegistration) =>
  Effect.suspend(() => {
    if (registration.active?.state === "activated") return Effect.succeed("active");
    return registration.installing === null &&
      registration.waiting === null &&
      registration.active === null
      ? Effect.succeed("discarded")
      : Effect.fail("undecided");
  }).pipe(eventually);

/** Retries until it succeeds: the browser reports none of this as a promise. */
const eventually = <A>(effect: Effect.Effect<A, string>) =>
  Effect.retry(effect, { schedule: Schedule.spaced("50 millis"), times: 200 });

/** What the worker for `kind` noted, sorted, as concurrent notes have no order. */
const notes = (kind: string) =>
  attempt(async () => {
    const requests = await (await caches.open(`log-${kind}`)).keys();
    return Array.map(requests, (request) =>
      decodeURIComponent(new URL(request.url).search.slice(1)),
    ).toSorted();
  });

const noted = (kind: string, entry: string) =>
  eventually(
    Effect.flatMap(notes(kind), (entries) =>
      Array.contains(entries, entry) ? Effect.void : Effect.fail(`no ${entry}`),
    ),
  );

interface DevToolsSession {
  send(method: string): Promise<void>;
}

/** Vitest types its session as an empty interface; Playwright's has `send`. */
const isDevToolsSession = (session: unknown): session is DevToolsSession =>
  Predicate.hasProperty(session, "send") && Predicate.isFunction(session.send);

const devTools = (method: string) =>
  Effect.suspend(() => {
    const session = cdp();
    return isDevToolsSession(session)
      ? attempt(() => session.send(method))
      : Effect.fail("no DevTools session");
  });

/** Stops the worker once it has noted `entry`, as the browser may at any time. */
const stopAfter = (kind: string, entry: string) =>
  Effect.gen(function* () {
    yield* noted(kind, entry);
    yield* devTools("ServiceWorker.enable");
    yield* devTools("ServiceWorker.stopAllWorkers");
  });

/** Navigates a frame inside the worker's scope, and reads the answer. */
const navigate = (kind: string, page = "answer") =>
  Effect.acquireUseRelease(
    Effect.sync(() => document.createElement("iframe")),
    (frame) =>
      attempt(
        () =>
          new Promise<string>((resolve) => {
            frame.addEventListener("load", () => {
              resolve(frame.contentDocument?.body.textContent ?? "");
            });
            frame.src = new URL(`./${kind}/${page}`, script(kind)).pathname;
            document.body.append(frame);
          }),
      ),
    (frame) => Effect.sync(() => frame.remove()),
  );

/** The version is discarded, and its install effect noted nothing. */
const discards = (kind: string) =>
  Effect.gen(function* () {
    const ended = yield* outcome(yield* register(kind));

    return { ended, notes: yield* notes(kind) };
  });

describe("onInstall", () => {
  it.live("installs with services from an asynchronous layer", () =>
    Effect.gen(function* () {
      expect(yield* outcome(yield* register("succeeds"))).toBe("active");
      expect(yield* notes("succeeds")).toEqual(["installed"]);
    }),
  );

  it.live("discards the version when the effect fails", () =>
    Effect.gen(function* () {
      expect(yield* discards("fails")).toEqual({ ended: "discarded", notes: [] });
    }),
  );

  it.live("discards the version when the layer fails", () =>
    Effect.gen(function* () {
      expect(yield* discards("layer-fails")).toEqual({ ended: "discarded", notes: [] });
    }),
  );
});

describe("staticRoutes", () => {
  it.live("installs, and leaves other requests to the worker", () =>
    Effect.gen(function* () {
      expect(yield* outcome(yield* register("static-routes"))).toBe("active");
      expect(yield* navigate("static-routes")).toBe("from the worker");
    }),
  );

  it.live("sends a request around the worker, where the browser has them", ({ skip }) =>
    Effect.gen(function* () {
      if (!chromium) skip("only Chromium is known to route statically");
      expect(yield* outcome(yield* register("static-routes"))).toBe("active");
      expect(yield* navigate("static-routes", "answer-direct")).not.toBe("from the worker");
    }),
  );
});

describe.skipIf(!chromium)("a worker stopped midway", () => {
  it.live("installs again from the beginning", () =>
    Effect.gen(function* () {
      const kind = "slow-install";
      const stopped = yield* register(kind);
      yield* stopAfter(kind, "install started");
      expect(yield* outcome(stopped)).toBe("discarded");
      expect(yield* outcome(yield* register(kind))).toBe("active");
      expect(yield* notes(kind)).toEqual([
        "install finished",
        "install started",
        "install started",
      ]);
    }),
  );

  it.live("never finishes onActivate", () =>
    Effect.gen(function* () {
      const kind = "slow-activate";
      const registration = yield* register(kind);
      yield* stopAfter(kind, "activate started");
      expect(yield* outcome(registration)).toBe("active");
      expect(yield* navigate(kind)).toBe("from the worker");
      expect(yield* notes(kind)).toEqual(["activate started", "fetch"]);
    }),
  );

  it.live("finishes migrate before it answers a fetch", () =>
    Effect.gen(function* () {
      const kind = "slow-migrate";
      const registration = yield* register(kind);
      yield* stopAfter(kind, "migrate started");
      expect(yield* outcome(registration)).toBe("active");
      expect(yield* navigate(kind)).toBe("from the worker");
      expect(yield* notes(kind)).toEqual([
        "fetch",
        "migrate finished",
        "migrate started",
        "migrate started",
      ]);
    }),
  );
});
