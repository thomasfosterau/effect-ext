/**
 * What `DomObservers` promises, on `TestDomObservers` and on each browser's
 * observers. A `Stage` puts elements on the page and changes them: the
 * double's `Control` under Node, the real DOM in a browser.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { DomObservers } from "@thomasfosterau/effect-platform-browser";

/** One rendered size. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** How a contract case puts elements in view and changes them. */
export class Stage extends Context.Service<
  Stage,
  {
    /** A new element in view, of `size`. */
    readonly element: (size: Size) => Effect.Effect<DomObservers.NodeLike>;
    /** Renders `target` at `size`. */
    readonly resize: (target: DomObservers.NodeLike, size: Size) => Effect.Effect<void>;
    /** Appends a new child to `target`. */
    readonly append: (target: DomObservers.NodeLike) => Effect.Effect<void>;
  }
>()("contract/DomObservers/Stage") {}

const sizeOf = ({ contentRect }: DomObservers.Resize): Size => ({
  width: Math.round(contentRect.width),
  height: Math.round(contentRect.height),
});

/** Registers the `DomObservers` contract cases for `layer`. */
export const domObserversContract = (
  label: string,
  layer: Layer.Layer<DomObservers.DomObservers | Stage>,
): void => {
  describe(`DomObservers contract (${label})`, () => {
    it.live("resize emits the size on subscribe, then each new size", () =>
      Effect.gen(function* () {
        const stage = yield* Stage;
        const observers = yield* DomObservers.DomObservers;
        const target = yield* stage.element({ width: 100, height: 50 });
        const seen: Array<Size> = [];
        const fiber = yield* Effect.forkChild(
          observers.resize(target).pipe(
            Stream.map(sizeOf),
            Stream.tap((size) => Effect.sync(() => seen.push(size))),
            Stream.take(2),
            Stream.runCollect,
          ),
        );
        yield* Effect.repeat(
          Effect.sync(() => seen.length),
          {
            until: (count) => count > 0,
            schedule: Schedule.spaced("1 millis"),
          },
        ).pipe(Effect.timeout("2 seconds"));
        yield* stage.resize(target, { width: 200, height: 80 });
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          { width: 100, height: 50 },
          { width: 200, height: 80 },
        ]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("intersection emits an element in view as intersecting", () =>
      Effect.gen(function* () {
        const stage = yield* Stage;
        const observers = yield* DomObservers.DomObservers;
        const target = yield* stage.element({ width: 40, height: 40 });
        const first = yield* Stream.runHead(observers.intersection(target));
        expect(Option.map(first, ({ isIntersecting }) => isIntersecting)).toStrictEqual(
          Option.some(true),
        );
      }).pipe(Effect.provide(layer)),
    );

    it.live("mutation emits nothing on subscribe, then each batch of records", () =>
      Effect.gen(function* () {
        const stage = yield* Stage;
        const observers = yield* DomObservers.DomObservers;
        const target = yield* stage.element({ width: 10, height: 10 });
        const fiber = yield* Effect.forkChild(
          Stream.runHead(observers.mutation(target, { childList: true })),
        );
        yield* Effect.sleep("20 millis");
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* stage.append(target);
        const batch = yield* Fiber.join(fiber);
        expect(
          Option.map(batch, (records) =>
            records.map(({ type, addedNodes }) => ({ type, added: addedNodes.length })),
          ),
        ).toStrictEqual(Option.some([{ type: "childList", added: 1 }]));
      }).pipe(Effect.provide(layer)),
    );
  });
};
