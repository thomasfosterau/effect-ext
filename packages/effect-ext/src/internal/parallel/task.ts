import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

/** The schema a task gave, or `fallback` when it left it out. */
export const withDefault = <S extends Schema.Top>(
  given: Option.Option<S>,
  fallback: Schema.Top,
): S =>
  Option.getOrElse(
    given,
    // SAFETY: `task` names `fallback` as the default of the type parameter `S`
    // stands for, so `S` is `fallback`'s type whenever `given` is absent.
    () => fallback as S,
  );
