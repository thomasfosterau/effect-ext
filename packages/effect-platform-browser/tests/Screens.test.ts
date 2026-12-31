import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Fullscreen, Screens } from "@thomasfosterau/effect-platform-browser";
import {
  observe,
  TestFullscreen,
  TestScreens,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const labels = ({ screens, current }: Screens.ScreensState) => ({
  screens: Array.map(screens, (screen) => screen.label),
  current: current.label,
});
const refusal = Effect.map(Effect.flip(Stream.runDrain(Screens.details)), ({ reason }) => reason);

it.effect("follows screens plugged in and the window moving, and then stops listening", () =>
  Effect.gen(function* () {
    const control = yield* TestScreens.Control;
    const seen = yield* observe(Screens.details, 4);
    const during = yield* control.listeners;
    yield* control.plug([{ label: "Laptop" }, { label: "Projector" }]);
    yield* control.move(1);
    yield* control.move(9);
    expect({
      seen: Array.map(yield* Fiber.join(seen), labels),
      extended: yield* Screens.isExtended,
      listeners: [during, yield* control.listeners],
    }).toStrictEqual({
      seen: [
        { screens: ["Screen 1"], current: "Screen 1" },
        { screens: ["Laptop", "Projector"], current: "Laptop" },
        { screens: ["Laptop", "Projector"], current: "Projector" },
        { screens: ["Laptop", "Projector"], current: "Laptop" },
      ],
      extended: true,
      listeners: [2, 0],
    });
  }).pipe(Effect.provide(TestScreens.layer())),
);

it.effect("reads each screen as it is, not as it later becomes", () =>
  Effect.gen(function* () {
    const live = {
      label: "Laptop",
      isPrimary: true,
      isInternal: true,
      left: 0,
      top: 0,
      width: 1440,
      height: 900,
      availLeft: 0,
      availTop: 25,
      availWidth: 1440,
      availHeight: 875,
      devicePixelRatio: 2,
    };
    const details = Object.assign(new EventTarget(), { screens: [live], currentScreen: live });
    const screens = Screens.make({
      isExtended: () => false,
      getScreenDetails: () => Promise.resolve(details),
    });
    const seen = yield* observe(screens.details, 2);
    details.dispatchEvent(new Event("currentscreenchange"));
    live.width = 1920;
    details.dispatchEvent(new Event("currentscreenchange"));
    const widths = Array.map(yield* Fiber.join(seen), ({ current }) => [
      current.width,
      current.source === live,
    ]);
    expect(widths).toStrictEqual([
      [1440, true],
      [1920, true],
    ]);
  }),
);

it.effect("shows an element fullscreen on the screen it is given", () =>
  Effect.gen(function* () {
    const requests: Array<unknown> = [];
    const slides = {
      requestFullscreen: (options?: FullscreenOptions) => {
        requests.push(options);
        return Promise.resolve();
      },
    };
    const state = yield* Effect.fromOption(
      yield* Stream.runHead(Screens.details),
      () => "no screens",
    );
    yield* Effect.void.pipe(
      Fullscreen.withFullscreen(slides, { navigationUI: "hide", screen: state.current }),
    );
    yield* Effect.void.pipe(Fullscreen.withFullscreen(slides, { navigationUI: "hide" }));
    expect(requests).toStrictEqual([
      { navigationUI: "hide", screen: state.current.source },
      { navigationUI: "hide" },
    ]);
  }).pipe(Effect.provide([TestScreens.layer(), TestFullscreen.layer()])),
);

it.effect("fails NotAllowed until the user grants the permission", () =>
  Effect.gen(function* () {
    const control = yield* TestScreens.Control;
    const refused = yield* refusal;
    yield* control.setAllowed(true);
    const state = yield* Stream.runHead(Screens.details);
    expect([refused, Option.map(state, labels)]).toStrictEqual([
      "NotAllowed",
      Option.some({ screens: ["A", "B"], current: "B" }),
    ]);
  }).pipe(
    Effect.provide(
      TestScreens.layer({ allow: false, screens: [{ label: "A" }, { label: "B" }], current: 1 }),
    ),
  ),
);

it.effect("fails Unsupported without getScreenDetails", () =>
  Effect.gen(function* () {
    expect((yield* Screens.Screens).supported).toBe(false);
    expect(yield* Screens.isExtended).toBe(false);
    expect(yield* refusal).toBe("Unsupported");
  }).pipe(Effect.provide(TestScreens.layer({ supported: false }))),
);
