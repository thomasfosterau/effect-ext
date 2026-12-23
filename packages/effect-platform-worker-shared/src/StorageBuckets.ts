/**
 * The Storage Buckets API (Chromium): named buckets of storage with their own
 * quota, expiry and eviction priority, so a cache of thumbnails can be
 * evicted without taking the user's drafts with it. Each {@link Bucket}
 * holds its own IndexedDB, caches and file system. Where the browser has no
 * buckets, {@link open} answers with the origin's default storage, so an app
 * runs the same code everywhere and gains isolation where it is offered.
 *
 * {@link StorageBuckets} is a context reference that defaults, on first use,
 * to the ambient `navigator`; a test provides one built by {@link make}.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { DirectoryHandleLike } from "./BrowserFileSystem.ts";
import { ambient, tryPlatform } from "./PlatformAdapter.ts";

/**
 * What a bucket asks for when it is made, in the platform's own shape.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageBucketOptionsLike {
  readonly persisted?: boolean;
  readonly durability?: "strict" | "relaxed";
  readonly quota?: number;
  readonly expires?: number;
}

/**
 * The slice of a `StorageBucket` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageBucketLike {
  readonly name: string;
  readonly indexedDB: IDBFactory;
  readonly caches: CacheStorage;
  getDirectory(): Promise<DirectoryHandleLike>;
  persisted(): Promise<boolean>;
  persist(): Promise<boolean>;
  estimate(): Promise<StorageEstimate>;
}

/**
 * The slice of a `StorageBucketManager` (`navigator.storageBuckets`) this
 * module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageBucketManagerLike {
  open(name: string, options?: StorageBucketOptionsLike): Promise<StorageBucketLike>;
  keys(): Promise<ReadonlyArray<string>>;
  delete(name: string): Promise<void>;
}

/**
 * What {@link make} reads: the bucket manager, and the origin's default
 * storage to fall back on.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageBucketsEnvironment {
  readonly buckets?: StorageBucketManagerLike;
  readonly fallback?: Omit<StorageBucketLike, "name">;
}

/**
 * Why a storage-bucket call failed.
 *
 * - `Unsupported` — the context has neither buckets nor default storage (Node, an
 *   insecure page).
 * - `Invalid` — a name the platform refuses (use lower-case letters, digits,
 *   `-` and `_`), a zero quota, or an `expires` in the past.
 * - `QuotaExceeded` — too many buckets, or no room.
 * - `NotAllowed` — storage is blocked here, such as in a sandboxed frame.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type StorageBucketErrorReason =
  | "Unsupported"
  | "Invalid"
  | "QuotaExceeded"
  | "NotAllowed"
  | "Failed";

/**
 * A storage-bucket call that failed: `operation` names it, and `bucket` the
 * bucket it was for (`""` for `names`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { StorageBuckets } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const opened = Effect.flip(StorageBuckets.make().open("drafts"))
 * Effect.runPromise(opened).then((error) => console.log(error.message)) // "open drafts: Unsupported"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class StorageBucketError extends Schema.TaggedError<
  StorageBucketError,
  { readonly brand: unique symbol }
>()("StorageBucketError", {
  operation: Schema.String,
  bucket: Schema.String,
  reason: Schema.Literals(["Unsupported", "Invalid", "QuotaExceeded", "NotAllowed", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * What a new bucket asks for. A bucket that exists keeps what it was made
 * with, and default storage takes none of it.
 *
 * - `persisted` — keep it when the browser is short of space (the browser may
 *   refuse).
 * - `durability` — `"strict"` flushes each write to disk; `"relaxed"` is
 *   faster and may lose the last writes in a power cut.
 * - `quota` — the most bytes it may hold.
 * - `expires` — when the browser deletes it.
 *
 * @since 0.15.0
 * @category models
 */
export interface OpenOptions {
  readonly persisted?: boolean;
  readonly durability?: "strict" | "relaxed";
  readonly quota?: number;
  readonly expires?: DateTime.Utc;
}

