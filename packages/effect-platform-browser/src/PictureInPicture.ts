/**
 * Picture-in-picture as an Effect service: a video, or a window of the
 * page's own, floating above other windows for as long as a scope is open.
 *
 * `video` is the older API, for one `<video>`; `documentWindow` opens a small
 * window to render anything into. Both need a user gesture, and the user can
 * close either at any time: {@link closed} waits for that.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import { reasonOf, settled } from "./internal/dom.ts";
import { once } from "./internal/events.ts";
import { ambientPictureInPicture } from "./internal/globals.ts";

/**
 * The slice of a `<video>` this module calls. Firefox before 153 has no
 * `requestPictureInPicture`.
 *
 * @since 0.15.0
 * @category models
 */
export interface VideoLike extends Stream.EventListener<Event> {
  requestPictureInPicture?(): Promise<{ readonly width: number; readonly height: number }>;
}

/**
 * The slice of `document` this module uses. `pictureInPictureElement` is
 * `null`, the platform's own spelling, while no video is floating.
 *
 * @since 0.15.0
 * @category models
 */
export interface VideoDocumentLike {
  readonly pictureInPictureEnabled?: boolean;
  readonly pictureInPictureElement: VideoLike | null;
  exitPictureInPicture(): Promise<void>;
}

/**
 * The size of the window {@link documentWindow} asks for, in CSS pixels.
 * Give both or neither. `disallowReturnToOpener` hides the button that goes
 * back to the page.
 *
 * @since 0.15.0
 * @category models
 */
export interface DocumentWindowOptions {
  readonly width?: number;
  readonly height?: number;
  readonly disallowReturnToOpener?: boolean;
}

/**
 * The window's `documentPictureInPicture`.
 *
 * @since 0.15.0
 * @category models
 */
export interface DocumentPictureInPictureLike<W extends PipWindowLike = Window> {
  requestWindow(options?: DocumentWindowOptions): Promise<W>;
}

/**
 * The slice of a picture-in-picture window this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface PipWindowLike extends Stream.EventListener<Event> {
  readonly closed: boolean;
  close(): void;
}

/**
 * What {@link make} builds over: either API may be missing.
 *
 * @since 0.15.0
 * @category models
 */
export interface PictureInPictureEnvironment {
  readonly video?: VideoDocumentLike;
  readonly document?: DocumentPictureInPictureLike;
}

/**
 * Why nothing is floating.
 *
 * - `Unsupported` — the agent lacks that API, or the document may not use it.
 * - `NotAllowed` — no user gesture, a permissions policy forbids it, or a
 *   window asked for from inside a frame.
 * - `InvalidState` — the video has not loaded its metadata, has no picture,
 *   or sets `disablePictureInPicture`.
 * - `InvalidRequest` — a window with a width and no height, or the reverse.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type PictureInPictureErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidState"
  | "InvalidRequest"
  | "Failed";

/**
 * A request for picture-in-picture that was not granted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.flip(Effect.scoped(PictureInPicture.make().documentWindow()))
 * Effect.runPromise(program).then((error) => console.log(error.reason)) // "Unsupported"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class PictureInPictureError extends Schema.TaggedError<
  PictureInPictureError,
  { readonly brand: unique symbol }
>()("PictureInPictureError", {
  reason: Schema.Literals([
    "Unsupported",
    "NotAllowed",
    "InvalidState",
    "InvalidRequest",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const failure = (reason: PictureInPictureErrorReason, cause: unknown): PictureInPictureError =>
  new PictureInPictureError({ reason, cause, message: `picture-in-picture: ${reason}` });

const REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  NotSupportedError: "Unsupported",
  InvalidStateError: "InvalidState",
  RangeError: "InvalidRequest",
} as const satisfies Record<string, PictureInPictureErrorReason>;

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, PictureInPictureError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => failure(reasonOf(cause, REASONS, "Failed"), cause),
  });

/**
 * The size of the floating video, in CSS pixels.
 *
 * @since 0.15.0
 * @category models
 */
export interface VideoWindow {
  readonly width: number;
  readonly height: number;
}

/**
 * The picture-in-picture service. Provide {@link layer} in a page, or
 * `TestPictureInPicture.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — which of the two APIs the document may use.
 * - `video` — floats a video until the scope closes.
 * - `documentWindow` — opens a window to render into until the scope closes.
 *
 * @since 0.15.0
 * @category services
 */
export class PictureInPicture extends Context.Service<
  PictureInPicture,
  {
    readonly supported: { readonly video: boolean; readonly document: boolean };
    readonly video: (
      element: VideoLike,
    ) => Effect.Effect<VideoWindow, PictureInPictureError, Scope.Scope>;
    readonly documentWindow: (
      options?: DocumentWindowOptions,
    ) => Effect.Effect<Window, PictureInPictureError, Scope.Scope>;
  }
