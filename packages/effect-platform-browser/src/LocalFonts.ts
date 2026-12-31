/**
 * The Local Font Access API (`queryLocalFonts`) as an Effect service: the fonts
 * installed on the user's computer, and their files.
 *
 * Only desktop Chromium ships it, behind the `local-fonts` permission, which it
 * asks for from a user gesture. `supported: false` is the common case.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { reasonOf } from "./internal/dom.ts";
import { ambientLocalFonts } from "./internal/globals.ts";

/**
 * The structural slice of a `FontData` this module reads.
 *
 * @since 0.15.0
 * @category models
 */
export interface FontDataLike {
  readonly postscriptName: string;
  readonly fullName: string;
  readonly family: string;
  readonly style: string;
  blob(): Promise<Blob>;
}

/**
 * Which fonts to list: those with these PostScript names, where given, else
 * every one.
 *
 * @since 0.15.0
 * @category models
 */
export interface QueryOptions {
  readonly postscriptNames?: ReadonlyArray<string>;
}

/**
 * `window.queryLocalFonts`, bound.
 *
 * @since 0.15.0
 * @category models
 */
export type QueryLocalFontsLike = (options?: QueryOptions) => Promise<ReadonlyArray<FontDataLike>>;

/**
 * Why local fonts could not be read.
 *
 * - `Unsupported` — the agent has no `queryLocalFonts`.
 * - `NotAllowed` — the user or a policy refused the permission, or the page had
 *   no user gesture to ask with.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type LocalFontsErrorReason = "Unsupported" | "NotAllowed" | "Failed";

/**
 * A local font call that failed. `cause` carries the browser's rejection,
 * where there was one.
 *
 * @since 0.15.0
 * @category errors
 */
export class LocalFontsError extends Schema.TaggedError<
  LocalFontsError,
  { readonly brand: unique symbol }
>()("LocalFontsError", {
  reason: Schema.Literals(["Unsupported", "NotAllowed", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const localFontsError = (reason: LocalFontsErrorReason, cause: unknown) =>
  new LocalFontsError({ reason, cause, message: `local fonts: ${reason}` });

const REJECTION_REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
} satisfies Readonly<Record<string, LocalFontsErrorReason>>;

const rejected = (cause: unknown) =>
  localFontsError(reasonOf(cause, REJECTION_REASONS, "Failed"), cause);

/**
 * An installed font. `blob` is its file (an SFNT container: TrueType or
 * OpenType), read each time it runs and not before.
 *
 * @since 0.15.0
 * @category models
 */
export interface LocalFont {
  readonly postscriptName: string;
  readonly fullName: string;
  readonly family: string;
  readonly style: string;
  readonly blob: Effect.Effect<Blob, LocalFontsError>;
}

/**
 * The local fonts service. Provide {@link layer} in a page, or
 * `TestLocalFonts.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has `queryLocalFonts`.
 * - `query` — the installed fonts, or those with the PostScript names given.
 *   Asks for the permission the first time.
 *
 * @since 0.15.0
 * @category services
 */
export class LocalFonts extends Context.Service<
  LocalFonts,
  {
    readonly supported: boolean;
    readonly query: (
      options?: QueryOptions,
    ) => Effect.Effect<ReadonlyArray<LocalFont>, LocalFontsError>;
  }
>()("@thomasfosterau/effect-platform-browser/LocalFonts") {}

const toLocalFont = (font: FontDataLike): LocalFont => ({
  postscriptName: font.postscriptName,
  fullName: font.fullName,
  family: font.family,
  style: font.style,
  blob: Effect.tryPromise({ try: () => font.blob(), catch: rejected }),
});

/**
 * Builds the {@link LocalFonts} service over a `queryLocalFonts`; `undefined`
 * builds the unsupported service. {@link layer} passes the ambient one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { LocalFonts } from "@thomasfosterau/effect-platform-browser"
 *
 * const fonts = LocalFonts.make()
 * Effect.runPromise(Effect.flip(fonts.query())).then(
 *   (error) => console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (queryLocalFonts?: QueryLocalFontsLike): LocalFonts["Service"] =>
  LocalFonts.of(
    queryLocalFonts === undefined
      ? {
          supported: false,
          query: () => Effect.fail(localFontsError("Unsupported", undefined)),
        }
      : {
          supported: true,
          query: (options) =>
            Effect.map(
              Effect.tryPromise({ try: () => queryLocalFonts(options), catch: rejected }),
              Array.map(toLocalFont),
            ),
        },
  );

/**
 * The {@link LocalFonts} service over the ambient `queryLocalFonts`; reports
 * `supported: false` where there is none, which is everywhere but desktop
 * Chromium.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { LocalFonts } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(LocalFonts.LocalFonts, (fonts) => fonts.supported)
 * Effect.runPromise(Effect.provide(program, LocalFonts.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<LocalFonts> = Layer.sync(LocalFonts, () =>
  make(Option.getOrUndefined(ambientLocalFonts())),
);

/**
 * The installed fonts, or those with the PostScript names given, from the
 * {@link LocalFonts} service. Call it from a user gesture until the permission
 * is granted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { LocalFonts } from "@thomasfosterau/effect-platform-browser"
 * import { TestLocalFonts } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const [font] = yield* LocalFonts.query({ postscriptNames: ["Inter-Bold"] })
 *   return { family: font?.family, bytes: font && (yield* font.blob).size }
 * })
 * Effect.runPromise(
 *   Effect.provide(
 *     program,
 *     TestLocalFonts.layer({
 *       fonts: [{ postscriptName: "Inter-Bold", family: "Inter", data: new Uint8Array(4) }],
 *     }),
 *   ),
 * ).then(console.log) // { family: "Inter", bytes: 4 }
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const query = (
  options?: QueryOptions,
): Effect.Effect<ReadonlyArray<LocalFont>, LocalFontsError, LocalFonts> =>
  Effect.flatMap(LocalFonts, (fonts) => fonts.query(options));
