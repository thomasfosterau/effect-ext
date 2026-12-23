/**
 * Another tab, for tests of code that uses `StorageEvents`: {@link layer}
 * provides the real adapter over an in-memory window, plus {@link Control},
 * whose writes fire the `storage` events another tab's would.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import {
  make as makeStorageEvents,
  type StorageArea,
  StorageEvents,
  type StorageEventsService,
} from "../StorageEvents.ts";

/**
 * Writes as another tab, to `localStorage` unless `area` says otherwise. A
 * write that changes nothing (the same value, a missing key, an empty area)
 * fires no event, as in a browser. `get` reads what an area holds.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly get: (key: string, area?: StorageArea) => Effect.Effect<Option.Option<string>>;
    readonly set: (key: string, value: string, area?: StorageArea) => Effect.Effect<void>;
    readonly remove: (key: string, area?: StorageArea) => Effect.Effect<void>;
    readonly clear: (area?: StorageArea) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/StorageEventsControl") {}

/**
 * What {@link make} builds: the `StorageEvents` service over the in-memory
 * window, and the {@link Control} that writes to it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly storage: StorageEventsService;
  readonly control: Control["Service"];
}

/**
 * Builds an in-memory window with two empty storage areas: the
 * `StorageEvents` service over it, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestStorageEvents } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { control } = TestStorageEvents.make()
 * Effect.runPromise(Effect.andThen(control.set("a", "1"), control.get("a"))).then(console.log) // Some("1")
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (): Fixture => {
  const window = new EventTarget();
  const areas = {
    local: MutableHashMap.empty<string, string>(),
    session: MutableHashMap.empty<string, string>(),
  };
  const fire = (
    area: StorageArea,
    key: Option.Option<string>,
    oldValue: Option.Option<string>,
    newValue: Option.Option<string>,
  ): void => {
    window.dispatchEvent(
      Object.assign(new Event("storage"), {
        storageArea: areas[area],
        key: Option.getOrNull(key),
        oldValue: Option.getOrNull(oldValue),
        newValue: Option.getOrNull(newValue),
      }),
    );
  };
  return {
    storage: makeStorageEvents({ window, ...areas }),
    control: Control.of({
      get: (key, area = "local") => Effect.sync(() => MutableHashMap.get(areas[area], key)),
      set: (key, value, area = "local") =>
        Effect.sync(() => {
          const previous = MutableHashMap.get(areas[area], key);
          if (Option.contains(previous, value)) return;
          MutableHashMap.set(areas[area], key, value);
          fire(area, Option.some(key), previous, Option.some(value));
        }),
      remove: (key, area = "local") =>
        Effect.sync(() => {
          const previous = MutableHashMap.get(areas[area], key);
          if (Option.isNone(previous)) return;
          MutableHashMap.remove(areas[area], key);
          fire(area, Option.some(key), previous, Option.none());
        }),
      clear: (area = "local") =>
        Effect.sync(() => {
          if (MutableHashMap.isEmpty(areas[area])) return;
          MutableHashMap.clear(areas[area]);
          fire(area, Option.none(), Option.none(), Option.none());
        }),
    }),
  };
};

/**
 * Provides `StorageEvents` over a fresh in-memory window, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestStorageEvents } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const otherTab = yield* TestStorageEvents.Control
 *   yield* otherTab.set("theme", "dark")
 *   return yield* otherTab.get("theme")
 * })
 * Effect.runPromise(Effect.provide(program, TestStorageEvents.layer)).then(console.log) // Some("dark")
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Control> = Layer.syncContext(() => {
  const { storage, control } = make();
  return Context.make(Control, control).pipe(Context.add(StorageEvents, storage));
});
