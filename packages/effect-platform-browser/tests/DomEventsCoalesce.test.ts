/**
 * Unit tests for `DomEvents`' buffering, frame coalescing, typed custom
 * events and pointer drags, over Node's own `EventTarget`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { DomEvents } from "@thomasfosterau/effect-platform-browser";
import { TestFrames } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const ping = DomEvents.customEvent("ping", Schema.Finite);

/** A pointer event: Node has no `PointerEvent`, so an `Event` carrying its fields. */
const pointer = (
  type: string,
  fields: { pointerId?: number; button?: number; x: number; y: number },
) =>
  Object.assign(new Event(type), {
    pointerId: fields.pointerId ?? 1,
    button: fields.button ?? 0,
    clientX: fields.x,
    clientY: fields.y,
  });

/** An element-like target that tracks pointer capture. */
class CaptureTarget extends EventTarget {
  captured: ReadonlyArray<number> = [];
  readonly log: Array<string> = [];
  setPointerCapture(id: number): void {
    this.captured = [...this.captured, id];
    this.log.push(`capture ${id}`);
  }
  releasePointerCapture(id: number): void {
    this.captured = this.captured.filter((captured) => captured !== id);
    this.log.push(`release ${id}`);
  }
  hasPointerCapture(id: number): boolean {
    return this.captured.includes(id);
  }
}

/** The finite number a test event carries, if it is a `CustomEvent` carrying one. */
const detailOf = (event: Event): Option.Option<number> =>
  event instanceof CustomEvent
    ? Schema.decodeUnknownOption(Schema.Finite)(event.detail)
    : Option.none();

describe("DomEvents buffering", () => {
  it.live("a sliding buffer keeps the latest events for a slow consumer", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      const stream = DomEvents.events(target, "n", { buffer: { sliding: 2 } });
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          stream.pipe(
            Stream.mapEffect((event) =>
              Effect.as(Effect.sleep(Duration.millis(10)), detailOf(event)),
            ),
            Stream.takeUntil((detail) => Option.contains(detail, 5)),
          ),
        ),
      );
      yield* Effect.sleep(Duration.millis(5));
      Array.forEach([1, 2, 3, 4, 5], (detail) =>
        target.dispatchEvent(new CustomEvent("n", { detail })),
      );
      const seen = yield* Fiber.join(fiber);
      expect(seen.length).toBeLessThan(5);
      expect(seen.at(-1)).toEqual(Option.some(5));
    }),
  );

  it.effect("perFrame delivers at most the latest element per frame, then ends", () =>
    Effect.gen(function* () {
      const control = yield* TestFrames.Control;
      const target = new EventTarget();
      const source = Stream.take(DomEvents.custom(target, ping), 4);
      const fiber = yield* Effect.forkChild(Stream.runCollect(DomEvents.perFrame(source)));
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* DomEvents.dispatch(target, ping, 1);
      yield* DomEvents.dispatch(target, ping, 2);
      yield* DomEvents.dispatch(target, ping, 3);
      yield* control.frame();
      yield* DomEvents.dispatch(target, ping, 4);
      yield* control.frame();
      expect(yield* Fiber.join(fiber)).toEqual([3, 4]);
    }).pipe(Effect.provide(TestFrames.layer())),
  );

  it.effect("perFrame passes the source's failure through", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runCollect(DomEvents.perFrame(Stream.fail("boom"))));
      expect(error).toBe("boom");
    }).pipe(Effect.provide(TestFrames.layer())),
  );
});

describe("DomEvents custom events", () => {
  it.effect("dispatch encodes and custom decodes, dropping undecodable details", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      const raw: Array<Option.Option<number>> = [];
      target.addEventListener("ping", (event) => raw.push(detailOf(event)));
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(DomEvents.custom(target, ping), 2)),
      );
      yield* Effect.yieldNow;
      expect(yield* DomEvents.dispatch(target, ping, 1, { cancelable: true })).toBe(true);
      target.dispatchEvent(new CustomEvent("ping", { detail: "not a number" }));
      target.dispatchEvent(new Event("ping"));
      yield* DomEvents.dispatch(target, ping, 2);
      expect(yield* Fiber.join(fiber)).toEqual([1, 2]);
      expect(raw[0]).toEqual(Option.some(1));
    }),
  );

  it.effect("dispatch dies where there is no CustomEvent", () =>
    Effect.gen(function* () {
      const saved = globalThis.CustomEvent;
      Reflect.deleteProperty(globalThis, "CustomEvent");
      const exit = yield* Effect.exit(DomEvents.dispatch(new EventTarget(), ping, 1));
      globalThis.CustomEvent = saved;
      expect(exit._tag).toBe("Failure");
    }),
  );

  it.effect("dispatch fails with the schema error before dispatching", () =>
    Effect.gen(function* () {
      const target = new EventTarget();
      let fired = false;
      target.addEventListener("ping", () => {
        fired = true;
      });
      const error = yield* Effect.flip(DomEvents.dispatch(target, ping, Number.NaN));
      expect(error._tag).toBe("SchemaError");
      expect(fired).toBe(false);
    }),
  );
});

