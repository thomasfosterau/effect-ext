/**
 * Two pretend windows, each with an origin, for testing both sides of a
 * conversation under Node. Messages are cloned, arrive later, and only
 * at the origin they were sent to, as in a browser.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { make as makeWindows, type PopupLike, type WindowLike, Windows } from "../Windows.ts";

/**
 * The pair to pretend.
 *
 * - `self` / `other` — their origins. `other` is the window that `self`'s
 *   `popup` opens, whatever the URL.
 * - `popups` — `"blocked"` makes `popup` fail `NotAllowed`.
 * - `storageAccess` — whether both have it: `"prompt"` (the default) grants
 *   it when asked, and `"denied"` refuses.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly self: string;
  readonly other: string;
  readonly popups?: "allowed" | "blocked";
  readonly storageAccess?: "granted" | "prompt" | "denied";
}

/**
 * One of the two windows, from the inside.
 *
 * - `windows` — its `Windows` service.
 * - `window` — what it listens on, for `Windows.endpoint`'s `self`.
 * - `peer` — the other window as this one sees it: what `window.opener` or a
 *   `contentWindow` would be.
 *
 * @since 0.15.0
 * @category models
 */
export interface TestWindow {
  readonly origin: string;
  readonly windows: Windows["Service"];
  readonly window: WindowLike & EventTarget;
  readonly peer: PopupLike;
}

/**
 * A popup that was asked for, blocked or not.
 *
 * @since 0.15.0
 * @category models
 */
export interface Opened {
  readonly url: string;
  readonly name: string;
  readonly features?: string;
}

/**
 * What {@link make} builds: both windows, and every popup asked for.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly self: TestWindow;
  readonly other: TestWindow;
  readonly opened: ReadonlyArray<Opened>;
}

/**
 * The {@link Fixture} behind {@link layer}.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<Control, Fixture>()(
  "@thomasfosterau/effect-platform-browser/BrowserTesting/WindowsControl",
) {}

/**
 * Builds two windows that can reach each other.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { self, opened } = TestWindows.make({
 *   self: "https://app.example",
 *   other: "https://auth.example",
 * })
 * const program = Effect.scoped(self.windows.popup("https://auth.example/sign-in"))
 * Effect.runPromise(program).then((popup) => console.log(opened.length, popup.closed)) // 1 true
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options: Options): Fixture => {
  const opened: Array<Opened> = [];
  const state = { closed: false };

  const targetOf = (peer: () => PopupLike): WindowLike & EventTarget =>
    Object.assign(new EventTarget(), {
      open: (url: string, name: string, features?: string) => {
        opened.push({ url, name, ...(features === undefined ? undefined : { features }) });
        if (options.popups === "blocked") return null;
        state.closed = false;
        return peer();
      },
    });

  /** `to`, as the window at `origin` sees it; `back` is that window, as `to` sees it. */
  const peerOf = (
    to: EventTarget,
    toOrigin: string,
    origin: string,
    back: () => PopupLike,
  ): PopupLike => ({
    get closed() {
      return state.closed;
    },
    close: () => {
      state.closed = true;
    },
    postMessage: (message, targetOrigin, transfer = []) => {
      if (targetOrigin !== "*" && !URL.canParse(targetOrigin)) {
        throw new DOMException(`Invalid target origin '${targetOrigin}'`, "SyntaxError");
      }
      const { data, ports } = structuredClone({ data: message, ports: transfer }, { transfer });
      if (targetOrigin !== "*" && new URL(targetOrigin).origin !== toOrigin) return;
      queueMicrotask(() =>
        to.dispatchEvent(
          Object.assign(new Event("message"), { data, ports, origin, source: back() }),
        ),
      );
    },
  });

  const selfWindow = targetOf(() => otherSeenBySelf);
  const otherWindow = targetOf(() => selfSeenByOther);
  const otherSeenBySelf = peerOf(otherWindow, options.other, options.self, () => selfSeenByOther);
  const selfSeenByOther = peerOf(selfWindow, options.self, options.other, () => otherSeenBySelf);

  const access = { granted: options.storageAccess === "granted" };
  const document = {
    hasStorageAccess: () => Promise.resolve(access.granted),
    requestStorageAccess: () => {
      if (options.storageAccess === "denied") {
        return Promise.reject(new DOMException("refused", "NotAllowedError"));
      }
      access.granted = true;
      return Promise.resolve();
    },
  };

  return {
    self: {
      origin: options.self,
      windows: makeWindows({ window: selfWindow, document }),
      window: selfWindow,
      peer: otherSeenBySelf,
    },
    other: {
      origin: options.other,
      windows: makeWindows({ window: otherWindow, document }),
      window: otherWindow,
      peer: selfSeenByOther,
    },
    opened,
  };
};

/**
 * Provides `self`'s `Windows` over a fresh pair, and the {@link Control} that
 * reaches the other. By default `self` is `https://self.example` and the
 * other `https://other.example`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 * import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.andThen(Windows.storageAccess.request, Windows.storageAccess.has)
 * Effect.runPromise(Effect.provide(program, TestWindows.layer())).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Partial<Options>): Layer.Layer<Windows | Control> =>
  Layer.effectContext(
    Effect.sync(() => {
      const fixture = make({
        self: "https://self.example",
        other: "https://other.example",
        ...options,
      });
      return Context.make(Windows, fixture.self.windows).pipe(Context.add(Control, fixture));
    }),
  );
