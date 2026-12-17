/**
 * What `CookieStore` promises, on `TestCookieStore` and on each browser's
 * own cookies (the Cookie Store API where it has one, else `document.cookie`).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { CookieStore } from "@thomasfosterau/effect-platform-worker-shared";

/** Unique to this run, so cases never meet a previous run's leftovers. */
const run = crypto.randomUUID().slice(0, 8);
let counter = 0;
const fresh = (): string => `contract_${run}_${(counter += 1)}`;

const valueOf = (cookie: Option.Option<CookieStore.Cookie>): Option.Option<string> =>
  Option.map(cookie, ({ value }) => value);

/**
 * Registers the `CookieStore` contract cases for `layer` (an empty layer
 * means the ambient one), skipped where it is not `available`.
 */
export const cookieStoreContract = <R>(
  label: string,
  layer: Layer.Layer<R>,
  available = true,
): void => {
  describe.runIf(available)(`CookieStore contract (${label})`, () => {
    it.live("set is read back by get and getAll", () =>
      Effect.gen(function* () {
        const name = fresh();
        yield* CookieStore.set({ name, value: "one" });
        expect(valueOf(yield* CookieStore.get(name))).toStrictEqual(Option.some("one"));
        const all = yield* CookieStore.getAll();
        expect(all.some((cookie) => cookie.name === name && cookie.value === "one")).toBe(true);
        yield* CookieStore.remove(name);
      }).pipe(Effect.provide(layer)),
    );

    it.live("set overwrites and remove deletes", () =>
      Effect.gen(function* () {
        const name = fresh();
        yield* CookieStore.set({ name, value: "one" });
        yield* CookieStore.set({ name, value: "two" });
        expect(valueOf(yield* CookieStore.get(name))).toStrictEqual(Option.some("two"));
        yield* CookieStore.remove(name);
        expect(yield* CookieStore.get(name)).toStrictEqual(Option.none());
      }).pipe(Effect.provide(layer)),
    );

    it.live("a missing cookie is None", () =>
      Effect.gen(function* () {
        expect(yield* CookieStore.get(fresh())).toStrictEqual(Option.none());
      }).pipe(Effect.provide(layer)),
    );

    it.live("changes reports a write, behind the Cookie Store API", () =>
      Effect.gen(function* () {
        const store = yield* CookieStore.CookieStore;
        if (store.backend !== "cookieStore") return;
        const name = fresh();
        const fiber = yield* CookieStore.changes.pipe(
          Stream.filter((change) => change.changed.some((cookie) => cookie.name === name)),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.sleep("20 millis");
        yield* CookieStore.set({ name, value: "seen" });
        const change = yield* Fiber.join(fiber).pipe(Effect.timeout("2 seconds"));
        expect(Option.isSome(change)).toBe(true);
        yield* CookieStore.remove(name);
      }).pipe(Effect.provide(layer)),
    );
  });
};
