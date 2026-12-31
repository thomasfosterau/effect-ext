/**
 * Unit tests for `cli/Discover.findEvalFiles`: default and custom glob
 * patterns, `node_modules` exclusion, deduplication across overlapping
 * patterns, and the `GlobError` mapping — against a real (temp-directory)
 * filesystem through the Node `FileSystem` / `Path` services, scoped to each
 * test.
 *
 * @module tests/cli/discover
 */

import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import { NodeServices } from "@effect/platform-node";
import { findEvalFiles, GlobError } from "../../../src/evals/cli/Discover.ts";
import { expectFailureInstanceOf } from "../helpers/effect.ts";

const DIRECTORIES = [
  "packages/jobs/evals",
  "packages/jobs/evals/node_modules/evals",
  "other",
] as const;

const FILES = [
  "packages/jobs/evals/translate.eval.ts",
  "packages/jobs/evals/summarize.eval.ts",
  "packages/jobs/evals/node_modules/evals/vendored.eval.ts",
  "other/not-an-eval.ts",
] as const;

/** Builds the scratch tree in a temp directory the enclosing scope removes. */
const makeFixtureTree = Effect.fn("makeFixtureTree")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "effect-evals-discover-" });
  yield* Effect.forEach(
    DIRECTORIES,
    (relative) => fs.makeDirectory(path.join(dir, relative), { recursive: true }),
    { concurrency: 1, discard: true },
  );
  yield* Effect.forEach(FILES, (relative) => fs.writeFileString(path.join(dir, relative), ""), {
    concurrency: 1,
    discard: true,
  });

  return dir;
});

/** A file system whose every glob fails, as an unreadable root would. */
const failingGlob = FileSystem.makeNoop({
  glob: () =>
    Effect.fail(
      PlatformError.systemError({ _tag: "PermissionDenied", module: "FileSystem", method: "glob" }),
    ),
});

/** Runs `test` against a fresh scratch tree, with the Node platform services. */
const inFixtureTree = <A, E>(
  test: (dir: string, path: Path.Path) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const dir = yield* makeFixtureTree();
    const path = yield* Path.Path;
    return yield* test(dir, path);
  }).pipe(Effect.scoped);

layer(NodeServices.layer)("Discover.findEvalFiles", (test) => {
  test.effect(
    "matches the default-glob shape (**/evals/**/*.eval.ts), excluding node_modules",
    () =>
      Effect.gen(function* () {
        const { files, expected } = yield* inFixtureTree((dir, path) =>
          findEvalFiles(["**/evals/**/*.eval.ts"], dir).pipe(
            Effect.map((found) => ({
              files: Array.sort(found, Order.String),
              expected: Array.sort(
                [
                  path.join(dir, "packages/jobs/evals/summarize.eval.ts"),
                  path.join(dir, "packages/jobs/evals/translate.eval.ts"),
                ],
                Order.String,
              ),
            })),
          ),
        );

        expect(files).toEqual(expected);
      }),
  );

  test.effect("resolves matches to absolute paths, deduplicated across overlapping patterns", () =>
    Effect.gen(function* () {
      const { files, absolute } = yield* inFixtureTree((dir, path) =>
        findEvalFiles(["**/*.eval.ts", "packages/**/*.eval.ts"], dir).pipe(
          Effect.map((found) => ({ files: found, absolute: Array.map(found, path.isAbsolute) })),
        ),
      );

      expect(files).toHaveLength(2);
      expect(absolute).toEqual([true, true]);
    }),
  );

  test.effect("returns an empty array when nothing matches", () =>
    Effect.gen(function* () {
      const files = yield* inFixtureTree((dir) => findEvalFiles(["**/*.does-not-exist"], dir));
      expect(files).toEqual([]);
    }),
  );

  test.effect("fails with GlobError when the file system's glob fails", () =>
    Effect.gen(function* () {
      const patterns = ["**/*.eval.ts"];
      const error = yield* expectFailureInstanceOf(
        findEvalFiles(patterns, "/").pipe(
          Effect.provideService(FileSystem.FileSystem, failingGlob),
        ),
        GlobError,
      );
      expect(error.patterns).toEqual(patterns);
    }),
  );
});
