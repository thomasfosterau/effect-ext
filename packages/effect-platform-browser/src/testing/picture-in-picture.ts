/**
 * In-memory picture-in-picture for tests of code that uses
 * `PictureInPicture`: {@link layer} provides the real adapter over it, plus
 * {@link Control} to make videos, refuse requests, and close what is
 * floating as the user would.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Types from "effect/Types";
import {
  type DocumentWindowOptions,
  make as makePictureInPicture,
  PictureInPicture,
  type PictureInPictureEnvironment,
  type PipWindowLike,
  type VideoLike,
} from "../PictureInPicture.ts";

/**
 * The in-memory page's setup: `video` and `document` (default `true`) remove
 * that API when `false`; `openDocument` makes the `document` each opened
 * window has, such as a DOM library's (without it, reading one is
 * `undefined`).
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly video?: boolean;
  readonly document?: boolean;
  readonly openDocument?: () => Document;
}

/**
 * Drives the in-memory page.
 *
 * - `video` — a new video that can float.
 * - `floating` — whether a video is floating, and whether a window is open.
 * - `requested` — the options of each window asked for.
 * - `close` — closes whatever is floating, as the user would.
 * - `refuseNext` — rejects the next request with this `DOMException` name.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly video: () => VideoLike;
    readonly floating: Effect.Effect<{ readonly video: boolean; readonly window: boolean }>;
    readonly requested: Effect.Effect<ReadonlyArray<DocumentWindowOptions>>;
    readonly close: Effect.Effect<void>;
    readonly refuseNext: (name: string) => Effect.Effect<void>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/PictureInPictureControl") {}

/**
 * What {@link make} builds: the `PictureInPicture` service over the
 * in-memory page, and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly pictureInPicture: PictureInPicture["Service"];
  readonly control: Control["Service"];
}

class FakeWindow extends EventTarget implements PipWindowLike {
  closed = false;
  readonly document: Document | undefined;
  constructor(document: Document | undefined) {
    super();
    this.document = document;
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.dispatchEvent(new Event("pagehide"));
  }
}

/**
 * Builds an in-memory page: the `PictureInPicture` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestPictureInPicture } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { pictureInPicture, control } = TestPictureInPicture.make()
 * const program = Effect.andThen(pictureInPicture.documentWindow(), control.floating)
 * Effect.runPromise(Effect.scoped(program)).then(console.log) // { video: false, window: true }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const state = {
    video: Option.none<VideoLike & EventTarget>(),
    window: Option.none<FakeWindow>(),
    refusal: Option.none<string>(),
  };
  const requested: Array<DocumentWindowOptions> = [];

  const answer = <A>(grant: () => A): Promise<A> =>
    Option.match(state.refusal, {
      onNone: () => Promise.resolve(grant()),
      onSome: (name) => {
        state.refusal = Option.none();
        return Promise.reject(new DOMException("refused", name));
      },
    });
  const closeWindow = () => {
    Option.map(state.window, (window) => window.close());
  };
  const closeVideo = () => {
    const floating = state.video;
    state.video = Option.none();
    Option.map(floating, (video) => video.dispatchEvent(new Event("leavepictureinpicture")));
  };
  const makeVideo = (): VideoLike => {
    const video: VideoLike & EventTarget = Object.assign(new EventTarget(), {
      requestPictureInPicture: () =>
        answer(() => {
          closeVideo();
          state.video = Option.some(video);
          return { width: 320, height: 180 };
        }),
    });
    return video;
  };

  const environment: Types.Mutable<PictureInPictureEnvironment> = {};
  if (options?.video !== false) {
    environment.video = {
      pictureInPictureEnabled: true,
      get pictureInPictureElement() {
        return Option.getOrNull(state.video);
      },
      exitPictureInPicture: () => {
        closeVideo();
        return Promise.resolve();
      },
    };
  }
  if (options?.document !== false) {
    environment.document = {
      requestWindow: (init = {}) =>
        answer(() => {
          closeWindow();
          requested.push(init);
          const window = new FakeWindow(options?.openDocument?.());
          state.window = Option.some(window);
          return window as unknown as Window;
        }),
    };
  }
  return {
    pictureInPicture: makePictureInPicture(environment),
    control: Control.of({
      video: makeVideo,
      floating: Effect.sync(() => ({
        video: Option.isSome(state.video),
        window: Option.exists(state.window, (window) => !window.closed),
      })),
      requested: Effect.sync(() => Array.copy(requested)),
      close: Effect.sync(() => {
        closeVideo();
        closeWindow();
      }),
      refuseNext: (name) =>
        Effect.sync(() => {
          state.refusal = Option.some(name);
        }),
    }),
  };
};

/**
 * Provides `PictureInPicture` over a fresh in-memory page, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { PictureInPicture } from "@thomasfosterau/effect-platform-browser"
 * import { TestPictureInPicture } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPictureInPicture.Control
 *   yield* control.refuseNext("NotAllowedError")
 *   return yield* Effect.flip(PictureInPicture.documentWindow())
 * })
 * Effect.runPromise(Effect.provide(Effect.scoped(program), TestPictureInPicture.layer())).then((error) =>
 *   console.log(error.reason), // "NotAllowed"
 * )
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<PictureInPicture | Control> =>
  Layer.syncContext(() => {
    const { pictureInPicture, control } = make(options);
    return Context.make(PictureInPicture, pictureInPicture).pipe(Context.add(Control, control));
  });
