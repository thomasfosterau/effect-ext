/**
 * What `Windows` promises of a conversation between two pages: run between
 * the double's two windows under Node, and between a page and an iframe in
 * each browser. The other page runs `echo`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as WorkerMessaging from "@thomasfosterau/effect-platform-worker-shared/WorkerMessaging";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Windows } from "@thomasfosterau/effect-platform-browser";
import { Wire } from "../browser/fixtures/echo.ts";

export interface Subject {
  /** The window under test, and its own origin. */
  readonly self: EventTarget;
  readonly origin: string;
  /** The other page, which is running `echo` or is about to. */
  readonly peer: Windows.PeerLike;
  readonly peerOrigin: string;
}

const attached = Effect.sleep("20 millis");

/** Registers the contract; `open` starts the other page, and `layer` is the service of this one. */
export const windowsContract = <R>(
  label: string,
  open: Effect.Effect<Subject, Windows.WindowError, R | Scope.Scope>,
  layer: Layer.Layer<R | Windows.Windows>,
): void => {
  describe(`Windows contract (${label})`, () => {
    it.live("connect hands over a port that both pages speak through", () =>
      Effect.gen(function* () {
        const { peer, peerOrigin } = yield* open;
        const port = yield* Windows.connect(peer, {
          targetOrigin: peerOrigin,
          acceptOrigins: [`${peerOrigin}/`],
        });
        const page = WorkerMessaging.endpoint(port, { send: Wire.Ask, receive: Wire.Answer });
        const answers = yield* page.subscribe;
        yield* page.send({ ask: 21 });
        expect(yield* Stream.runHead(answers)).toStrictEqual(Option.some({ answer: 42 }));
      }).pipe(Effect.provide(layer)),
    );

    it.live("connect does not take a page of another origin", () =>
      Effect.gen(function* () {
        const { peer, peerOrigin } = yield* open;
        const elsewhere = "https://elsewhere.example";
        const connected = yield* Effect.forEach(
          [
            { targetOrigin: peerOrigin, acceptOrigins: [elsewhere] },
            { targetOrigin: elsewhere, acceptOrigins: [peerOrigin] },
          ],
          (origins) => Effect.timeoutOption(Windows.connect(peer, origins), "300 millis"),
          { concurrency: "unbounded" },
        );
        expect(Array.map(connected, Option.isSome)).toStrictEqual([false, false]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("fails InvalidOrigin for a target that is not an origin", () =>
      Effect.gen(function* () {
        const { peer } = yield* open;
        const connecting = Windows.connect(peer, { targetOrigin: "nowhere", acceptOrigins: [] });
        expect((yield* Effect.flip(connecting)).reason).toBe("InvalidOrigin");
      }).pipe(Effect.provide(layer)),
    );

    it.live("an endpoint ignores a message from a window that is not its peer", () =>
      Effect.gen(function* () {
        const { self, origin, peer, peerOrigin } = yield* open;
        const page = Windows.endpoint(self, peer, {
          send: Wire.Ask,
          receive: Wire.Answer,
          targetOrigin: peerOrigin,
          acceptOrigins: () => true,
        });
        const heard = yield* Effect.forkScoped(Stream.runHead(page.messages));
        yield* attached;
        const forged = { data: { answer: 1 }, origin, source: null, ports: [] };
        self.dispatchEvent(Object.assign(new Event("message"), forged));
        yield* attached;
        expect(heard.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(heard);
      }).pipe(Effect.provide(layer)),
    );
  });
};
