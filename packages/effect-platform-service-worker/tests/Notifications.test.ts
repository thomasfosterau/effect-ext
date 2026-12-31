/**
 * Unit tests for `Notifications`' registration notifications:
 * `showNotification`, `getNotifications` over a stub `Registration`, and
 * the `notificationclick` / `notificationclose` handlers.
 */

import { describe, expect, it } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  getNotifications,
  onNotificationClick,
  onNotificationClose,
  type PersistentNotificationLike,
  Registration,
  type ServiceWorkerRegistrationLike,
  showNotification,
} from "@thomasfosterau/effect-platform-service-worker/Notifications";
import { make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { serving } from "./helpers.ts";

/** An in-memory registration that records what it was asked to show. */
const stubRegistration = (
  reject?: unknown,
): ServiceWorkerRegistrationLike & { readonly shown: Array<PersistentNotificationLike> } => {
  const shown: Array<PersistentNotificationLike> = [];
  return {
    shown,
    showNotification: (title, options) => {
      if (reject !== undefined) return Promise.reject(reject);
      shown.push({
        title,
        tag: options?.tag ?? "",
        body: options?.body ?? "",
        data: options?.data ?? null,
        close: () => {
          shown.splice(
            shown.findIndex((entry) => entry.title === title),
            1,
          );
        },
      });
      return Promise.resolve();
    },
    getNotifications: (filter) =>
      Promise.resolve(
        shown.filter((entry) => filter?.tag === undefined || entry.tag === filter.tag),
      ),
  };
};

const notified = (data: unknown, action = "") => ({
  notification: { title: "t", tag: "", body: "", data, close: () => {} },
  action,
});

describe("showNotification / getNotifications", () => {
  it("shows through the registration and lists by tag", async () => {
    const registration = stubRegistration();
    const titles = await Effect.runPromise(
      Effect.gen(function* () {
        yield* showNotification("Chat", { tag: "chat", body: "hi", data: { room: "general" } });
        yield* showNotification("Build", { tag: "ci" });
        const chat = yield* getNotifications({ tag: "chat" });
        const all = yield* getNotifications();

        return { chat: chat.map((entry) => entry.title), all: all.length, data: chat[0]?.data };
      }).pipe(Effect.provideService(Registration, Option.some(registration))),
    );
    expect(titles).toStrictEqual({ chat: ["Chat"], all: 2, data: { room: "general" } });
  });

  it("fails Unsupported without a registration (outside a worker by default)", async () => {
    const outside = await Effect.runPromise(Effect.flip(showNotification("x")));
    expect(outside).toMatchObject({
      _tag: "ShowNotificationError",
      operation: "show",
      reason: "Unsupported",
      message: "service-worker: show notification: Unsupported",
    });
    const none = await Effect.runPromise(
      Effect.flip(getNotifications().pipe(Effect.provideService(Registration, Option.none()))),
    );
    expect([none.operation, none.reason]).toStrictEqual(["get", "Unsupported"]);
  });

  it.each([
    [new DOMException("no", "NotAllowedError"), "NotAllowed"],
    [new TypeError("No notification permission has been granted"), "InvalidData"],
    [new DOMException("clone", "DataCloneError"), "InvalidData"],
    [new DOMException("odd", "UnknownError"), "Failed"],
  ] as const)("maps a %s rejection to %s", async (rejection, reason) => {
    const error = await Effect.runPromise(
      Effect.flip(
        showNotification("x").pipe(
          Effect.provideService(Registration, Option.some(stubRegistration(rejection))),
        ),
      ),
    );
    expect(error.reason).toBe(reason);
    expect(error.cause).toBe(rejection);
  });
});

describe("notification handlers", () => {
  const Chat = Schema.Struct({ room: Schema.String });

  it("runs a click handler on decoded data inside waitUntil, and drops the rest", async () => {
    const seen: Array<readonly [string, string]> = [];
    const worker = serving(
      make(
        onNotificationClick(Chat, (data, event) =>
          Effect.sync(() => seen.push([data.room, event.action ?? ""])),
        ),
      ),
      Layer.empty,
    );
    worker.dispatch("notificationclick", notified({ room: "general" }, "reply"));
    worker.dispatch("notificationclick", notified({ room: 1 }));
    worker.dispatch("notificationclick", notified(null));
    await Promise.all(worker.pending);
    expect(worker.pending).toHaveLength(3);
    expect(seen).toStrictEqual([["general", "reply"]]);
  });

  it("runs close handlers too", async () => {
    const dismissed: Array<unknown> = [];
    const worker = serving(
      make(onNotificationClose(Schema.Finite, (data) => Effect.sync(() => dismissed.push(data)))),
      Layer.empty,
    );
    worker.dispatch("notificationclose", notified(7));
    await Promise.all(worker.pending);
    expect(dismissed).toStrictEqual([7]);
  });

  it("shows a follow-up notification from a click, through the provided registration", async () => {
    const registration = stubRegistration();
    const worker = serving(
      make(onNotificationClick(Chat, (data) => showNotification(`Opened ${data.room}`))),
      Layer.succeed(Registration, Option.some(registration)),
    );
    worker.dispatch("notificationclick", notified({ room: "general" }));
    await Promise.all(worker.pending);
    expect(registration.shown.map((entry) => entry.title)).toStrictEqual(["Opened general"]);
  });
});
