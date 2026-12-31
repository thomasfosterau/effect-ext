import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  type CookieStoreManagerLike,
  CookieSubscriptions,
  memoryCookieSubscriptions,
  onCookieChange,
  subscribe,
  subscriptions,
  unsubscribe,
} from "@thomasfosterau/effect-platform-service-worker/CookieSubscriptions";
import type { CookieChange } from "@thomasfosterau/effect-platform-worker-shared/CookieStore";
import { make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { domError, serving } from "./helpers.ts";

/** A manager whose every call rejects with `cause`. */
const rejecting = (cause: unknown): CookieStoreManagerLike => ({
  subscribe: () => Promise.reject(cause),
  unsubscribe: () => Promise.reject(cause),
  getSubscriptions: () => Promise.reject(cause),
});

describe("CookieSubscriptions", () => {
  it.effect("subscribes once per subscription, lists them and unsubscribes", () =>
    Effect.gen(function* () {
      yield* subscribe([{ name: "session", url: "/" }, { url: "/app/" }, { url: "/app/" }]);
      yield* subscribe([
        { name: "session", url: "/" },
        { name: "theme", url: "/" },
      ]);
      expect(yield* subscriptions).toEqual([
        { name: Option.some("session"), url: "/" },
        { name: Option.none(), url: "/app/" },
        { name: Option.some("theme"), url: "/" },
      ]);
      yield* unsubscribe([{ name: "session", url: "/" }, { url: "/missing" }]);
      expect(yield* subscriptions).toEqual([
        { name: Option.none(), url: "/app/" },
        { name: Option.some("theme"), url: "/" },
      ]);
    }).pipe(Effect.provideService(CookieSubscriptions, Option.some(memoryCookieSubscriptions()))),
  );

  it.effect("reads a subscription the platform reports without a url as an empty url", () =>
    Effect.gen(function* () {
      const sparse: CookieStoreManagerLike = {
        ...memoryCookieSubscriptions(),
        getSubscriptions: () => Promise.resolve([{ name: "session" }]),
      };
      const read = yield* subscriptions.pipe(
        Effect.provideService(CookieSubscriptions, Option.some(sparse)),
      );
      expect(read).toEqual([{ name: Option.some("session"), url: "" }]);
    }),
  );

  it.effect("fails Unsupported without a manager, and maps rejections", () =>
    Effect.gen(function* () {
      const unsupported = yield* Effect.flip(subscriptions);
      expect([unsupported.operation, unsupported.reason]).toEqual(["subscriptions", "Unsupported"]);
      expect(unsupported.message).toBe("service-worker: cookie subscriptions: Unsupported");
      const invalid = yield* Effect.flip(
        subscribe([{ url: "https://elsewhere.example/" }]).pipe(
          Effect.provideService(
            CookieSubscriptions,
            Option.some(rejecting(new TypeError("outside the scope"))),
          ),
        ),
      );
      expect([invalid.operation, invalid.reason]).toEqual(["subscribe", "InvalidSubscription"]);
      const failed = yield* Effect.flip(
        unsubscribe([{ url: "/" }]).pipe(
          Effect.provideService(
            CookieSubscriptions,
            Option.some(rejecting(domError("AbortError"))),
          ),
        ),
      );
      expect([failed.operation, failed.reason]).toEqual(["unsubscribe", "Failed"]);
    }),
  );
});

describe("onCookieChange", () => {
  it.effect("hands each change to the handler inside waitUntil", () =>
    Effect.gen(function* () {
      const seen: Array<CookieChange> = [];
      const worker = serving(
        make(onCookieChange((change) => Effect.sync(() => seen.push(change)))),
        Layer.empty,
      );
      worker.dispatch("cookiechange", {
        changed: [{ name: "session", value: "abc" }],
        deleted: [{ name: "theme" }],
      });
      worker.dispatch("cookiechange", { changed: [{}] });
      worker.dispatch("cookiechange");
      const outcomes = yield* worker.settled;
      expect(Array.map(outcomes, (outcome) => outcome.status)).toEqual([
        "fulfilled",
        "fulfilled",
        "fulfilled",
      ]);
      expect(seen).toEqual([
        { changed: [{ name: "session", value: "abc" }], deleted: [{ name: "theme", value: "" }] },
        { changed: [{ name: "", value: "" }], deleted: [] },
        { changed: [], deleted: [] },
      ]);
    }),
  );
});
