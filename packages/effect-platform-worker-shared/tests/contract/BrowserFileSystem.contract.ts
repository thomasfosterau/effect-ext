/**
 * What `BrowserFileSystem` promises, over `MemoryFileSystemHandle` and over
 * each browser's origin private file system. Each case works in a fresh
 * directory, since OPFS outlives a test.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import type { PlatformError } from "effect/PlatformError";

/** Unique to this run, so cases never meet a previous run's leftovers. */
const run = crypto.randomUUID().slice(0, 8);
let counter = 0;

/** A fresh directory, removed with everything in it when the case's scope closes. */
const workspace = Effect.fn("workspace")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = `/contract-${run}-${(counter += 1)}`;
  yield* fs.makeDirectory(dir);
  yield* Effect.addFinalizer(() => Effect.ignore(fs.remove(dir, { recursive: true })));

  return { fs, dir };
});

/** Registers the `BrowserFileSystem` contract cases for `layer`, skipped where it is not `available`. */
export const browserFileSystemContract = (
  label: string,
  layer: Layer.Layer<FileSystem.FileSystem, PlatformError>,
  available = true,
): void => {
  describe.runIf(available)(`BrowserFileSystem contract (${label})`, () => {
    it.live("writes, reads and stats a file", () =>
      Effect.gen(function* () {
        const { fs, dir } = yield* workspace();
        yield* fs.writeFileString(`${dir}/note.txt`, "héllo");
        expect(yield* fs.readFileString(`${dir}/note.txt`)).toBe("héllo");
        const info = yield* fs.stat(`${dir}/note.txt`);
        expect(info.type).toBe("File");
        expect(Number(info.size)).toBe(6);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("lists, renames and removes", () =>
      Effect.gen(function* () {
        const { fs, dir } = yield* workspace();
        yield* fs.makeDirectory(`${dir}/a/b`, { recursive: true });
        yield* fs.writeFileString(`${dir}/a/one.txt`, "1");
        expect(Array.sort(yield* fs.readDirectory(`${dir}/a`), Order.String)).toStrictEqual([
          "b",
          "one.txt",
        ]);
        yield* fs.rename(`${dir}/a/one.txt`, `${dir}/a/two.txt`);
        expect(yield* fs.exists(`${dir}/a/one.txt`)).toBe(false);
        expect(yield* fs.readFileString(`${dir}/a/two.txt`)).toBe("1");
        yield* fs.remove(`${dir}/a`, { recursive: true });
        expect(yield* fs.exists(`${dir}/a`)).toBe(false);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("appends through an open file", () =>
      Effect.gen(function* () {
        const { fs, dir } = yield* workspace();
        yield* fs.writeFileString(`${dir}/log.txt`, "a");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const file = yield* fs.open(`${dir}/log.txt`, { flag: "a" });
            yield* file.writeAll(new TextEncoder().encode("bc"));
          }),
        );
        expect(yield* fs.readFileString(`${dir}/log.txt`)).toBe("abc");
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("a missing file fails NotFound", () =>
      Effect.gen(function* () {
        const { fs, dir } = yield* workspace();
        const error = yield* Effect.flip(fs.readFileString(`${dir}/missing.txt`));
        expect(error.reason._tag).toBe("NotFound");
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );
  });
};
