// @vitest-environment happy-dom
/**
 * The live `PageLifecycle` and `StorageEvents` over a window, in a file of
 * their own: `StorageEvents` is a reference, which caches its default on
 * first read, so that read must happen inside the window.
 */
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { PageLifecycle, StorageEvents } from "@thomasfosterau/effect-platform-browser";

const write = (storageArea: Storage) =>
  window.dispatchEvent(
    new StorageEvent("storage", { storageArea, key: storageArea === localStorage ? "l" : "s" }),
  );

it.effect("StorageEvents follows the window's own storage areas", () =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Stream.runHead(StorageEvents.changes("session")), {
      startImmediately: true,
    });
    yield* Effect.yieldNow;
    write(localStorage);
    write(sessionStorage);
    expect(yield* Fiber.join(fiber)).toMatchObject(Option.some({ key: Option.some("s") }));
  }),
);

it.effect("PageLifecycle.layer listens to the window", () =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Stream.runHead(PageLifecycle.events), {
      startImmediately: true,
    });
    yield* Effect.yieldNow;
    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    expect(yield* Fiber.join(fiber)).toStrictEqual(
      Option.some(PageLifecycle.LifecycleEvent.Hidden({ persisted: true })),
    );
  }).pipe(Effect.provide(PageLifecycle.layer)),
);
