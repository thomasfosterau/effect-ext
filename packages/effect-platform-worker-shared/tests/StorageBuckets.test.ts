/** `StorageBuckets` over a fake manager, and over default storage without one. */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as BrowserFileSystem from "@thomasfosterau/effect-platform-worker-shared/BrowserFileSystem";
import { make as makeDirectory } from "@thomasfosterau/effect-platform-worker-shared/MemoryFileSystemHandle";
import * as StorageBuckets from "@thomasfosterau/effect-platform-worker-shared/StorageBuckets";
import { installGlobals } from "./globals.ts";

const databases: IDBFactory = Object.create({});
const cacheStorage: CacheStorage = Object.create({});

const storage = () => {
  const directory = makeDirectory();
  const state = { persisted: false };
  return {
    indexedDB: databases,
    caches: cacheStorage,
    getDirectory: () => Promise.resolve(directory),
    persisted: () => Promise.resolve(state.persisted),
    persist: () => {
      state.persisted = true;
      return Promise.resolve(true);
    },
    estimate: () => Promise.resolve({ usage: 1, quota: 100 }),
  };
};

/** Uses every part of a bucket. */
const exercise = (bucket: StorageBuckets.Bucket) =>
  Effect.gen(function* () {
    const root = yield* bucket.directory;
    const files = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString("/a.txt", "a");
      return yield* fs.readDirectory("/");
    }).pipe(Effect.provide(BrowserFileSystem.layerHandle(root)));

    return {
      name: bucket.name,
      isolated: bucket.isolated,
      shares: bucket.indexedDB === databases && bucket.caches === cacheStorage,
      files,
      persisted: [yield* bucket.isPersisted, yield* bucket.persist, yield* bucket.isPersisted],
      estimate: yield* bucket.estimate,
    };
  });

const used = {
  shares: true,
  files: ["a.txt"],
  persisted: [false, true, true],
  estimate: { usage: 1, quota: 100 },
};

const { navigator: ambientNavigator } = globalThis;
installGlobals({
  indexedDB: databases,
  caches: cacheStorage,
  navigator: Object.assign(Object.create(ambientNavigator), { storage: storage() }),
});

describe("StorageBuckets", () => {
  it.effect("opens, lists and deletes buckets, passing the options on", () =>
    Effect.gen(function* () {
      const asked: Array<unknown> = [];
      const names: Array<string> = [];
      const buckets = StorageBuckets.make({
        buckets: {
          open: (name, options) => {
            asked.push(options);
            names.push(name);
            return Promise.resolve({ name, ...storage() });
          },
          keys: () => Promise.resolve([...names]),
          delete: (name) => {
            names.splice(names.indexOf(name), 1);
            return Promise.resolve();
          },
        },
      });
      const drafts = yield* buckets.open("drafts", {
        durability: "strict",
        expires: DateTime.makeUnsafe(1000),
      });
      yield* buckets.open("thumbnails");
      expect(yield* exercise(drafts)).toStrictEqual({ name: "drafts", isolated: true, ...used });
      expect(asked).toStrictEqual([{ durability: "strict", expires: 1000 }, {}]);
      yield* buckets.remove("thumbnails");
      expect([buckets.supported, yield* buckets.names]).toStrictEqual([true, ["drafts"]]);
    }),
  );

  it.effect("maps each rejection to a reason", () =>
    Effect.gen(function* () {
      const errors = yield* Effect.forEach(
        [
          new TypeError("bad name"),
          new DOMException("full", "QuotaExceededError"),
          new DOMException("sandboxed", "SecurityError"),
          new DOMException("odd", "UnknownError"),
        ],
        (cause) => {
          const reject = () => Promise.reject(cause);
          const buckets = StorageBuckets.make({
            buckets: { open: reject, keys: reject, delete: reject },
          });
          return Effect.all([Effect.flip(buckets.open("A b")), Effect.flip(buckets.names)], {
            concurrency: 1,
          });
        },
        { concurrency: 1 },
      );
      expect(Array.map(errors, ([opened]) => opened.reason)).toStrictEqual([
        "Invalid",
        "QuotaExceeded",
        "NotAllowed",
        "Failed",
      ]);
      expect(Array.map(Array.take(errors, 1).flat(), (error) => error.message)).toStrictEqual([
        "open A b: Invalid",
        "keys: Invalid",
      ]);
    }),
  );

  it.effect("answers with the ambient default storage without the API", () =>
    Effect.gen(function* () {
      const bucket = yield* StorageBuckets.open("drafts", { persisted: true });
      expect(yield* exercise(bucket)).toStrictEqual({ name: "drafts", isolated: false, ...used });
      yield* StorageBuckets.remove("drafts");
      expect(yield* StorageBuckets.names).toStrictEqual([]);
    }),
  );

  it.effect("fails Unsupported with neither", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(StorageBuckets.make().open("drafts"));
      expect(error.reason).toBe("Unsupported");
    }),
  );
});
