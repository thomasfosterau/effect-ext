/**
 * Unit tests for `Browser`'s `IdleDetection`, driven through
 * `BrowserTesting`'s `TestIdleDetection`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { IdleDetection } from "@thomasfosterau/effect-platform-browser";
import { observe, TestIdleDetection } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const run = <A, E>(
  effect: Effect.Effect<A, E, IdleDetection.IdleDetection | TestIdleDetection.Control>,
  options?: TestIdleDetection.Options,
) => Effect.provide(effect, TestIdleDetection.layer(options));

describe("IdleDetection.watch", () => {
  it.effect("emits the state now, then each change, and stops the detector when it ends", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestIdleDetection.Control;
          const seen = yield* observe(IdleDetection.watch({ threshold: "2 minutes" }), 3);
          const running = yield* control.running;
          yield* control.setUser("idle");
          yield* control.setUser("idle");
          yield* control.setScreen("locked");

          return {
            seen: yield* Fiber.join(seen),
            running,
            after: yield* control.running,
            thresholds: yield* control.thresholds,
          };
        }),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({
        seen: [
          { user: "active", screen: "unlocked" },
          { user: "idle", screen: "unlocked" },
          { user: "idle", screen: "locked" },
        ],
        running: 1,
        after: 0,
        thresholds: [120_000],
      });
    }),
  );

  it.effect("stops the detector when the stream is interrupted", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestIdleDetection.Control;
          const fiber = yield* observe(IdleDetection.watch({ threshold: 60_000 }), 2);
          const during = yield* control.running;
          yield* Fiber.interrupt(fiber);

          return { during, after: yield* control.running };
        }),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({ during: 1, after: 0 });
    }),
  );

  it.effect("fails InvalidRequest under a minute, before starting anything", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestIdleDetection.Control;
          const short = yield* Effect.flip(
            Stream.runDrain(IdleDetection.watch({ threshold: "59 seconds" })),
          );

          return { reason: short.reason, thresholds: yield* control.thresholds };
        }),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({ reason: "InvalidRequest", thresholds: [] });
    }),
  );

  it.effect("fails NotAllowed until the permission is granted", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestIdleDetection.Control;
          const refused = yield* Effect.flip(
            Stream.runDrain(IdleDetection.watch({ threshold: "1 minute" })),
          );
          yield* control.setPermission("granted");
          const first = yield* Stream.runHead(IdleDetection.watch({ threshold: "1 minute" }));

          return { reason: refused.reason, granted: first._tag };
        }),
      );
      expect(result).toStrictEqual({ reason: "NotAllowed", granted: "Some" });
    }),
  );

  it.effect("fails Unsupported without the API", () =>
    Effect.gen(function* () {
      const { idleDetection } = TestIdleDetection.make({ supported: false });
      expect(idleDetection.supported).toBe(false);
      const watched = yield* Effect.flip(
        Stream.runDrain(idleDetection.watch({ threshold: "1 minute" })),
      );
      const asked = yield* Effect.flip(idleDetection.requestPermission);
      expect([watched.reason, asked.reason]).toStrictEqual(["Unsupported", "Unsupported"]);
      expect(watched).toMatchObject({ _tag: "IdleError", message: "idle detection: Unsupported" });
    }),
  );
});

describe("IdleDetection.requestPermission", () => {
  it.effect("returns the user's answer, which becomes the permission", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const answer = yield* IdleDetection.requestPermission;
          const watched = yield* Effect.flip(
            Stream.runDrain(IdleDetection.watch({ threshold: "1 minute" })),
          );

          return { answer, watched: watched.reason };
        }),
        { answer: "denied" },
      );
      expect(result).toStrictEqual({ answer: "denied", watched: "NotAllowed" });
    }),
  );

  it.effect("maps a rejection without user activation to NotAllowed", () =>
    Effect.gen(function* () {
      const idle = IdleDetection.make(
        class extends EventTarget {
          static requestPermission = (): Promise<"granted" | "denied"> =>
            Promise.reject(new DOMException("Must be handling a user gesture", "NotAllowedError"));
          readonly userState = null;
          readonly screenState = null;
          start(): Promise<void> {
            return Promise.reject(new DOMException("odd", "UnknownError"));
          }
        },
      );
      const asked = yield* Effect.flip(idle.requestPermission);
      expect(asked.reason).toBe("NotAllowed");
      const started = yield* Effect.flip(Stream.runDrain(idle.watch({ threshold: "1 minute" })));
      expect(started.reason).toBe("Failed");
    }),
  );
});

describe("IdleDetection over the double's permission", () => {
  it.effect("keeps an answered permission, and asks again with the new answer once reset", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestIdleDetection.Control;
          const first = yield* IdleDetection.requestPermission;
          yield* control.setAnswer("denied");
          const kept = yield* IdleDetection.requestPermission;
          yield* control.setPermission("prompt");
          const asked = yield* IdleDetection.requestPermission;

          return { first, kept, asked };
        }),
      );
      expect(result).toStrictEqual({ first: "granted", kept: "granted", asked: "denied" });
    }),
  );
});

describe("IdleDetection over a detector that reports no state", () => {
  it.effect("reads a missing user or screen state as active and unlocked", () =>
    Effect.gen(function* () {
      const idle = IdleDetection.make(
        class extends EventTarget {
          static requestPermission = (): Promise<"granted" | "denied"> =>
            Promise.resolve("granted");
          readonly userState = null;
          readonly screenState = null;
          start(): Promise<void> {
            return Promise.resolve();
          }
        },
      );
      const first = yield* Stream.runHead(idle.watch({ threshold: "1 minute" })).pipe(
        Effect.scoped,
      );
      expect(first).toStrictEqual(Option.some({ user: "active", screen: "unlocked" }));
    }),
  );
});
