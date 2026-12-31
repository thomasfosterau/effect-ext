/** What `Rtc` promises of two peers in one place: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SocketApi from "@thomasfosterau/effect-ext/SocketApi";
import { Rtc } from "@thomasfosterau/effect-platform-browser";
import { WorkerMessaging } from "@thomasfosterau/effect-platform-worker-shared";

const signals = { send: Rtc.Signal, receive: Rtc.Signal };

/** Keeps both peers agreed over a `MessageChannel`. */
export const negotiate = Effect.fnUntraced(function* (polite: Rtc.Peer, impolite: Rtc.Peer) {
  const [near, far] = yield* WorkerMessaging.channel;
  yield* Effect.forkScoped(
    Rtc.perfectNegotiation(polite, WorkerMessaging.endpoint(near, signals), { polite: true }),
  );
  yield* Effect.forkScoped(
    Rtc.perfectNegotiation(impolite, WorkerMessaging.endpoint(far, signals), { polite: false }),
  );

  return { polite, impolite };
});

/** Two peers that keep themselves agreed. */
export const pair = Effect.flatMap(
  Effect.all([Rtc.peer(), Rtc.peer()], { concurrency: 1 }),
  ([polite, impolite]) => negotiate(polite, impolite),
);

/** The next channel the other peer opened. */
export const nextChannel = (peer: Rtc.Peer) =>
  Effect.flatMap(Stream.runHead(peer.channels), (channel) => Effect.fromOption(channel));

const Chat = SocketApi.make("chat", {
  client: Schema.Struct({ say: Schema.String }),
  server: Schema.Struct({ heard: Schema.String }),
});

/** Says `say` over the first peer's channel, and gives what the second heard back. */
const converse = (from: Rtc.Peer, to: Rtc.Peer, say: string) =>
  Effect.gen(function* () {
    const client = yield* SocketApi.client(Chat, yield* from.channel(say));
    const { label, socket } = yield* nextChannel(to);
    const server = yield* SocketApi.server(Chat, socket);
    yield* Effect.forkScoped(
      Stream.runForEach(server.messages, (message) =>
        server.send({ heard: `${label}: ${message.say}` }),
      ),
    );
    yield* client.send({ say });
    return yield* Stream.runHead(client.messages);
  });

/** Registers the contract over `layer`; `connects` is whether two peers can reach each other. */
export const rtcContract = <E>(
  label: string,
  layer: Layer.Layer<Rtc.Rtc, E>,
  connects = true,
): void => {
  describe(`Rtc contract (${label})`, () => {
    it.live.runIf(connects)(
      "connects two peers that both offer at once, and carries messages both ways",
      () =>
        Effect.gen(function* () {
          const { polite, impolite } = yield* pair;
          const heard = yield* Effect.all(
            [converse(polite, impolite, "hello"), converse(impolite, polite, "goodbye")],
            { concurrency: 2 },
          );
          expect(heard).toEqual([
            Option.some({ heard: "hello: hello" }),
            Option.some({ heard: "goodbye: goodbye" }),
          ]);
          const state = yield* Stream.runHead(
            Stream.filter(polite.connectionState, (current) => current === "connected"),
          );
          expect(state).toEqual(Option.some("connected"));
        }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live.runIf(connects)("ends a channel that either side closes, after what was sent", () =>
      Effect.gen(function* () {
        const { polite, impolite } = yield* pair;
        const received = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const { socket } = yield* nextChannel(impolite);
              const server = yield* SocketApi.server(Chat, socket);
              yield* server.send({ heard: "ready" });
              return yield* Stream.runCollect(server.messages);
            }),
          ),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const client = yield* SocketApi.client(Chat, yield* polite.channel("brief"));
            // Ending the stream closes the channel.
            yield* Stream.runForEach(Stream.take(client.messages, 1), () =>
              Effect.andThen(client.send({ say: "one" }), client.send({ say: "two" })),
            );
          }),
        );
        expect(yield* Fiber.join(received)).toEqual([{ say: "one" }, { say: "two" }]);
      }).pipe(Effect.scoped, Effect.provide(layer)),
    );

    it.live("ends every stream when a peer's scope closes", () =>
      Effect.gen(function* () {
        const streams = yield* Effect.scoped(
          Effect.gen(function* () {
            const peer = yield* Rtc.peer();
            yield* peer.channel("never opened");
            const ends = Effect.all(
              [
                Stream.runDrain(peer.iceCandidates),
                Stream.runDrain(peer.negotiationNeeded),
                Stream.runDrain(peer.connectionState),
                Stream.runDrain(peer.channels),
                Stream.runDrain(peer.tracks),
                peer.closed,
              ],
              { concurrency: "unbounded", discard: true },
            );
            return yield* Effect.forkDetach(ends, { startImmediately: true });
          }),
        );
        expect(yield* Fiber.join(streams)).toBeUndefined();
      }).pipe(Effect.provide(layer)),
    );
  });
};
