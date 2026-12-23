/**
 * The ambient defaults, in a file of their own: a reference caches its
 * default on first read, so this file installs a fake worker scope before
 * anything reads it.
 */
import { describe, expect, it } from "@effect/vitest";
import { fakeScopeConstructor, installGlobals } from "./globals.ts";
import * as Effect from "effect/Effect";
import * as Caches from "@thomasfosterau/effect-platform-worker-shared/Caches";

import * as Stream from "effect/Stream";

import * as ComputePressure from "@thomasfosterau/effect-platform-worker-shared/ComputePressure";
import * as Reporting from "@thomasfosterau/effect-platform-worker-shared/Reporting";
import * as Serial from "@thomasfosterau/effect-platform-worker-shared/Serial";
import * as Hid from "@thomasfosterau/effect-platform-worker-shared/Hid";
import * as Sensors from "@thomasfosterau/effect-platform-worker-shared/Sensors";
import * as Usb from "@thomasfosterau/effect-platform-worker-shared/Usb";
import * as AppBadge from "@thomasfosterau/effect-platform-worker-shared/AppBadge";
import * as WorkerScope from "@thomasfosterau/effect-platform-worker-shared/WorkerScope";

/** Records each badge call; its methods read `this`, as the platform's do. */
class FakeNavigator {
  readonly badge: Array<number | "dot" | "clear"> = [];
  setAppBadge(contents?: number) {
    this.badge.push(contents ?? "dot");
    return Promise.resolve();
  }
  clearAppBadge() {
    this.badge.push("clear");
    return Promise.resolve();
  }
  readonly serial = Object.assign(new EventTarget(), { getPorts: () => Promise.resolve([]) });
  readonly usb = Object.assign(new EventTarget(), { getDevices: () => Promise.resolve([]) });
  readonly hid = Object.assign(new EventTarget(), { getDevices: () => Promise.resolve([]) });
}
const navigator = new FakeNavigator();

installGlobals({
  WorkerGlobalScope: fakeScopeConstructor(),
  location: { href: "https://example.com/ambient.js" },
  isSecureContext: true,
  crossOriginIsolated: false,
  navigator,
  caches: Caches.memoryCacheStorage(),

  Gyroscope: EventTarget,

  ReportingObserver: function ReportingObserver() {},
  PressureObserver: undefined,
});

describe("WorkerScope's ambient default", () => {
  it.effect("is globalThis inside a worker", () =>
    Effect.gen(function* () {
      expect(WorkerScope.isInstanceOfGlobal(globalThis, "WorkerGlobalScope")).toBe(true);
      expect((yield* WorkerScope.location).pathname).toBe("/ambient.js");
    }),
  );
});

describe("Caches' ambient default", () => {
  it.effect("is the global Cache Storage", () =>
    Effect.gen(function* () {
      yield* Caches.openCache("v1");
      expect(yield* Caches.cacheNames).toEqual(["v1"]);
    }),
  );
});

describe("the ambient observers", () => {
  it.effect("are the globals, each supported where there is one", () =>
    Effect.gen(function* () {
      expect({
        reporting: (yield* Reporting.Reporting).supported,
        pressure: (yield* ComputePressure.ComputePressure).supported,
      }).toStrictEqual({ reporting: true, pressure: false });
    }),
  );
});

describe("AppBadge's ambient default", () => {
  it.effect("is the navigator's Badging API, called as a method", () =>
    Effect.gen(function* () {
      yield* AppBadge.set(2);
      yield* AppBadge.clear;
      expect(navigator.badge).toEqual([2, "clear"]);
      expect(yield* Serial.ports).toEqual([]);
      expect(yield* Usb.devices).toEqual([]);
      expect(yield* Hid.devices).toEqual([]);
      const missing = yield* Effect.flip(Stream.runDrain(Sensors.readings("Accelerometer")));
      expect(missing.reason).toBe("Unsupported");
      expect(yield* Sensors.Sensors.useSync(({ supported }) => supported("Gyroscope"))).toBe(true);
    }),
  );
});