>()("@thomasfosterau/effect-platform-browser/PictureInPicture") {}

const floatVideo = (document: VideoDocumentLike) => (element: VideoLike) =>
  Effect.fromNullishOr(element.requestPictureInPicture?.bind(element)).pipe(
    Effect.mapError((cause) => failure("Unsupported", cause)),
    Effect.flatMap((request) =>
      Effect.acquireRelease(attempt(request), () =>
        // The user may have closed it, or another video taken its place.
        document.pictureInPictureElement === element
          ? settled(() => document.exitPictureInPicture())
          : Effect.void,
      ),
    ),
    Effect.map(({ width, height }) => ({ width, height })),
  );

const openWindow = (api: DocumentPictureInPictureLike) => (options?: DocumentWindowOptions) =>
  Effect.acquireRelease(
    attempt(() => api.requestWindow(options)),
    (window) => Effect.sync(() => window.close()),
  );

const unsupported = () => Effect.fail(failure("Unsupported", undefined));

/**
 * Builds the {@link PictureInPicture} service over the given APIs; each one
 * missing fails its calls `Unsupported`. {@link layer} passes the window's.
 *
 * @example
 * ```ts
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(PictureInPicture.make().supported) // { video: false, document: false }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: PictureInPictureEnvironment): PictureInPicture["Service"] => {
  const video = Option.filter(
    Option.fromUndefinedOr(environment?.video),
    // Missing in Firefox before 153.
    (document) => document.pictureInPictureEnabled === true,
  );
  const document = Option.fromUndefinedOr(environment?.document);
  return PictureInPicture.of({
    supported: { video: Option.isSome(video), document: Option.isSome(document) },
    video: Option.match(video, { onNone: () => unsupported, onSome: floatVideo }),
    documentWindow: Option.match(document, { onNone: () => unsupported, onSome: openWindow }),
  });
};

/**
 * The {@link PictureInPicture} service over the page's `document` and
 * `documentPictureInPicture`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = PictureInPicture.PictureInPicture.useSync((pip) => pip.supported)
 * Effect.runPromise(Effect.provide(program, PictureInPicture.layer)).then(console.log)
 * // { video: false, document: false } under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<PictureInPicture> = Layer.sync(PictureInPicture, () =>
  make(ambientPictureInPicture()),
);

/**
 * Floats a video above other windows until the scope closes, and answers its
 * size. The user can send it back first, or another video can take its
 * place: the element fires `leavepictureinpicture`, and the scope then leaves
 * things as they are.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 * import { TestPictureInPicture } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPictureInPicture.Control
 *   return yield* PictureInPicture.video(control.video())
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestPictureInPicture.layer())).then(console.log)
 * // { width: 320, height: 180 }
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const video = (
  element: VideoLike,
): Effect.Effect<VideoWindow, PictureInPictureError, PictureInPicture | Scope.Scope> =>
  PictureInPicture.use((pip) => pip.video(element));

/**
 * Opens a small window above the others, for the page to render into, until
 * the scope closes. It starts empty, without the page's style sheets. A page
 * has one at a time: opening another closes it. Only a top-level page may
 * open one, not a frame.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 *
 * // From a click: float a timer until the user closes its window.
 * const float = (timer: HTMLElement) =>
 *   Effect.gen(function* () {
 *     const window = yield* PictureInPicture.documentWindow({ width: 240, height: 120 })
 *     window.document.body.append(timer)
 *     yield* PictureInPicture.closed(window)
 *   }).pipe(Effect.scoped, Effect.provide(PictureInPicture.layer))
 * console.log(typeof float) // "function"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const documentWindow = (
  options?: DocumentWindowOptions,
): Effect.Effect<Window, PictureInPictureError, PictureInPicture | Scope.Scope> =>
  PictureInPicture.use((pip) => pip.documentWindow(options));

/**
 * Waits until a {@link documentWindow} has closed, whoever closed it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 * import { TestPictureInPicture } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPictureInPicture.Control
 *   const window = yield* PictureInPicture.documentWindow()
 *   const waiting = yield* Effect.forkChild(PictureInPicture.closed(window))
 *   yield* control.close
 *   yield* Fiber.join(waiting)
 *   return window.closed
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestPictureInPicture.layer())).then(console.log)
 * // true
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const closed = (window: PipWindowLike): Effect.Effect<void> =>
  Effect.suspend(() => (window.closed ? Effect.void : Effect.asVoid(once(window, "pagehide"))));
