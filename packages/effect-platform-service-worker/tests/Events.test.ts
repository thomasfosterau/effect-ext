import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  type ExtendableEventLike,
  onEvent,
  onMessage,
  onPeriodicSync,
  onPush,
  onSync,
} from "@thomasfosterau/effect-platform-service-worker/Events";
import { make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { buggy, serving } from "./helpers.ts";

/** `PushMessageData.json` on a payload that is not JSON. */
const notJson = (): never => {
  throw new SyntaxError("Unexpected token");
};

describe("onMessage", () => {
  const Ping = Schema.Struct({ type: Schema.Literal("PING"), id: Schema.Finite });

  it.effect("runs the handler on a decoded message and drops the rest with a warning", () =>
    Effect.gen(function* () {
      const seen: Array<number> = [];
      const worker = serving(
        make(onMessage(Ping, (message) => Effect.sync(() => seen.push(message.id)))),
        Layer.empty,
      );
      worker.dispatch("message", { data: { type: "PING", id: 1 } });
      worker.dispatch("message", { data: { type: "PING", id: "one" } });
      worker.dispatch("message", { data: null });
      const outcomes = yield* worker.settled;
      expect(outcomes.map((outcome) => outcome.status)).toEqual([
        "fulfilled",
        "fulfilled",
        "fulfilled",
      ]);
      expect(seen).toEqual([1]);
      expect(worker.logs.filter((log) => log.includes("message dropped"))).toHaveLength(2);
    }),
  );

  it.effect("rejects waitUntil and logs when the handler fails", () =>
    Effect.gen(function* () {
      const worker = serving(
        make(onMessage(Ping, () => Effect.fail("handler failed"))),
        Layer.empty,
      );
      worker.dispatch("message", { data: { type: "PING", id: 1 } });
      const [outcome] = yield* worker.settled;
      expect(outcome?.status).toBe("rejected");
      expect(worker.logs.some((log) => log.includes("message failed"))).toBe(true);
    }),
  );
});

describe("onPush", () => {
  const Payload = Schema.Struct({ from: Schema.String });

  it.effect("decodes a JSON payload, and decodes `undefined` for a push without one", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const worker = serving(
        make(
          onPush(Schema.UndefinedOr(Payload), (payload) => Effect.sync(() => seen.push(payload))),
        ),
        Layer.empty,
      );
      worker.dispatch("push", { data: { json: () => ({ from: "ada" }) } });
      worker.dispatch("push", { data: null });
      yield* worker.settled;
      expect(seen).toEqual([{ from: "ada" }, undefined]);
    }),
  );

  it.effect("drops, with a warning, a payload that is not JSON or does not decode", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const worker = serving(
        make(onPush(Payload, (payload) => Effect.sync(() => seen.push(payload)))),
        Layer.empty,
      );
      worker.dispatch("push", { data: { json: notJson } });
      worker.dispatch("push", { data: { json: () => ({ from: 7 }) } });
      yield* worker.settled;
      expect(seen).toEqual([]);
      expect(worker.logs.filter((log) => log.includes("push dropped"))).toHaveLength(2);
    }),
  );
});

class Outbox extends Context.Service<Outbox, { readonly flush: Effect.Effect<void> }>()(
  "tests/Outbox",
) {}

describe("onSync", () => {
  it.effect("runs the handler for the tag, with the services every handler needs", () =>
    Effect.gen(function* () {
      const flushed: Array<boolean> = [];
      const worker = serving(
        make(
          onSync({
            outbox: (event) =>
              Outbox.use((outbox) =>
                Effect.andThen(
                  outbox.flush,
                  Effect.sync(() => flushed.push(event.lastChance)),
                ),
              ),
            other: () => Effect.void,
          }),
        ),
        Layer.succeed(Outbox, { flush: Effect.void }),
      );
      worker.dispatch("sync", { tag: "outbox", lastChance: true });
      yield* worker.settled;
      expect(flushed).toEqual([true]);
    }),
  );

  it.effect("rejects waitUntil when the handler fails, so the browser retries", () =>
    Effect.gen(function* () {
      const worker = serving(make(onSync({ outbox: () => Effect.fail("offline") })), Layer.empty);
      worker.dispatch("sync", { tag: "outbox", lastChance: false });
      const [outcome] = yield* worker.settled;
      expect(outcome?.status).toBe("rejected");
    }),
  );

  it.effect("logs and settles a tag with no handler, or one only inherited", () =>
    Effect.gen(function* () {
      const worker = serving(make(onSync({ outbox: () => Effect.void })), Layer.empty);
      worker.dispatch("sync", { tag: "unknown", lastChance: false });
      worker.dispatch("sync", { tag: "toString", lastChance: false });
      const outcomes = yield* worker.settled;
      expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(worker.logs.filter((log) => log.includes("sync with no handler"))).toHaveLength(2);
    }),
  );
});

describe("onPeriodicSync", () => {
  it.effect("runs the handler for the tag", () =>
    Effect.gen(function* () {
      const refreshed: Array<string> = [];
      const worker = serving(
        make(
          onPeriodicSync({
            "refresh-feed": (event) => Effect.sync(() => refreshed.push(event.tag)),
          }),
        ),
        Layer.empty,
      );
      worker.dispatch("periodicsync", { tag: "refresh-feed" });
      yield* worker.settled;
      expect(refreshed).toEqual(["refresh-feed"]);
    }),
  );
});

describe("onEvent", () => {
  it.effect("handles an event the package does not name, and a throw rejects waitUntil", () =>
    Effect.gen(function* () {
      interface DownloadEvent extends ExtendableEventLike {
        readonly id: string;
      }
      const seen: Array<string> = [];
      const worker = serving(
        make(
          onEvent("backgroundfetchsuccess", (event: DownloadEvent) =>
            event.id === "" ? buggy() : Effect.sync(() => seen.push(event.id)),
          ),
        ),
        Layer.empty,
      );
      worker.dispatch("backgroundfetchsuccess", { id: "film" });
      worker.dispatch("backgroundfetchsuccess", { id: "" });
      const outcomes = yield* worker.settled;
      expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "rejected"]);
      expect(seen).toEqual(["film"]);
    }),
  );
});
