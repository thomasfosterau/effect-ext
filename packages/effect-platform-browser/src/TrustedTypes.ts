/**
 * Trusted Types: the policies that turn a string into markup, a script or a
 * script URL the page accepts under
 * `Content-Security-Policy: require-trusted-types-for 'script'`.
 *
 * Where the browser has no Trusted Types, a policy still applies its rules
 * and gives plain strings, so the same code runs everywhere.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ambientTrustedTypes } from "./internal/globals.ts";

/**
 * A `TrustedHTML`, `TrustedScript` or `TrustedScriptURL`: an object only a
 * policy can make, whose text is its `toString()`.
 *
 * @since 0.15.0
 * @category models
 */
export interface TrustedValue {
  toString(): string;
  toJSON(): string;
}

/**
 * How a policy makes each kind of value: a sanitiser for `createHTML`, an
 * allow-list for `createScriptURL`. A kind without a rule is refused.
 *
 * @since 0.15.0
 * @category models
 */
export interface Rules {
  readonly createHTML?: (input: string) => string;
  readonly createScript?: (input: string) => string;
  readonly createScriptURL?: (input: string) => string;
}

/**
 * The slice of a `TrustedTypePolicy` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface TrustedTypePolicyLike {
  readonly name: string;
  createHTML(input: string): TrustedValue | string;
  createScript(input: string): TrustedValue | string;
  createScriptURL(input: string): TrustedValue | string;
}

/**
 * The slice of `trustedTypes` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface TrustedTypesLike {
  createPolicy(name: string, rules: Rules): TrustedTypePolicyLike;
}

/**
 * Why there is no policy, or no value from it.
 *
 * - `PolicyRefused` — the page's `trusted-types` directive does not list the
 *   name, or other code already took it.
 * - `Failed` — the policy has no rule for this kind of value, the rule threw,
 *   or the element refused what it was given; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type TrustedTypesErrorReason = "PolicyRefused" | "Failed";

/**
 * A policy the page refused, or an input a policy did.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = TrustedTypes.make()
 *   .policy("links", { createScriptURL: (url) => url })
 *   .pipe(Effect.flatMap((policy) => TrustedTypes.html(policy, "<b>hi</b>")))
 * Effect.runPromise(Effect.flip(program)).then((error) => console.log(error.reason)) // "Failed"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class TrustedTypesError extends Schema.TaggedError<
  TrustedTypesError,
  { readonly brand: unique symbol }
>()("TrustedTypesError", {
  reason: Schema.Literals(["PolicyRefused", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const attempt = <A>(
  reason: TrustedTypesErrorReason,
  run: () => A,
): Effect.Effect<A, TrustedTypesError> =>
  Effect.try({
    try: run,
    catch: (cause) => new TrustedTypesError({ reason, cause, message: `trusted types: ${reason}` }),
  });

/**
 * The Trusted Types service. Provide {@link layer} in a page, or
 * `TestTrustedTypes.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has Trusted Types.
 * - `policy` — the policy of this name, made the first time it is asked for.
 *
 * @since 0.15.0
 * @category services
 */
export class TrustedTypes extends Context.Service<
  TrustedTypes,
  {
    readonly supported: boolean;
    readonly policy: (
      name: string,
      rules: Rules,
    ) => Effect.Effect<TrustedTypePolicyLike, TrustedTypesError>;
  }
>()("@thomasfosterau/effect-platform-browser/TrustedTypes") {}

/** The rule itself, or one that refuses as the platform's policies do. */
const ruleOf =
  (rules: Rules, kind: keyof Rules): ((input: string) => string) =>
  (input) => {
    const rule = rules[kind];
    if (rule === undefined) throw new TypeError(`the policy has no ${kind}`);
    return rule(input);
  };

/** Policies whose values are plain strings, for an agent without Trusted Types. */
const plain: TrustedTypesLike = {
  createPolicy: (name, rules) => ({
    name,
    createHTML: ruleOf(rules, "createHTML"),
    createScript: ruleOf(rules, "createScript"),
    createScriptURL: ruleOf(rules, "createScriptURL"),
  }),
};

