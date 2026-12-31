/**
 * The ambient defaults, in a file of their own: a reference caches its
 * default on first read, so this file installs a fake service worker scope
 * first.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  fakeScopeConstructor,
  installGlobals,
} from "../../effect-platform-worker-shared/tests/globals.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as WorkerRunner from "effect/workers/WorkerRunner";
import {
  Caches,
  Clients,
  CookieSubscriptions,
  Lifecycle,
  NavigationPreload,
  Notifications,
  ServiceWorker,
  ServiceWorkerRunner,
} from "@thomasfosterau/effect-platform-service-worker";
import { clientsStub } from "./helpers.ts";

const shown: Array<string> = [];
const listened: Array<string> = [];
const skipped: Array<string> = [];

installGlobals({
  ServiceWorkerGlobalScope: fakeScopeConstructor(),
  clients: clientsStub([]),
  caches: Caches.memoryCacheStorage(),
  registration: {
    showNotification: async (title: string) => {
      shown.push(title);
    },
    getNotifications: async () => [],
    cookies: CookieSubscriptions.memoryCookieSubscriptions(),
    navigationPreload: {
      enable: async () => {},
      disable: async () => {},
      setHeaderValue: async () => {},
      getState: async () => ({ enabled: true }),
    },
  },
  addEventListener: (type: string) => {
    listened.push(type);
  },
  skipWaiting: async () => {
    skipped.push("skipWaiting");
  },
  removeEventListener: () => {},
});

describe("the ambient defaults", () => {
  it.effect("is self.clients", () =>
    Effect.gen(function* () {
      expect(yield* Clients.matchAll()).toEqual([]);
    }),
  );

  it.effect("is self.registration", () =>
    Effect.gen(function* () {
      expect(Option.isSome(yield* Notifications.Registration)).toBe(true);
      yield* Notifications.showNotification("hello");
      expect(shown).toEqual(["hello"]);
    }),
  );

  it.effect("is globalThis.caches", () =>
    Effect.gen(function* () {
      yield* Caches.openCache("v1");
      expect(yield* Caches.cacheNames).toEqual(["v1"]);
    }),
  );

  it.effect("is self.registration.navigationPreload", () =>
    Effect.gen(function* () {
      expect(yield* NavigationPreload.state).toEqual({ enabled: true, headerValue: "true" });
    }),
  );

  it.effect("is self.registration.cookies", () =>
    Effect.gen(function* () {
      yield* CookieSubscriptions.subscribe([{ url: "/" }]);
      expect(yield* CookieSubscriptions.subscriptions).toEqual([{ name: Option.none(), url: "/" }]);
    }),
  );

  it("registers every listener on globalThis before `run` returns", () => {
    listened.length = 0;
    ServiceWorker.run(
      ServiceWorker.make(Lifecycle.onInstall(Effect.void), Lifecycle.onActivate(Effect.void)),
    );
    ServiceWorker.run(ServiceWorker.make(Lifecycle.onInstall(Effect.void)), Layer.empty);
    expect(listened).toEqual(["install", "activate", "install"]);
  });

  it.effect("skips waiting through globalThis", () =>
    Effect.gen(function* () {
      yield* Lifecycle.skipWaiting;
      expect(skipped).toEqual(["skipWaiting"]);
    }),
  );

  it.effect("builds the runner over globalThis", () =>
    Effect.gen(function* () {
      const platform = yield* Effect.provide(
        Effect.service(WorkerRunner.WorkerRunnerPlatform),
        ServiceWorkerRunner.layer,
      );
      expect(Predicate.isFunction(platform.start)).toBe(true);
    }),
  );
});
