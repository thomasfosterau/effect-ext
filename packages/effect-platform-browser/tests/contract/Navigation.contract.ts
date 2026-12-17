/**
 * What `Navigation` promises, on `TestNavigation` and on each browser's
 * own session history. Every navigation is a same-document `#hash` one, so
 * the test page is never unloaded.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Navigation } from "@thomasfosterau/effect-platform-browser";

/** Unique to this run, so cases never meet a previous run's leftovers. */
const run = crypto.randomUUID().slice(0, 8);
let counter = 0;
const fresh = (): string => `#contract-${run}-${(counter += 1)}`;

const hashOf = (url: Option.Option<URL>): string =>
  Option.match(url, { onNone: () => "", onSome: (value) => value.hash });

/** Waits until the current URL's hash is `hash`; history moves are asynchronous in a browser. */
const untilHash = (hash: string) =>
  Navigation.current.pipe(
    Effect.repeat({
      until: (url) => hashOf(url) === hash,
      schedule: Schedule.spaced("5 millis"),
    }),
    Effect.timeout("2 seconds"),
  );

const Tab = Schema.Struct({ tab: Schema.String });

/** Registers the `Navigation` contract cases for `layer`. */
export const navigationContract = (
  label: string,
  layer: Layer.Layer<Navigation.Navigation>,
): void => {
  describe(`Navigation contract (${label})`, () => {
    it.live("navigate moves current to the resolved URL", () =>
      Effect.gen(function* () {
        const hash = fresh();
        yield* Navigation.navigate(hash);
        const url = yield* untilHash(hash);
        expect(hashOf(url)).toBe(hash);
      }).pipe(Effect.provide(layer)),
    );

    it.live("changes starts with the current URL", () =>
      Effect.gen(function* () {
        const hash = fresh();
        yield* Navigation.navigate(hash);
        yield* untilHash(hash);
        const first = yield* Stream.runHead(Navigation.changes);
        expect(hashOf(first)).toBe(hash);
      }).pipe(Effect.provide(layer)),
    );

    it.live("setState is read back by state, keeping the URL", () =>
      Effect.gen(function* () {
        const hash = fresh();
        yield* Navigation.navigate(hash);
        yield* untilHash(hash);
        yield* Navigation.setState(Tab, { tab: "billing" });
        expect(yield* Navigation.state(Tab)).toStrictEqual(Option.some({ tab: "billing" }));
        expect(hashOf(yield* Navigation.current)).toBe(hash);
      }).pipe(Effect.provide(layer)),
    );

    it.live("back returns to the previous entry", () =>
      Effect.gen(function* () {
        const first = fresh();
        const second = fresh();
        yield* Navigation.navigate(first);
        yield* untilHash(first);
        yield* Navigation.navigate(second);
        yield* untilHash(second);
        yield* Navigation.back;
        const url = yield* untilHash(first);
        expect(hashOf(url)).toBe(first);
      }).pipe(Effect.provide(layer)),
    );
  });
};
