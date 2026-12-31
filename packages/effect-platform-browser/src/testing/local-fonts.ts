/**
 * An in-memory `queryLocalFonts` for tests of code that uses `LocalFonts`:
 * {@link layer} provides the real adapter over it, plus {@link Control}, which
 * installs fonts and answers the permission.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  type FontDataLike,
  LocalFonts,
  make as makeLocalFonts,
  type QueryOptions,
} from "../LocalFonts.ts";

/**
 * A font to install. `fullName` and `family` default to `postscriptName`,
 * `style` to `"Regular"`, and `data`, its file, to none.
 *
 * @since 0.15.0
 * @category models
 */
export interface FontInput {
  readonly postscriptName: string;
  readonly fullName?: string;
  readonly family?: string;
  readonly style?: string;
  readonly data?: Uint8Array;
}

/**
 * The in-memory fonts' setup: `supported` (default `true`) builds the
 * unsupported service when `false`; `allow` (default `true`) is whether the user
 * grants the permission; `fonts` (default none) are installed.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly allow?: boolean;
  readonly fonts?: ReadonlyArray<FontInput>;
}

/**
 * Drives the in-memory fonts.
 *
 * - `install(font)` — adds a font.
 * - `setAllowed(allowed)` — whether the user grants the permission.
 * - `read` — the PostScript name of each font file read, in order.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly install: (font: FontInput) => Effect.Effect<void>;
    readonly setAllowed: (allowed: boolean) => Effect.Effect<void>;
    readonly read: Effect.Effect<ReadonlyArray<string>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/LocalFontsControl") {}

/**
 * What {@link make} builds: the `LocalFonts` service over the in-memory fonts,
 * and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly localFonts: LocalFonts["Service"];
  readonly control: Control["Service"];
}

/**
 * Builds an in-memory `queryLocalFonts`: the `LocalFonts` service over it, and
 * its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestLocalFonts } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { localFonts, control } = TestLocalFonts.make()
 * const program = Effect.gen(function* () {
 *   yield* control.install({ postscriptName: "Inter-Regular", family: "Inter" })
 *   return (yield* localFonts.query()).map((font) => font.family)
 * })
 * Effect.runPromise(program).then(console.log) // ["Inter"]
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const state = { allowed: options?.allow ?? true };
  const read: Array<string> = [];
  const toFontData = ({ postscriptName, data, ...font }: FontInput): FontDataLike => ({
    postscriptName,
    fullName: font.fullName ?? postscriptName,
    family: font.family ?? postscriptName,
    style: font.style ?? "Regular",
    blob: () => {
      read.push(postscriptName);
      return Promise.resolve(new Blob(data === undefined ? [] : [data.slice()]));
    },
  });
  const fonts = Array.map(options?.fonts ?? [], toFontData);
  const queryLocalFonts = (query?: QueryOptions): Promise<ReadonlyArray<FontDataLike>> => {
    if (!state.allowed) {
      return Promise.reject(new DOMException("the user refused", "NotAllowedError"));
    }
    const names = query?.postscriptNames;
    return Promise.resolve(
      Array.filter(fonts, (font) => names === undefined || names.includes(font.postscriptName)),
    );
  };
  return {
    localFonts: makeLocalFonts(options?.supported === false ? undefined : queryLocalFonts),
    control: Control.of({
      install: (font) =>
        Effect.sync(() => {
          fonts.push(toFontData(font));
        }),
      setAllowed: (allowed) =>
        Effect.sync(() => {
          state.allowed = allowed;
        }),
      read: Effect.sync(() => [...read]),
    }),
  };
};

/**
 * Provides `LocalFonts` over fresh in-memory fonts, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { LocalFonts } from "@thomasfosterau/effect-platform-browser"
 * import { TestLocalFonts } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.flip(LocalFonts.query())
 * Effect.runPromise(Effect.provide(program, TestLocalFonts.layer({ allow: false }))).then(
 *   (error) => console.log(error.reason), // "NotAllowed"
 * )
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<LocalFonts | Control> =>
  Layer.syncContext(() => {
    const { localFonts, control } = make(options);
    return Context.make(LocalFonts, localFonts).pipe(Context.add(Control, control));
  });
