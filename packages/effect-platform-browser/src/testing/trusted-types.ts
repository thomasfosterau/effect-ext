/**
 * An in-memory `trustedTypes` for tests of code that uses `TrustedTypes`:
 * {@link layer} provides the real adapter over it, plus {@link Control}.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  make as makeTrustedTypes,
  type Rules,
  TrustedTypes,
  type TrustedValue,
} from "../TrustedTypes.ts";

/**
 * The page to pretend to be: `allowed` is the policy names its
 * `trusted-types` directive lists (default: any). `supported: false` removes
 * the API, so values are plain strings.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly allowed?: ReadonlyArray<string>;
}

/**
 * Reads what the page holds: `policies` is the name of each policy made.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  { readonly policies: Effect.Effect<ReadonlyArray<string>> }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/TrustedTypesControl") {}

/**
 * What {@link make} builds: the service over the in-memory double, and the
 * {@link Control} that reads it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly trustedTypes: TrustedTypes["Service"];
  readonly control: Control["Service"];
}

const valueOf =
  (rules: Rules, kind: keyof Rules) =>
  (input: string): TrustedValue => {
    const rule = rules[kind];
    if (rule === undefined) throw new TypeError(`the policy did not specify a '${kind}' member`);
    const text = rule(input);
    return { toString: () => text, toJSON: () => text };
  };

/**
 * Builds an in-memory `trustedTypes`: the `TrustedTypes` service over it, and
 * its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestTrustedTypes } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { trustedTypes } = TestTrustedTypes.make({ allowed: ["comments"] })
 * Effect.runPromise(Effect.flip(trustedTypes.policy("other", {}))).then((error) =>
 *   console.log(error.reason), // "PolicyRefused"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const { supported = true, allowed } = options ?? {};
  const names: Array<string> = [];
  return {
    trustedTypes: makeTrustedTypes(
      supported
        ? {
            createPolicy: (name, rules) => {
              if (allowed !== undefined && !Array.contains(allowed, name)) {
                throw new TypeError(`policy "${name}" disallowed`);
              }
              names.push(name);
              return {
                name,
                createHTML: valueOf(rules, "createHTML"),
                createScript: valueOf(rules, "createScript"),
                createScriptURL: valueOf(rules, "createScriptURL"),
              };
            },
          }
        : undefined,
    ),
    control: Control.of({ policies: Effect.sync(() => [...names]) }),
  };
};

/**
 * Provides `TrustedTypes` over an in-memory `trustedTypes`, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 * import { TestTrustedTypes } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestTrustedTypes.Control
 *   yield* TrustedTypes.policy("comments", { createHTML: (input) => input })
 *   yield* TrustedTypes.policy("comments", { createHTML: (input) => input })
 *   return yield* control.policies
 * })
 * Effect.runPromise(Effect.provide(program, TestTrustedTypes.layer())).then(console.log) // ["comments"]
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Control | TrustedTypes> =>
  Layer.syncContext(() => {
    const { trustedTypes, control } = make(options);
    return Context.make(TrustedTypes, trustedTypes).pipe(Context.add(Control, control));
  });
