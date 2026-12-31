/**
 * Unit tests for `Browser`'s `Notifications`, driven through `BrowserTesting`'s
 * `TestNotifications` (and `TestPermissions` for the permission stream).
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Notifications } from "@thomasfosterau/effect-platform-browser";
import {
  observe,
  TestNotifications,
  TestPermissions,
} from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const run = <A, E>(
  effect: Effect.Effect<A, E, Notifications.Notifications | TestNotifications.Control>,
  options?: TestNotifications.Options,
) => Effect.provide(effect, TestNotifications.layer(options));

describe("Notifications.permission", () => {
  it.effect("reads Notification.permission live, and None without the API", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestNotifications.Control;
          const before = yield* Notifications.permission;
          yield* control.setPermission("denied");

          return { before, after: yield* Notifications.permission };
        }),
      );
      expect(result).toStrictEqual({
        before: Option.some("default"),
        after: Option.some("denied"),
      });
      const missing = TestNotifications.make({ supported: false });
      expect(missing.notifications.supported).toBe(false);
      expect(yield* missing.notifications.permission).toStrictEqual(Option.none());
    }),
  );
});

describe("Notifications.requestPermission", () => {
  it.effect("returns the user's answer, which becomes the permission", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const answer = yield* Notifications.requestPermission;

          return { answer, permission: yield* Notifications.permission };
        }),
        { answer: "denied" },
      );
      expect(result).toStrictEqual({ answer: "denied", permission: Option.some("denied") });
    }),
  );

  it.effect("keeps a granted permission, and prompts again with the new answer once reset", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestNotifications.Control;
          yield* control.setAnswer("denied");
          const kept = yield* Notifications.requestPermission;
          yield* control.setPermission("default");
          const asked = yield* Notifications.requestPermission;

          return { kept, asked, requests: yield* control.requests };
        }),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({ kept: "granted", asked: "denied", requests: 2 });
    }),
  );

  it.effect("fails NotAllowed without transient user activation, without prompting", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestNotifications.Control;
          const refused = yield* Effect.flip(Notifications.requestPermission);
          yield* control.setUserActivation(true);
          const answer = yield* Notifications.requestPermission;

          return { reason: refused.reason, answer, requests: yield* control.requests };
        }),
        { userActivation: false },
      );
      expect(result).toStrictEqual({ reason: "NotAllowed", answer: "granted", requests: 1 });
    }),
  );

  it.effect("fails Unsupported without the API, and maps a rejection", () =>
    Effect.gen(function* () {
      const missing = TestNotifications.make({ supported: false });
      const unsupported = yield* Effect.flip(missing.notifications.requestPermission);
      expect(unsupported).toMatchObject({
        _tag: "NotificationError",
        reason: "Unsupported",
        message: "notification: Unsupported",
      });
      const rejecting = Notifications.make({
        Notification: class extends EventTarget {
          static readonly permission = "default";
          static requestPermission = (): Promise<NotificationPermission> =>
            Promise.reject(new DOMException("no", "SecurityError"));
          close(): void {}
        },
      });
      const refused = yield* Effect.flip(rejecting.requestPermission);
      expect(refused.reason).toBe("NotAllowed");
    }),
  );
});

/** Android Chrome's `Notification`: present, but its constructor throws. */
class IllegalNotification extends EventTarget {
  static readonly permission = "granted";
  static requestPermission = (): Promise<NotificationPermission> => Promise.resolve("granted");
  constructor() {
    super();
    throw new TypeError("Illegal constructor");
  }
  close(): void {}
}

