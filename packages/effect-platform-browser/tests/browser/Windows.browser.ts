/** The windows contract between this page and an iframe, and what only real windows show. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Windows } from "@thomasfosterau/effect-platform-browser";
import { windowsContract } from "../contract/Windows.contract.ts";

const contentWindow = (frame: HTMLIFrameElement) =>
  Effect.fromNullishOr(frame.contentWindow).pipe(Effect.orDie);

windowsContract(
  "iframe",
  Effect.gen(function* () {
    const script = new URL("./fixtures/windows-echo.ts", import.meta.url).href;
    const frame = yield* Windows.frame("about:blank", document.body, {
      srcdoc: `<script type="module" src="${script}"></script>`,
    });

    return {
      self: window,
      origin: location.origin,
      peer: yield* contentWindow(frame),
      peerOrigin: location.origin,
    };
  }),
  Windows.layer,
);

const Count = Schema.Struct({ count: Schema.Finite });

/** A page of another origin: sandboxed, so its origin is `"null"`. It counts up what it is sent. */
const COUNTER = `<script>onmessage = ({ data }) => parent.postMessage({ count: data.count + 1 }, "*")</script>`;

describe("Windows in the browser", () => {
  it.live("speaks with a page of another origin, and only when that origin is accepted", () =>
    Effect.gen(function* () {
      const frame = yield* Windows.frame("about:blank", document.body, {
        sandbox: "allow-scripts",
        srcdoc: COUNTER,
      });
      const peer = yield* contentWindow(frame);
      const counter = (acceptOrigins: ReadonlyArray<string>) =>
        Windows.endpoint(window, peer, {
          send: Count,
          receive: Count,
          targetOrigin: "*",
          allowAnyOrigin: true,
          acceptOrigins,
        });
      const refused = yield* Effect.forkScoped(
        Stream.runHead(counter([location.origin]).messages),
        { startImmediately: true },
      );
      const accepted = counter(["null"]);
      const counts = yield* accepted.subscribe;
      yield* accepted.send({ count: 1 });
      expect(yield* Stream.runHead(counts)).toStrictEqual(Option.some({ count: 2 }));
      expect(refused.pollUnsafe()).toBeUndefined();
    }),
  );

  it.live("a frame loads, and goes with its scope", () =>
    Effect.gen(function* () {
      const attributes = { title: "about nothing" };
      const frame = yield* Effect.scoped(
        Effect.tap(Windows.frame("about:blank", document.body, attributes), (element) =>
          Effect.sync(() =>
            expect([element.isConnected, element.title]).toStrictEqual([true, "about nothing"]),
          ),
        ),
      );
      expect(frame.isConnected).toBe(false);
    }),
  );

  it.live("a popup closes with its scope, and closed sees it", ({ skip }) =>
    Effect.gen(function* () {
      const watching = yield* Effect.scoped(
        Effect.gen(function* () {
          const popup = yield* Windows.popup("about:blank", { features: "popup" });
          expect(popup.closed).toBe(false);
          return yield* Effect.forkChild(Windows.closed(popup));
        }),
      ).pipe(
        Effect.catchIf(
          (error) => error.reason === "NotAllowed",
          () => Effect.sync(() => skip("this browser blocks a popup without a user gesture")),
        ),
      );
      yield* Fiber.join(watching);
    }).pipe(Effect.provide(Windows.layer)),
  );

  it.live("a page that is not in a cross-site iframe has storage access", () =>
    Effect.gen(function* () {
      expect(yield* Windows.storageAccess.has).toBe(true);
    }).pipe(Effect.provide(Windows.layer)),
  );
});
