/**
 * What `Broadcast` promises, on `TestBroadcast` and on each browser's
 * `BroadcastChannel`: delivery to every other channel of the name, never to
 * the sender or another name, in posting order.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Broadcast } from "@thomasfosterau/effect-platform-browser";

let counter = 0;
/** A channel name no other case uses: a browser's channels span the origin. */
const fresh = (label: string): string => `contract-${label}-${String(++counter)}`;

/** Registers the `Broadcast` contract cases for `layer`. */
export const broadcastContract = (label: string, layer: Layer.Layer<Broadcast.Broadcast>): void => {
  describe(`Broadcast contract (${label})`, () => {
    it.live("delivers to the other channels of the name, in order, and never echoes", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const broadcast = yield* Broadcast.Broadcast;
          expect(broadcast.supported).toBe(true);
          const name = fresh("raw");
          const sender = yield* broadcast.open(name);
          const receiver = yield* broadcast.open(name);
          const elsewhere = yield* broadcast.open(fresh("elsewhere"));
          const own = yield* sender.subscribe;
          const inbox = yield* receiver.subscribe;
          const other = yield* elsewhere.subscribe;
          const received = yield* Effect.forkChild(Stream.runCollect(Stream.take(inbox, 3)));
          yield* sender.post({ n: 1 });
          yield* sender.post({ n: 2 });
          yield* sender.post({ n: 3 });
          expect(yield* Fiber.join(received)).toStrictEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
          // The last delivery has landed, so an echo or a stray would have too.
          const strays = yield* Effect.forkChild(
            Stream.runCollect(Stream.merge(own, other).pipe(Stream.take(1))),
          );
          yield* Effect.sleep("20 millis");
          expect(strays.pollUnsafe()).toBeUndefined();
          yield* Fiber.interrupt(strays);
        }),
      ).pipe(Effect.provide(layer)),
    );

    it.live("a typed channel encodes, decodes and drops what does not decode", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const broadcast = yield* Broadcast.Broadcast;
          const name = fresh("typed");
          const raw = yield* broadcast.open(name);
          const typed = yield* Broadcast.channel(name, Schema.FiniteFromString);
          const inbox = yield* typed.subscribe;
          const received = yield* Effect.forkChild(Stream.runCollect(Stream.take(inbox, 2)));
          yield* raw.post("1.5");
          yield* raw.post({ not: "a number" });
          yield* raw.post("2");
          expect(yield* Fiber.join(received)).toStrictEqual([1.5, 2]);
        }),
      ).pipe(Effect.provide(layer)),
    );
  });
};
