import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Caches,
  cacheNames,
  deleteCachesExcept,
  memoryCacheStorage,
  openCache,
} from "@thomasfosterau/effect-platform-service-worker/Caches";
import { onMessage, onPush } from "@thomasfosterau/effect-platform-service-worker/Events";
import { onFetch, route } from "@thomasfosterau/effect-platform-service-worker/Fetch";
import {
  LifecycleScope,
  migrate,
  NotAServiceWorker,
  onActivate,
  onInstall,
  skipWaiting,
} from "@thomasfosterau/effect-platform-service-worker/Lifecycle";
import { listen, make, run } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { domError, serving } from "./helpers.ts";

class Version extends Context.Service<Version, { readonly name: string }>()("tests/Version") {}

/** What each event settled as. */
const statuses = (outcomes: ReadonlyArray<PromiseSettledResult<unknown>>) =>
  outcomes.map((outcome) => outcome.status);

describe("listen", () => {
  it.live("extends the event before an asynchronous layer is built, and builds it once", () =>
    Effect.gen(function* () {
      const builds: Array<string> = [];
      const installed: Array<string> = [];
      const record = Version.use(({ name }) => Effect.sync(() => installed.push(name)));
      const worker = serving(
        make(onInstall(record), onInstall(record), onActivate(record)),
        Layer.effect(Version)(
          Effect.sync(() => {
            builds.push("built");
            return { name: "v3" };
          }).pipe(Effect.delay("10 millis")),
        ),
      );
      worker.dispatch("install");
      expect(worker.pending).toHaveLength(2);
      expect(installed).toEqual([]);
      yield* worker.settled;
      worker.dispatch("activate");
      yield* worker.settled;
      expect(installed).toEqual(["v3", "v3", "v3"]);
      expect(builds).toEqual(["built"]);
    }),
  );

  it.effect("fails the event when the layer fails, and builds it again for the next", () =>
    Effect.gen(function* () {
      const released: Array<string> = [];
      const attempts: Array<number> = [];
      const flaky = Layer.effect(Version)(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Effect.sync(() => released.push("released")));
          attempts.push(attempts.length);
          return attempts.length === 1 ? yield* Effect.fail("no database") : { name: "v3" };
        }),
      );
      const worker = serving(make(onInstall(Effect.asVoid(Version))), flaky);
      worker.dispatch("install");
      expect(statuses(yield* worker.settled)).toEqual(["rejected"]);
      expect(released).toEqual(["released"]);
      worker.dispatch("install");
      expect(statuses(yield* worker.settled)).toEqual(["rejected", "fulfilled"]);
    }),
  );

  it.effect("needs no layer without services, and ignores an event it cannot extend", () =>
    Effect.gen(function* () {
      const self = new EventTarget();
      const ran: Array<string> = [];
      listen(self, make(onInstall(Effect.sync(() => ran.push("install")))));
      self.dispatchEvent(new Event("install"));
      const pending: Array<Promise<unknown>> = [];
      self.dispatchEvent(
        Object.assign(new Event("install"), {
          waitUntil: (promise: Promise<unknown>) => {
            pending.push(promise);
          },
        }),
      );
      yield* Effect.tryPromise({ try: () => Promise.all(pending), catch: String });
      expect(ran).toEqual(["install"]);
    }),
  );
});

describe("run", () => {
  it("throws outside a service worker", () => {
    expect(() => run(make())).toThrow(NotAServiceWorker);
    expect(() => run(make())).toThrow("not running in a service worker");
  });
});

describe("onInstall", () => {
  it.effect("rejects waitUntil on a failure or a defect, so the version is discarded", () =>
    Effect.gen(function* () {
      const worker = serving(
        make(
          onInstall(Effect.fail("offline")),
          onInstall(Effect.die("bug")),
          onInstall(Effect.void),
        ),
        Layer.empty,
      );
      worker.dispatch("install");
      expect(statuses(yield* worker.settled)).toEqual(["rejected", "rejected", "fulfilled"]);
      expect(worker.logs.filter((log) => log.includes("install failed"))).toHaveLength(2);
    }),
  );
});

