/**
 * Unit tests for `Browser`'s `ScreenOrientation`, driven through
 * `BrowserTesting`'s `TestScreenOrientation` (and `TestFullscreen` for the
 * composed form).
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Fullscreen, ScreenOrientation } from "@thomasfosterau/effect-platform-browser";
import {
  observe,
  TestFullscreen,
  TestScreenOrientation,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const run = <A, E>(
  effect: Effect.Effect<A, E, ScreenOrientation.ScreenOrientation | TestScreenOrientation.Control>,
  options?: TestScreenOrientation.Options,
) => Effect.provide(effect, TestScreenOrientation.layer(options));

describe("ScreenOrientation readings", () => {
  it.effect("reads the orientation and follows each rotation", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestScreenOrientation.Control;
          const seen = yield* observe(ScreenOrientation.changes, 3);
          yield* control.rotate("landscape-primary");
          yield* control.rotate("landscape-primary");
          yield* control.rotate("landscape-secondary", 270);

          return { seen: yield* Fiber.join(seen), current: yield* ScreenOrientation.current };
        }),
      );
      expect(result).toStrictEqual({
        seen: [
          { type: "portrait-primary", angle: 0 },
          { type: "landscape-primary", angle: 90 },
          { type: "landscape-secondary", angle: 270 },
        ],
        current: Option.some({ type: "landscape-secondary", angle: 270 }),
      });
    }),
  );

  it.effect("emits a turn to the same type at another angle", () =>
    Effect.gen(function* () {
      const seen = yield* run(
        Effect.gen(function* () {
          const control = yield* TestScreenOrientation.Control;
          const fiber = yield* observe(ScreenOrientation.changes, 2);
          yield* control.rotate("portrait-primary", 180);
          return yield* Fiber.join(fiber);
        }),
      );
      expect(seen).toStrictEqual([
        { type: "portrait-primary", angle: 0 },
        { type: "portrait-primary", angle: 180 },
      ]);
    }),
  );

  it.effect("degrades without the API: None, an empty stream, Unsupported", () =>
    Effect.gen(function* () {
      const { orientation } = TestScreenOrientation.make({ supported: false });
      const result = yield* Effect.gen(function* () {
        return {
          type: yield* orientation.type,
          angle: yield* orientation.angle,
          changes: yield* Stream.runCollect(orientation.changes),
          lock: (yield* Effect.flip(Effect.scoped(orientation.lock("landscape")))).reason,
        };
      });
      expect({ supported: orientation.supported, ...result }).toStrictEqual({
        supported: false,
        type: Option.none(),
        angle: Option.none(),
        changes: [],
        lock: "Unsupported",
      });
    }),
  );
});

describe("ScreenOrientation.lock", () => {
  it.effect("locks for the scope and unlocks when it closes", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestScreenOrientation.Control;
          const during = yield* Effect.scoped(
            Effect.andThen(
              ScreenOrientation.ScreenOrientation.use((orientation) =>
                orientation.lock("landscape"),
              ),
              control.locked,
            ),
          );

          return { during, after: yield* control.locked };
        }),
      );
      expect(result).toStrictEqual({ during: Option.some("landscape"), after: Option.none() });
    }),
  );

  it.effect("refuses, then grants, as the double is told", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestScreenOrientation.Control;
          yield* control.setRefusal("SecurityError");
          const refused = yield* Effect.flip(
            Effect.scoped(
              ScreenOrientation.ScreenOrientation.use((options) => options.lock("portrait")),
            ),
          );
          yield* control.setRefusal();
          const locked = yield* Effect.scoped(
            Effect.andThen(
              ScreenOrientation.ScreenOrientation.use((options) => options.lock("portrait")),
              control.locked,
            ),
          );

          return { refused: refused.reason, locked };
        }),
      );
      expect(result).toStrictEqual({ refused: "NotAllowed", locked: Option.some("portrait") });
    }),
  );

  it.effect("maps each refusal onto its reason", () =>
    Effect.gen(function* () {
      const reasons = yield* Effect.forEach(
        ["NotSupportedError", "SecurityError", "AbortError"] as const,
        (refuse) => {
          const { orientation } = TestScreenOrientation.make({ refuse });
          return Effect.map(
            Effect.flip(Effect.scoped(orientation.lock("portrait"))),
            (error) => error.reason,
          );
        },
        { concurrency: 1 },
      );
      expect(reasons).toStrictEqual(["Unsupported", "NotAllowed", "Aborted"]);
      const { orientation } = TestScreenOrientation.make({ lockable: false });
      expect(orientation.supported).toBe(true);
      const missing = yield* Effect.flip(Effect.scoped(orientation.lock("portrait")));
      expect(missing.reason).toBe("Unsupported");
      const odd = ScreenOrientation.make(
        Object.assign(new EventTarget(), {
          type: "portrait-primary" as const,
          angle: 0,
          lock: () => Promise.reject(new DOMException("odd", "UnknownError")),
          unlock: () => {},
        }),
      );
      const failed = yield* Effect.flip(Effect.scoped(odd.lock("portrait")));
      expect(failed.reason).toBe("Failed");
    }),
  );
});

describe("ScreenOrientation.withLock", () => {
  it.effect("locks inside fullscreen, releasing both in reverse", () =>
    Effect.gen(function* () {
      const result = yield* Effect.provide(
        Effect.gen(function* () {
          const orientation = yield* TestScreenOrientation.Control;
          const fullscreen = yield* TestFullscreen.Control;
          const video = yield* fullscreen.element("video");
          const during = yield* Effect.all([orientation.locked, Fullscreen.element], {
            concurrency: 1,
          }).pipe(ScreenOrientation.withLock("landscape"), Fullscreen.withFullscreen(video));

          return {
            locked: during[0],
            fullscreen: Option.contains(during[1], video),
            after: [yield* orientation.locked, yield* Fullscreen.element],
          };
        }),
        Layer.merge(TestScreenOrientation.layer(), TestFullscreen.layer()),
      );
      expect(result).toStrictEqual({
        locked: Option.some("landscape"),
        fullscreen: true,
        after: [Option.none(), Option.none()],
      });
    }),
  );

  it.effect("does not run the effect when the lock is refused", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const error = yield* run(
        Effect.flip(
          ScreenOrientation.withLock(
            Effect.sync(() => ran.push("ran")),
            "landscape",
          ),
        ),
        { refuse: "NotSupportedError" },
      );
      expect(error.reason).toBe("Unsupported");
      expect(ran).toStrictEqual([]);
    }),
  );
});