/**
 * Builds the {@link TrustedTypes} service over `trustedTypes`; without it,
 * policies give plain strings. {@link layer} passes the window's.
 *
 * @example
 * ```ts
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(TrustedTypes.make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (trustedTypes?: TrustedTypesLike): TrustedTypes["Service"] => {
  const factory = trustedTypes ?? plain;
  const policies = MutableHashMap.empty<string, TrustedTypePolicyLike>();
  return TrustedTypes.of({
    supported: trustedTypes !== undefined,
    policy: (name, rules) =>
      Effect.suspend(() =>
        Option.match(MutableHashMap.get(policies, name), {
          onSome: Effect.succeed,
          onNone: () =>
            Effect.tap(
              attempt("PolicyRefused", () => factory.createPolicy(name, rules)),
              (made) => Effect.sync(() => MutableHashMap.set(policies, name, made)),
            ),
        }),
      ),
  });
};

/**
 * The {@link TrustedTypes} service over the window's `trustedTypes`. The
 * page's policies outlive the layer, so build it once.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = TrustedTypes.TrustedTypes.useSync((service) => service.supported)
 * Effect.runPromise(Effect.provide(program, TrustedTypes.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<TrustedTypes> = Layer.sync(TrustedTypes, () =>
  make(Option.getOrUndefined(ambientTrustedTypes())),
);

/**
 * The policy called `name`, made with these rules the first time and the same
 * one after that, whatever rules later calls pass: a page may make each
 * policy only once. Fails `PolicyRefused` where the page's
 * `Content-Security-Policy: trusted-types` does not list the name.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
 * const program = Effect.gen(function* () {
 *   const policy = yield* TrustedTypes.policy("escaped", { createHTML: escape })
 *   return String(yield* TrustedTypes.html(policy, "<b>"))
 * })
 * Effect.runPromise(Effect.provide(program, TrustedTypes.layer)).then(console.log) // "&lt;b>"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const policy = (
  name: string,
  rules: Rules,
): Effect.Effect<TrustedTypePolicyLike, TrustedTypesError, TrustedTypes> =>
  TrustedTypes.use((service) => service.policy(name, rules));

/**
 * Markup the page accepts, from `input` through the policy's `createHTML`; a
 * plain string where the agent has no Trusted Types. Give it to
 * {@link setHtml}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = TrustedTypes.make()
 *   .policy("upper", { createHTML: (input) => input.toUpperCase() })
 *   .pipe(Effect.flatMap((policy) => TrustedTypes.html(policy, "hi")))
 * Effect.runPromise(program).then(console.log) // "HI"
 * ```
 *
 * @since 0.15.0
 * @category values
 */
export const html = (
  self: TrustedTypePolicyLike,
  input: string,
): Effect.Effect<TrustedValue | string, TrustedTypesError> =>
  attempt("Failed", () => self.createHTML(input));

/**
 * Source text a `<script>` accepts, through the policy's `createScript`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = TrustedTypes.make()
 *   .policy("strict", { createScript: (input) => `"use strict";${input}` })
 *   .pipe(Effect.flatMap((policy) => TrustedTypes.script(policy, "run()")))
 * Effect.runPromise(program).then(console.log) // '"use strict";run()'
 * ```
 *
 * @since 0.15.0
 * @category values
 */
export const script = (
  self: TrustedTypePolicyLike,
  input: string,
): Effect.Effect<TrustedValue | string, TrustedTypesError> =>
  attempt("Failed", () => self.createScript(input));

/**
 * A URL a `<script>`'s `src` or a `Worker` accepts, through the policy's
 * `createScriptURL`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = TrustedTypes.make()
 *   .policy("same-origin", { createScriptURL: (input) => `/scripts/${encodeURIComponent(input)}` })
 *   .pipe(Effect.flatMap((policy) => TrustedTypes.scriptUrl(policy, "app.js")))
 * Effect.runPromise(program).then(console.log) // "/scripts/app.js"
 * ```
 *
 * @since 0.15.0
 * @category values
 */
export const scriptUrl = (
  self: TrustedTypePolicyLike,
  input: string,
): Effect.Effect<TrustedValue | string, TrustedTypesError> =>
  attempt("Failed", () => self.createScriptURL(input));

/**
 * Replaces what is inside `element` with `value`, from {@link html}.
 * TypeScript's `innerHTML` takes only strings, so this takes the trusted
 * value for it. A string fails `Failed` where the page requires Trusted Types.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TrustedTypes } from "@thomasfosterau/effect-platform-browser"
 *
 * const show = (element: Element, comment: string, sanitise: (input: string) => string) =>
 *   TrustedTypes.policy("comments", { createHTML: sanitise }).pipe(
 *     Effect.flatMap((policy) => TrustedTypes.html(policy, comment)),
 *     Effect.flatMap((value) => TrustedTypes.setHtml(element, value)),
 *   )
 * console.log(typeof show) // "function"
 * ```
 *
 * @since 0.15.0
 * @category values
 */
export const setHtml = (
  element: Pick<Element, "innerHTML">,
  value: TrustedValue | string,
): Effect.Effect<void, TrustedTypesError> =>
  Effect.asVoid(attempt("Failed", () => Object.assign(element, { innerHTML: value })));