describe("skipWaiting", () => {
  it.effect("calls the worker's own, and fails outside one", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const scope = {
        skipWaiting: async () => {
          calls.push("skipWaiting");
        },
      };
      yield* skipWaiting.pipe(Effect.provideService(LifecycleScope, Option.some(scope)));
      expect(calls).toEqual(["skipWaiting"]);
      const outside = yield* Effect.flip(
        // The default under Node, where nothing is a service worker.
        skipWaiting,
      );
      expect(outside._tag).toBe("NotAServiceWorker");
      const rejected = yield* Effect.exit(
        skipWaiting.pipe(
          Effect.provideService(
            LifecycleScope,
            Option.some({ skipWaiting: () => Promise.reject(domError("UnknownError")) }),
          ),
        ),
      );
      expect(rejected._tag).toBe("Failure");
    }),
  );
});

/** A `fetch` that answers everything from the network. */
const network: typeof fetch = () => Promise.resolve(new Response("network"));

/**
 * A worker whose migration is `effect`, over `storage`, and which records
 * the events it handled: a new one stands for a new start of the worker.
 */
const migrating = (storage: CacheStorage, effect: Effect.Effect<unknown, string>) => {
  const handled: Array<string> = [];
  const worker = serving(
    make(
      onActivate(Effect.ignore(deleteCachesExcept(["shell"]))),
      migrate(
        "db-v3",
        Effect.andThen(
          effect,
          Effect.sync(() => handled.push("migrated")),
        ),
      ),
      onPush(Schema.Unknown, () => Effect.sync(() => handled.push("push"))),
      onMessage(Schema.Unknown, () => Effect.sync(() => handled.push("message"))),
      onFetch([
        route(
          () => true,
          () => Effect.succeed(new Response("route")),
        ),
      ]),
    ),
    Layer.merge(Layer.succeed(Caches, storage), Layer.succeed(FetchHttpClient.Fetch, network)),
  );
  const fetched = Effect.tryPromise({
    try: () =>
      new Promise<Response>((resolve) => {
        worker.dispatch("fetch", {
          request: new Request("https://example.com/"),
          respondWith: resolve,
        });
      }).then((response) => response.text()),
    catch: String,
  });
  return { ...worker, handled, fetched };
};

describe("migrate", () => {
  it.effect("runs at activate, before anything waiting on it, and once per id", () =>
    Effect.gen(function* () {
      const storage = memoryCacheStorage();
      const first = migrating(storage, Effect.yieldNow);
      first.dispatch("activate");
      first.dispatch("push", { data: null });
      yield* first.settled;
      expect(first.handled).toEqual(["migrated", "push"]);

      const restarted = migrating(storage, Effect.void);
      restarted.dispatch("push", { data: null });
      yield* restarted.settled;
      expect(restarted.handled).toEqual(["push"]);
    }),
  );

  it.effect("runs before the first event when activate never finished it", () =>
    Effect.gen(function* () {
      const worker = migrating(memoryCacheStorage(), Effect.void);
      expect(yield* worker.fetched).toBe("route");
      expect(worker.handled).toEqual(["migrated"]);
    }),
  );

  it.effect("never runs for a message, which can reach a worker still waiting", () =>
    Effect.gen(function* () {
      const worker = migrating(memoryCacheStorage(), Effect.void);
      worker.dispatch("message", { data: "SKIP_WAITING" });
      yield* worker.settled;
      expect(worker.handled).toEqual(["message"]);
    }),
  );

  it.effect("while it fails, answers fetch from the network, fails the rest, and retries", () =>
    Effect.gen(function* () {
      let broken = true;
      const worker = migrating(
        memoryCacheStorage(),
        Effect.suspend(() => (broken ? Effect.fail("blocked") : Effect.void)),
      );
      expect(yield* worker.fetched).toBe("network");
      worker.dispatch("push", { data: null });
      const [pushed] = yield* worker.settled;
      expect(pushed).toMatchObject({
        status: "rejected",
        reason: {
          _tag: "MigrationFailed",
          message: "service-worker: migration db-v3 failed",
          cause: "blocked",
        },
      });
      expect(worker.logs.some((log) => log.includes("migration failed"))).toBe(true);
      broken = false;
      expect(yield* worker.fetched).toBe("route");
      expect(worker.handled).toEqual(["migrated"]);
    }),
  );

  it.effect("keeps its record through the activate-time cache sweep", () =>
    Effect.gen(function* () {
      const storage = memoryCacheStorage();
      const worker = migrating(storage, Effect.void);
      worker.dispatch("activate");
      yield* worker.settled;
      const left = yield* Effect.gen(function* () {
        yield* openCache("old");
        yield* deleteCachesExcept([]);
        return yield* cacheNames;
      }).pipe(Effect.provideService(Caches, storage));
      expect(left).toHaveLength(1);
    }),
  );
});