/**
 * One bucket of storage.
 *
 * - `isolated` — whether it is a bucket of its own; `false` when it is the
 *   origin's default storage, which every other `open` shares too, so prefix
 *   your database and cache names.
 * - `indexedDB` / `caches` — its databases and caches.
 * - `directory` — the root of its private file system, for
 *   `BrowserFileSystem.layerHandle`.
 * - `isPersisted` / `persist` — whether it is kept when space is short, and
 *   asking for that (the answer is whether it was granted).
 * - `estimate` — bytes used and allowed.
 *
 * @since 0.15.0
 * @category models
 */
export interface Bucket {
  readonly name: string;
  readonly isolated: boolean;
  readonly indexedDB: IDBFactory;
  readonly caches: CacheStorage;
  readonly directory: Effect.Effect<DirectoryHandleLike, StorageBucketError>;
  readonly isPersisted: Effect.Effect<boolean, StorageBucketError>;
  readonly persist: Effect.Effect<boolean, StorageBucketError>;
  readonly estimate: Effect.Effect<StorageEstimate, StorageBucketError>;
}

/**
 * The operations a {@link StorageBuckets} offers.
 *
 * - `supported` — whether the browser has buckets; {@link open} works
 *   either way.
 * - `open` — opens a bucket, making it if it is new.
 * - `remove` — deletes a bucket and all it holds. A name with no bucket is
 *   left alone, and so is default storage.
 * - `names` — every bucket this origin has.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageBucketsService {
  readonly supported: boolean;
  readonly open: (name: string, options?: OpenOptions) => Effect.Effect<Bucket, StorageBucketError>;
  readonly remove: (name: string) => Effect.Effect<void, StorageBucketError>;
  readonly names: Effect.Effect<ReadonlyArray<string>, StorageBucketError>;
}

const REJECTIONS = {
  TypeError: "Invalid",
  QuotaExceededError: "QuotaExceeded",
  SecurityError: "NotAllowed",
  NotAllowedError: "NotAllowed",
} as const satisfies Record<string, StorageBucketErrorReason>;

const failure =
  (operation: string, bucket: string) =>
  (reason: StorageBucketErrorReason, cause: unknown): StorageBucketError =>
    new StorageBucketError({
      operation,
      bucket,
      reason,
      cause,
      message: `${bucket === "" ? operation : `${operation} ${bucket}`}: ${reason}`,
    });

const attempt = <A>(
  operation: string,
  bucket: string,
  run: () => PromiseLike<A>,
): Effect.Effect<A, StorageBucketError> =>
  tryPlatform(run, REJECTIONS, "Failed", failure(operation, bucket));

const bucketOf = (
  name: string,
  isolated: boolean,
  self: Omit<StorageBucketLike, "name">,
): Bucket => ({
  name,
  isolated,
  indexedDB: self.indexedDB,
  caches: self.caches,
  directory: attempt("getDirectory", name, () => self.getDirectory()),
  isPersisted: attempt("persisted", name, () => self.persisted()),
  persist: attempt("persist", name, () => self.persist()),
  estimate: attempt("estimate", name, () => self.estimate()),
});

const isolatedBuckets = (buckets: StorageBucketManagerLike): StorageBucketsService => ({
  supported: true,
  open: (name, { expires, ...options } = {}) =>
    Effect.map(
      attempt("open", name, () =>
        buckets.open(
          name,
          expires === undefined
            ? options
            : { ...options, expires: DateTime.toEpochMillis(expires) },
        ),
      ),
      (bucket) => bucketOf(name, true, bucket),
    ),
  remove: (name) => attempt("delete", name, () => buckets.delete(name)),
  names: attempt("keys", "", () => buckets.keys()),
});

const defaultStorage = (
  fallback: Option.Option<Omit<StorageBucketLike, "name">>,
): StorageBucketsService => ({
  supported: false,
  open: (name) =>
    Option.match(fallback, {
      onNone: () => Effect.fail(failure("open", name)("Unsupported", undefined)),
      onSome: (storage) => Effect.succeed(bucketOf(name, false, storage)),
    }),
  remove: () => Effect.void,
  names: Effect.succeed([]),
});

const build = (
  buckets: Option.Option<StorageBucketManagerLike>,
  fallback: Option.Option<Omit<StorageBucketLike, "name">>,
): StorageBucketsService =>
  Option.match(buckets, { onNone: () => defaultStorage(fallback), onSome: isolatedBuckets });

/**
 * Builds a {@link StorageBucketsService} over a bucket manager, or over
 * default storage without one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { StorageBuckets } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const buckets = StorageBuckets.make({
 *   buckets: {
 *     open: () => Promise.reject(new TypeError("bad name")),
 *     keys: () => Promise.resolve(["drafts"]),
 *     delete: () => Promise.resolve(),
 *   },
 * })
 * Effect.runPromise(buckets.names).then(console.log) // ["drafts"]
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment: StorageBucketsEnvironment = {}): StorageBucketsService =>
  build(Option.fromUndefinedOr(environment.buckets), Option.fromUndefinedOr(environment.fallback));
/** `navigator.storageBuckets`, or the origin's default storage, where the context has them. */
const ambientStorage = (): StorageBucketsService =>
  build(
    ambient((global) => {
      const navigator: Navigator & { readonly storageBuckets?: StorageBucketManagerLike } =
        global.navigator;
      return navigator.storageBuckets;
    }),
    Option.map(
      Option.all({
        indexedDB: ambient((global) => global.indexedDB),
        caches: ambient((global) => global.caches),
        storage: ambient((global) => global.navigator.storage),
      }),
      ({ indexedDB, caches, storage }) => ({
        indexedDB,
        caches,
        getDirectory: () => storage.getDirectory(),
        persisted: () => storage.persisted(),
        persist: () => storage.persist(),
        estimate: () => storage.estimate(),
      }),
    ),
  );

