/** GitHub Actions' job summary. Not part of the public API. */

import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

/**
 * Appends to the file `$GITHUB_STEP_SUMMARY` names, which other steps' writers
 * share. Does nothing outside Actions, where it is unset, and logs a warning
 * when the write fails.
 */
export const appendStepSummary = (
  markdown: string,
): Effect.Effect<void, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const path = yield* Config.option(Config.NonEmptyString("GITHUB_STEP_SUMMARY"));
    if (Option.isNone(path)) return;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(path.value, markdown, { flag: "a" });
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("effect-evals: failed to write the GitHub step summary", error),
    ),
  );