describe("Notifications.show", () => {
  it.effect("shows a notification for the scope, closing it when the scope closes", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestNotifications.Control;
          const closedDuring = yield* Effect.scoped(
            Effect.andThen(
              Notifications.show("Timer done", { body: "The rice is ready", tag: "timer" }),
              Effect.map(control.shown, (shown) => shown.map((entry) => entry.closed)),
            ),
          );
          const after = yield* control.shown;

          return {
            titles: after.map((entry) => entry.title),
            options: after[0]?.options,
            closedDuring,
            closedAfter: after.map((entry) => entry.closed),
          };
        }),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({
        titles: ["Timer done"],
        options: Option.some({ body: "The rice is ready", tag: "timer" }),
        closedDuring: [false],
        closedAfter: [true],
      });
    }),
  );

  it.effect("replays clicks to a late subscriber and ends the streams when closed", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.scoped(
          Effect.gen(function* () {
            const control = yield* TestNotifications.Control;
            const shown = yield* Notifications.show("New message");
            yield* control.click(0);
            const live = yield* Effect.forkChild(Stream.runCollect(shown.clicks));
            yield* control.click(0);
            yield* control.dismiss(0);
            yield* control.click(0);

            return {
              clicks: (yield* Fiber.join(live)).length,
              late: (yield* Stream.runCollect(shown.clicks)).length,
              closes: (yield* Stream.runCollect(shown.closes)).length,
            };
          }),
        ),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({ clicks: 2, late: 2, closes: 1 });
    }),
  );

  it.effect("closes early with close, and ends the streams", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.scoped(
          Effect.gen(function* () {
            const control = yield* TestNotifications.Control;
            const shown = yield* Notifications.show("Uploading");
            yield* shown.close;
            yield* shown.close;

            return {
              closes: (yield* Stream.runCollect(shown.closes)).length,
              closed: (yield* control.shown).map((entry) => entry.closed),
            };
          }),
        ),
        { permission: "granted" },
      );
      expect(result).toStrictEqual({ closes: 1, closed: [true] });
    }),
  );

  it.effect("fails the streams with Failed when the browser cannot show it", () =>
    Effect.gen(function* () {
      const error = yield* run(
        Effect.scoped(
          Effect.gen(function* () {
            const control = yield* TestNotifications.Control;
            const shown = yield* Notifications.show("Reminder");
            yield* control.fail(0);
            return yield* Effect.flip(Stream.runDrain(shown.clicks));
          }),
        ),
        { permission: "granted" },
      );
      expect(error.reason).toBe("Failed");
    }),
  );

  it.effect("ignores the events a notification fires after its error", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.scoped(
          Effect.gen(function* () {
            const control = yield* TestNotifications.Control;
            const shown = yield* Notifications.show("Reminder");
            yield* control.fail(0);
            yield* control.click(0);
            yield* control.fail(0);
            const clicks = yield* Effect.flip(Stream.runCollect(shown.clicks));

            return clicks.reason;
          }),
        ),
        { permission: "granted" },
      );
      expect(result).toBe("Failed");
    }),
  );

  it.effect("fails NotAllowed before a grant and Denied after a denial, showing nothing", () =>
    Effect.gen(function* () {
      const result = yield* run(
        Effect.gen(function* () {
          const control = yield* TestNotifications.Control;
          const pending = yield* Effect.flip(Effect.scoped(Notifications.show("x")));
          yield* control.setPermission("denied");
          const denied = yield* Effect.flip(Effect.scoped(Notifications.show("x")));

          return { pending: pending.reason, denied: denied.reason, shown: yield* control.shown };
        }),
      );
      expect(result).toStrictEqual({ pending: "NotAllowed", denied: "Denied", shown: [] });
    }),
  );

  it.effect("maps a constructor TypeError to InvalidData, and Unsupported without the API", () =>
    Effect.gen(function* () {
      const throwing = Notifications.make({
        Notification: IllegalNotification,
      });
      const invalid = yield* Effect.flip(Effect.scoped(throwing.show("x")));
      expect(invalid.reason).toBe("InvalidData");
      const missing = TestNotifications.make({ supported: false });
      const unsupported = yield* Effect.flip(Effect.scoped(missing.notifications.show("x")));
      expect(unsupported.reason).toBe("Unsupported");
    }),
  );
});

describe("Notifications.permissionChanges", () => {
  it.effect("follows the notifications permission status, reading prompt as default", () =>
    Effect.gen(function* () {
      const seen = yield* Effect.provide(
        Effect.gen(function* () {
          const control = yield* TestPermissions.Control;
          const fiber = yield* observe(Notifications.permissionChanges, 2);
          yield* control.set("notifications", "granted");
          return yield* Fiber.join(fiber);
        }),
        TestPermissions.layer(),
      );
      expect(seen).toStrictEqual(["default", "granted"]);
    }),
  );
});