describe("DomEvents.drags", () => {
  it.effect("one inner stream per press, under pointer capture, ending on pointerup", () =>
    Effect.gen(function* () {
      const target = new CaptureTarget();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          DomEvents.drags(target).pipe(
            Stream.take(2),
            Stream.mapEffect((gesture) =>
              Stream.runCollect(Stream.map(gesture, ({ dx, dy }) => [dx, dy])),
            ),
          ),
        ),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { button: 2, x: 0, y: 0 }));
      target.dispatchEvent(pointer("pointerdown", { x: 10, y: 10 }));
      target.dispatchEvent(pointer("pointerdown", { x: 10, y: 10 }));
      target.dispatchEvent(pointer("pointermove", { x: 15, y: 12 }));
      target.dispatchEvent(pointer("pointermove", { pointerId: 9, x: 99, y: 99 }));
      target.dispatchEvent(pointer("pointerup", { x: 15, y: 12 }));
      target.dispatchEvent(pointer("pointerup", { pointerId: 9, x: 0, y: 0 }));
      target.dispatchEvent(pointer("pointerdown", { x: 0, y: 0 }));
      target.dispatchEvent(pointer("pointercancel", { x: 0, y: 0 }));
      const gestures = yield* Fiber.join(fiber);
      expect(gestures).toEqual([
        [
          [0, 0],
          [5, 2],
        ],
        [[0, 0]],
      ]);
      expect(target.log).toEqual(["capture 1", "capture 1"]);
    }),
  );

  it.effect("ending a gesture early releases the capture, as does closing the outer stream", () =>
    Effect.gen(function* () {
      const target = new CaptureTarget();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          DomEvents.drags(target).pipe(
            Stream.take(1),
            Stream.mapEffect((gesture) => Stream.runCollect(Stream.take(gesture, 1))),
          ),
        ),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { x: 1, y: 1 }));
      yield* Fiber.join(fiber);
      expect(target.log).toEqual(["capture 1", "release 1"]);

      const outer = yield* Effect.forkChild(
        Stream.runDrain(DomEvents.drags(target, { button: 1 })),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { pointerId: 2, button: 1, x: 1, y: 1 }));
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(outer);
      expect(target.captured).toEqual([]);
      expect(target.log.at(-1)).toBe("release 2");
    }),
  );

  it.effect("a gesture that ended before its consumer reached it leaves the next one alone", () =>
    Effect.gen(function* () {
      const target = new CaptureTarget();
      const gate = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          DomEvents.drags(target).pipe(
            Stream.take(2),
            Stream.mapEffect((gesture) =>
              Effect.andThen(Deferred.await(gate), Stream.runCollect(Stream.take(gesture, 1))),
            ),
          ),
        ),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { x: 1, y: 1 }));
      target.dispatchEvent(pointer("pointerup", { x: 1, y: 1 }));
      target.dispatchEvent(pointer("pointerdown", { x: 5, y: 5 }));
      yield* Effect.replicateEffect(Effect.yieldNow, 5, { discard: true });
      yield* Deferred.succeed(gate, undefined);
      expect(yield* Fiber.join(fiber)).toHaveLength(2);
      expect(target.log).toEqual(["capture 1", "capture 1", "release 1"]);
    }),
  );

  it.effect("drops the rest of a gesture whose consumer stopped early", () =>
    Effect.gen(function* () {
      const target = new CaptureTarget();
      const points: Array<number> = [];
      const fiber = yield* Effect.forkChild(
        Stream.runForEach(DomEvents.drags(target), (gesture) =>
          Stream.runForEach(Stream.take(gesture, 1), ({ x: xValue }) =>
            Effect.sync(() => points.push(xValue)),
          ),
        ),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { x: 1, y: 1 }));
      yield* Effect.replicateEffect(Effect.yieldNow, 5, { discard: true });
      target.dispatchEvent(pointer("pointermove", { x: 2, y: 2 }));
      target.dispatchEvent(pointer("pointerup", { x: 2, y: 2 }));
      yield* Effect.replicateEffect(Effect.yieldNow, 5, { discard: true });
      yield* Fiber.interrupt(fiber);
      expect(points).toEqual([1]);
      expect(target.log).toEqual(["capture 1", "release 1"]);
    }),
  );

  it.effect("does not release a capture the browser already took back", () =>
    Effect.gen(function* () {
      const target = new CaptureTarget();
      const early = yield* Effect.forkChild(
        Stream.runCollect(
          DomEvents.drags(target).pipe(
            Stream.take(1),
            Stream.mapEffect((gesture) => Stream.runCollect(Stream.take(gesture, 2))),
          ),
        ),
      );
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { x: 1, y: 1 }));
      target.captured = [];
      target.dispatchEvent(pointer("pointermove", { x: 2, y: 2 }));
      yield* Fiber.join(early);
      const outer = yield* Effect.forkChild(Stream.runDrain(DomEvents.drags(target)));
      yield* Effect.yieldNow;
      target.dispatchEvent(pointer("pointerdown", { pointerId: 3, x: 1, y: 1 }));
      target.captured = [];
      yield* Fiber.interrupt(outer);
      expect(target.log).toEqual(["capture 1", "capture 3"]);
    }),
  );
});
