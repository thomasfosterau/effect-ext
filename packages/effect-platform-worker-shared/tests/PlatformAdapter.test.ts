import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";

/** An observer constructor refusing its options, as the platform's do. */
const refuse = (): never => {
  throw new TypeError("bad options");
};

const TABLE = { NotAllowedError: "NotAllowed", TypeError: "Invalid" } as const;

describe("PlatformAdapter", () => {
  it("reasonOf maps by name, structurally, with a fallback", () => {
    expect(
      PlatformAdapter.reasonOf(new DOMException("x", "NotAllowedError"), TABLE, "Failed"),
    ).toBe("NotAllowed");
    expect(PlatformAdapter.reasonOf({ name: "TypeError" }, TABLE, "Failed")).toBe("Invalid");
    expect(PlatformAdapter.reasonOf(new DOMException("x", "AbortError"), TABLE, "Failed")).toBe(
      "Failed",
    );
    expect(PlatformAdapter.reasonOf("boom", TABLE, "Failed")).toBe("Failed");
    expect(PlatformAdapter.reasonOf({ name: 1 }, TABLE, "Failed")).toBe("Failed");
  });

  it.effect("tryPlatform maps rejections and aborts the signal on interruption", () =>
    Effect.gen(function* () {
      const ok = yield* PlatformAdapter.tryPlatform(
        () => Promise.resolve(1),
        TABLE,
        "Failed",
        (reason) => reason,
      );
      expect(ok).toBe(1);
      const failed = yield* Effect.flip(
        PlatformAdapter.tryPlatform(
          () => Promise.reject(new TypeError("bad")),
          TABLE,
          "Failed",
          (reason, cause) => ({ reason, cause }),
        ),
      );
      expect(failed.reason).toBe("Invalid");
      expect(failed.cause).toBeInstanceOf(TypeError);

      const signals: Array<AbortSignal> = [];
      const fiber = yield* Effect.forkChild(
        PlatformAdapter.tryPlatform(
          (signal) => {
            signals.push(signal);
            return new Promise<never>(() => {});
          },
          TABLE,
          "Failed",
          (reason) => reason,
        ),
      );
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      expect(signals[0]?.aborted).toBe(true);
    }),
  );

  it.effect("watch emits the current value, then deduplicated changes", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      let value = 1;
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          Stream.take(
            PlatformAdapter.watch(target, ["a", "b"], () => value),
            3,
          ),
        ),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(new Event("a"));
      value = 2;
      target.dispatchEvent(new Event("b"));
      value = 3;
      target.dispatchEvent(new Event("a"));
      expect(yield* Fiber.join(fiber)).toEqual([1, 2, 3]);
    }),
  );

  it.effect("listen applies filter and cancellation inside the listener, and removes it", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          Stream.take(
            PlatformAdapter.listen<CustomEvent<number>>(target, "n", {
              filter: (event) => event.detail > 0,
              preventDefault: true,
              stopPropagation: true,
              capture: true,
              passive: false,
            }),
            2,
          ),
        ),
      );
      yield* Effect.yieldNow;
      const events = [0, 1, 2].map((detail) => new CustomEvent("n", { detail, cancelable: true }));
      events.forEach((event) => target.dispatchEvent(event));
      const taken = yield* Fiber.join(fiber);
      expect(taken.map((event) => event.detail)).toEqual([1, 2]);
      expect(events.map((event) => event.defaultPrevented)).toEqual([false, true, true]);
      // Removed: a later dispatch reaches no listener and is not cancelled.
      const late = new CustomEvent("n", { detail: 3, cancelable: true });
      target.dispatchEvent(late);
      expect(late.defaultPrevented).toBe(false);

      const plain = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(PlatformAdapter.listen(target, "plain"), 1)),
      );
      const next = yield* Effect.forkChild(PlatformAdapter.once(target, "plain"));
      yield* Effect.yieldNow;
      target.dispatchEvent(new Event("plain"));
      expect((yield* Fiber.join(plain)).length).toBe(1);
      expect((yield* Fiber.join(next)).type).toBe("plain");
    }),
  );

  it.effect("once takes the next matching event, and interruption removes the listener", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      const fiber = yield* Effect.forkChild(
        PlatformAdapter.once<CustomEvent<number>>(target, "n", {
          filter: (event) => event.detail === 2,
        }),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(new CustomEvent("n", { detail: 1 }));
      target.dispatchEvent(new CustomEvent("n", { detail: 2 }));
      expect((yield* Fiber.join(fiber)).detail).toBe(2);

      const waiting = yield* Effect.forkChild(
        PlatformAdapter.once(target, "x", { preventDefault: true }),
      );
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(waiting);
      const event = new Event("x", { cancelable: true });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }),
  );

  it.effect("observer delivers batches, disconnects on close, and fails on a refused start", () =>
    Effect.gen(function* () {
      const log: Array<string> = [];
      const batches = PlatformAdapter.observer<number, string>(
        (deliver) => {
          queueMicrotask(() => {
            deliver([1, 2]);
            deliver([3]);
          });
          return { disconnect: () => log.push("disconnect") };
        },
        () => "refused",
      );
      expect(yield* Stream.runCollect(Stream.take(batches, 2))).toEqual([[1, 2], [3]]);
      expect(log).toEqual(["disconnect"]);

      const refused = PlatformAdapter.observer<number, string>(refuse, (cause) =>
        cause instanceof TypeError ? "refused" : "other",
      );
      expect(yield* Effect.flip(Stream.runCollect(refused))).toBe("refused");
    }),
  );

  it("ambient reads a global as an Option, absorbing a throwing getter", () => {
    expect(Option.isSome(PlatformAdapter.ambient((global) => global.performance))).toBe(true);
    expect(PlatformAdapter.ambient(() => undefined)).toEqual(Option.none());
    expect(
      PlatformAdapter.ambient(() => {
        throw new DOMException("opaque", "SecurityError");
      }),
    ).toEqual(Option.none());
  });

  it.effect("signalOf aborts when its scope closes", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        Effect.scoped(
          Effect.map(PlatformAdapter.signalOf, (signal) => {
            expect(signal.aborted).toBe(false);
            return signal;
          }),
        ),
      );
      expect(Exit.isSuccess(exit) && exit.value.aborted).toBe(true);
    }),
  );
});
