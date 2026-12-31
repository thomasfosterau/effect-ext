/**
 * Glob discovery of `*.eval.ts` files for the `run` command, through the
 * `FileSystem` and `Path` services.
 *
 * @module cli/Discover
 *
 * @copyright Thomas Foster
 */

import * as Order from "effect/Order";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/** A glob pattern failed to evaluate (a malformed pattern, an unreadable directory, …). */
export class GlobError extends Schema.TaggedError<GlobError, { readonly brand: unique symbol }>()(
  "GlobError",
  {
    patterns: Schema.Array(Schema.String),
    cause: Schema.Defect(),
  },
) {}

/** Never searched: dependencies and git internals, pruned rather than listed. */
const EXCLUDE = ["!**/node_modules", "!**/.git"];

const isLiteralSegment = (segment: string): boolean => !/[*?[\]{}!\\]/u.test(segment);

/**
 * Splits `pattern` (resolved against `cwd`) into the deepest literal directory
 * and the root-relative rest, since `FileSystem.glob` only takes relative
 * patterns beside exclusions.
 */
const rooted = (path: Path.Path, cwd: string, pattern: string) => {
  const absolute = path.resolve(cwd, pattern);
  const { root } = path.parse(absolute);
  const segments = Array.filter(absolute.slice(root.length).split(/[\\/]/u), (part) => part !== "");
  const literal = Array.takeWhile(Array.dropRight(segments, 1), isLiteralSegment);
  return {
    root: path.join(root, ...literal),
    pattern: Array.join(Array.drop(segments, literal.length), "/"),
  };
};

/**
 * Resolves every file matching any of `patterns` (relative to `cwd`,
 * default `process.cwd()`) to an absolute path, deduplicated and sorted for
 * deterministic run order. `node_modules` and `.git` are always excluded.
 */
export const findEvalFiles = (
  patterns: ReadonlyArray<string>,
  cwd: string = process.cwd(),
): Effect.Effect<ReadonlyArray<string>, GlobError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const matches = yield* Effect.forEach(
      patterns,
      (pattern) => {
        const at = rooted(path, cwd, pattern);
        return Effect.map(fs.glob([at.pattern, ...EXCLUDE], { root: at.root }), (found) =>
          Array.map(found, (match) => path.resolve(at.root, match)),
        );
      },
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError((cause) => new GlobError({ patterns: [...patterns], cause })));

    return Array.sort(Array.dedupe(Array.flatten(matches)), Order.String);
  });