/**
 * The storage buckets. Defaults to the ambient `navigator`'s (a window's or
 * a worker's), read on first use; provide one built by {@link make} to
 * replace it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { StorageBuckets } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = StorageBuckets.StorageBuckets.use((buckets) => Effect.succeed(buckets.supported))
 * Effect.runPromise(program).then(console.log) // true in Chromium
 * ```
 *
 * @since 0.15.0
 * @category context
 */
export const StorageBuckets: Context.Reference<StorageBucketsService> =
  /*#__PURE__*/ Context.Reference("@thomasfosterau/effect-platform-worker-shared/StorageBuckets", {
    defaultValue: ambientStorage,
  });

/**
 * Opens the bucket called `name`, making it with `options` if it is new; the
 * origin's default storage where the browser has no buckets.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { StorageBuckets } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * const program = Effect.gen(function* () {
 *   const drafts = yield* StorageBuckets.open("drafts", { persisted: true, durability: "strict" })
 *   return drafts.isolated
 * })
 * Effect.runPromise(Effect.exit(program))
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const open = (
  name: string,
  options?: OpenOptions,
): Effect.Effect<Bucket, StorageBucketError> =>
  StorageBuckets.use((self) => self.open(name, options));

/**
 * Deletes the bucket called `name` and everything in it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { StorageBuckets } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * Effect.runPromise(StorageBuckets.remove("thumbnails"))
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const remove = (name: string): Effect.Effect<void, StorageBucketError> =>
  StorageBuckets.use((self) => self.remove(name));

/**
 * The names of every bucket this origin has; none where the browser has no
 * buckets.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { StorageBuckets } from "@thomasfosterau/effect-platform-worker-shared"
 *
 * Effect.runPromise(StorageBuckets.names).then(console.log) // [] under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const names: Effect.Effect<ReadonlyArray<string>, StorageBucketError> = StorageBuckets.use(
  (self) => self.names,
);
