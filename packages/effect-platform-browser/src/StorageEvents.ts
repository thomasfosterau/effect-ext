/**
 * Changes other tabs make to `localStorage` (and other frames of this tab to
 * `sessionStorage`), from the `storage` event. The document that writes never
 * hears its own write, so this is the cross-tab half of
 * `@effect/platform-browser`'s `BrowserKeyValueStore`: write through the
 * store, and follow everyone else's writes here.
 *
 * {@link StorageEvents} is a context reference that defaults, on first use,
 * to the ambient window, so a page provides nothing.
 *
 * @since 0.15.0
 */
import type * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { listen } from "./internal/events.ts";
import { ambientStorageEvents } from "./internal/globals.ts";

/**
 * A storage area: `"local"` for `localStorage`, `"session"` for
 * `sessionStorage`.
 *
 * @since 0.15.0
 * @category models
 */
export type StorageArea = "local" | "session";

/**
 * One change to a storage area.
 *
 * - `key` — the key written or removed; `None` when the whole area was
 *   cleared.
 * - `oldValue` — what the key held; `None` for a new key or a clear.
 * - `newValue` — what it holds now; `None` when removed or cleared.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageChange {
  readonly key: Option.Option<string>;
  readonly oldValue: Option.Option<string>;
  readonly newValue: Option.Option<string>;
}

/**
 * What {@link make} reads: the target `storage` fires on (the window), and
 * the two areas, compared with the event's `storageArea`. An area the
 * browser denies (a sandboxed frame, blocked site data) is left out.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageEventsEnvironment {
  readonly window: PlatformAdapter.EventTargetLike;
  readonly local?: object;
  readonly session?: object;
}

/**
 * What {@link StorageEvents} offers: `changes` follows `area`
 * (`localStorage` by default), or one `key` of it. Clearing the area changes
 * every key, so it is emitted whichever `key` is asked for.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageEventsService {
  readonly changes: (area?: StorageArea, key?: string) => Stream.Stream<StorageChange>;
}

/**
 * Builds a {@link StorageEventsService} over a window; without one, a
 * service whose streams are empty.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { StorageEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * Effect.runPromise(Stream.runCollect(StorageEvents.make().changes())).then(console.log) // []
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: StorageEventsEnvironment): StorageEventsService => ({
  changes: (area = "local", key) => {
    const storage = environment?.[area];
    if (environment === undefined || storage === undefined) return Stream.empty;
    return listen<StorageEvent>(environment.window, "storage", {
      filter: (event) =>
        event.storageArea === storage &&
        (key === undefined || event.key === null || event.key === key),
    }).pipe(
      Stream.map((event) => ({
        key: Option.fromNullOr(event.key),
        oldValue: Option.fromNullOr(event.oldValue),
        newValue: Option.fromNullOr(event.newValue),
      })),
    );
  },
});

/**
 * The storage events. Defaults to the ambient window's, read on first use;
 * provide one built by {@link make}, or `TestStorageEvents.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting`, to replace it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { StorageEvents } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = StorageEvents.StorageEvents.use((storage) => Stream.runCollect(storage.changes()))
 * Effect.runPromise(program).then(console.log) // [] under Node, which has no window
 * ```
 *
 * @since 0.15.0
 * @category context
 */
export const StorageEvents: Context.Reference<StorageEventsService> =
  /*#__PURE__*/ Context.Reference("@thomasfosterau/effect-platform-browser/StorageEvents", {
    defaultValue: () => make(Option.getOrUndefined(ambientStorageEvents())),
  });

/**
 * Changes another document of this origin makes to `area` (`localStorage`
 * by default), or to one `key` of it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Stream from "effect/Stream"
 * import { StorageEvents } from "@thomasfosterau/effect-platform-browser"
 * import { TestStorageEvents } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const otherTab = yield* TestStorageEvents.Control
 *   const seen = yield* Effect.forkChild(
 *     Stream.runCollect(Stream.take(StorageEvents.changes("local", "theme"), 1)),
 *   )
 *   yield* Effect.yieldNow
 *   yield* otherTab.set("theme", "dark")
 *   return yield* Fiber.join(seen)
 * })
 * Effect.runPromise(Effect.provide(program, TestStorageEvents.layer)).then(console.log)
 * // [{ key: Some("theme"), oldValue: None, newValue: Some("dark") }]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const changes = (area?: StorageArea, key?: string): Stream.Stream<StorageChange> =>
  Stream.unwrap(StorageEvents.use((self) => Effect.succeed(self.changes(area, key))));

/**
 * The value another tab stores under `key` in `localStorage`, decoded as
 * `KeyValueStore.toSchemaStore(schema)` encodes it; `None` when it is
 * removed. A value that does not decode, such as one an older version of the
 * app wrote, is dropped with a warning.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Schema from "effect/Schema"
 * import * as Stream from "effect/Stream"
 * import { StorageEvents } from "@thomasfosterau/effect-platform-browser"
 * import { TestStorageEvents } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const Session = Schema.Struct({ user: Schema.String })
 * const program = Effect.gen(function* () {
 *   const otherTab = yield* TestStorageEvents.Control
 *   const seen = yield* Effect.forkChild(
 *     Stream.runCollect(Stream.take(StorageEvents.keyValueStoreChanges("session", Session), 2)),
 *   )
 *   yield* Effect.yieldNow
 *   yield* otherTab.set("session", '{"user":"ada"}')
 *   yield* otherTab.remove("session")
 *   return yield* Fiber.join(seen)
 * })
 * Effect.runPromise(Effect.provide(program, TestStorageEvents.layer)).then(console.log)
 * // [Some({ user: "ada" }), None]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const keyValueStoreChanges = <A, I>(
  key: string,
  schema: Schema.Codec<A, I>,
): Stream.Stream<Option.Option<A>> => {
  const decode = Schema.decodeEffect(Schema.fromJsonString(Schema.toCodecJson(schema)));
  return changes("local", key).pipe(
    Stream.mapEffect(({ newValue }) =>
      Effect.transposeOption(Option.map(newValue, (value) => decode(value))).pipe(
        Effect.asSome,
        Effect.catch((error) =>
          Effect.as(
            Effect.logWarning(`localStorage: dropped an undecodable '${key}'`, error),
            Option.none(),
          ),
        ),
      ),
    ),
    Stream.map(Option.toArray),
    Stream.flattenIterable,
  );
};
