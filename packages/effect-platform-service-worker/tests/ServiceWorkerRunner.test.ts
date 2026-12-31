import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as WorkerRunner from "effect/workers/WorkerRunner";
import { WorkerError, WorkerSpawnError } from "effect/workers/WorkerError";
import { onMessage } from "@thomasfosterau/effect-platform-service-worker/Events";
import {
  listen,
  make as makeWorker,
} from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import {
  CONNECT,
  layer,
  make,
  onConnect,
} from "@thomasfosterau/effect-platform-service-worker/ServiceWorkerRunner";

const settle = Effect.repeat(Effect.yieldNow, { times: 20 });

/**
 * Polls until `ready` holds: messages cross real `MessageChannel`s, so a fixed
 * wait is too short under load. No test sleeps to check that nothing arrives:
 * a later message's reply shows the earlier ones were handled.
 */
const until = (ready: () => boolean) =>
  Effect.sync(ready).pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("1 millis") }),
    Effect.timeout("2 seconds"),
  );

/** Whether `tab` has received at least `count` messages. */
const hasReceived = (tab: { readonly received: ReadonlyArray<unknown> }, count: number) =>
  tab.received.length >= count;

/** A page: one end of a channel, recording what the worker sent it. */
const page = () => {
  const { port1, port2 } = new MessageChannel();
  const received: Array<unknown> = [];
  port1.addEventListener("message", (event) => {
    received.push(event.data);
  });
  port1.start();
  return { port: port1, workerEnd: port2, received };
};

/** A connect event carrying `port`, whose `waitUntil` promises are kept. */
const connectEvent = (port: unknown, data: unknown = CONNECT) => {
  const extended: Array<Promise<unknown>> = [];
  const event = Object.assign(new Event("message"), {
    data,
    ports: [port],
    waitUntil: (promise: Promise<unknown>) => {
      extended.push(promise);
    },
  });
  return { event, extended };
};

describe("ServiceWorkerRunner", () => {
  it.live("answers each connected page on its own port", () =>
    Effect.gen(function* () {
      const self = new EventTarget();
      const runner = yield* make(self).start<string, string>();
      const fiber = yield* Effect.forkChild(
        runner.run((portId, request) => runner.send(portId, `${portId}:${request}`)),
      );
      yield* settle;
      const first = page();
      const second = page();
      self.dispatchEvent(connectEvent(first.workerEnd).event);
      self.dispatchEvent(connectEvent(second.workerEnd).event);
      yield* until(() => hasReceived(first, 1) && hasReceived(second, 1));
      first.port.postMessage([0, "a"], []);
      second.port.postMessage([0, "b"], []);
      yield* until(() => hasReceived(first, 2) && hasReceived(second, 2));
      expect(first.received).toEqual([[0], [1, "0:a"]]);
      expect(second.received).toEqual([[0], [1, "1:b"]]);
      yield* Fiber.interrupt(fiber);
      first.port.close();
      second.port.close();
    }),
  );

  it.live("holds the connect event open until the page disconnects", () =>
    Effect.gen(function* () {
      const self = new EventTarget();
      const runner = yield* make(self).start<string, string>();
      const handled: Array<string> = [];
      const fiber = yield* Effect.forkChild(
        runner.run<never, never, never>((_, request) => {
          handled.push(request);
        }),
      );
      yield* settle;
      const tab = page();
      const connected = connectEvent(tab.workerEnd);
      self.dispatchEvent(connected.event);
      yield* until(() => hasReceived(tab, 1));
      let released = false;
      void connected.extended[0]?.then(() => (released = true));
      tab.port.postMessage([0, "answered by a void handler"], []);
      yield* until(() => handled.length === 1);
      expect(released).toBe(false);
      tab.port.postMessage([1], []);
      expect(yield* Queue.take(runner.disconnects ?? (yield* Queue.make<number>()))).toBe(0);
      yield* until(() => released);
      expect(released).toBe(true);
      // A second close for the same page, or a message that is no request, is ignored.
      runner.sendUnsafe(0, "to nobody");
      yield* Fiber.interrupt(fiber);
      tab.port.close();
    }),
  );

  it.live("ignores messages that are not a connect, and logs a failed handler", () =>
    Effect.gen(function* () {
      const self = new EventTarget();
      const runner = yield* make(self).start<string, string>();
      const fiber = yield* Effect.forkChild(
        runner.run((portId, request) =>
          request === "fails" ? Effect.fail("handler failed") : runner.send(portId, request),
        ),
      );
      yield* settle;
      const tab = page();
      self.dispatchEvent(connectEvent(tab.workerEnd, "hello").event);
      self.dispatchEvent(connectEvent("not a port").event);
      self.dispatchEvent(new MessageEvent("message", { data: CONNECT }));
      // A page whose connect event cannot be extended still connects. Its port
      // delivers in order, so its one `[0]` shows the events before it were
      // ignored, and the reply to "ok" shows the two messages before it were.
      self.dispatchEvent(
        Object.assign(new Event("message"), { data: CONNECT, ports: [tab.workerEnd] }),
      );
      yield* until(() => hasReceived(tab, 1));
      expect(tab.received).toEqual([[0]]);
      tab.port.postMessage("not a runner message", []);
      tab.port.postMessage([0, "fails"], []);
      tab.port.postMessage([0, "ok"], []);
      yield* until(() => hasReceived(tab, 2));
      expect(tab.received).toEqual([[0], [1, "ok"]]);
      tab.workerEnd.dispatchEvent(new MessageEvent("messageerror"));
      expect(yield* Queue.take(runner.disconnects ?? (yield* Queue.make<number>()))).toBe(0);
      yield* Fiber.interrupt(fiber);
      tab.port.close();
    }),
  );

  it.effect("fails to build outside a service worker", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.provide(Effect.service(WorkerRunner.WorkerRunnerPlatform), layer),
      );
      expect(error.reason._tag).toBe("WorkerSpawnError");
    }),
  );
});

/** A schema for the worker's own messages, so a connect is distinguishable. */
const SkipWaiting = Schema.Struct({ type: Schema.Literal("SKIP_WAITING") });

/**
 * A worker served through `ServiceWorker.listen`: `onConnect` plus an
 * `onMessage`, over the platform of `self` and a layer that starts the
 * runner (echoing each request uppercased, prefixed with its port id). A
 * new one stands for a new start of the worker.
 */
const servingRunner = () => {
  const self = new EventTarget();
  const pending: Array<Promise<unknown>> = [];
  const logs: Array<string> = [];
  const handled: Array<string> = [];
  const logger = Logger.make(({ message }) => {
    logs.push(String(message));
  });
  const platform = make(self);
  const startRunner = Layer.effectDiscard(
    Effect.gen(function* () {
      const runner = yield* platform.start<string, string>();
      yield* Effect.forkScoped(
        runner.run((portId, request) => runner.send(portId, `${portId}:${request.toUpperCase()}`)),
      );
    }),
  );
  listen(
    self,
    makeWorker(
      onConnect,
      onMessage(SkipWaiting, (message) => Effect.sync(() => handled.push(message.type))),
    ),
    Layer.provideMerge(
      Layer.merge(Layer.succeed(WorkerRunner.WorkerRunnerPlatform, platform), startRunner),
      Logger.layer([logger]),
    ),
  );
  return {
    self,
    pending,
    logs,
    handled,
    /** Dispatches `event`, collecting its `waitUntil` promises in `extended` and `pending`. */
    dispatch: (event: Event, extended: Array<Promise<unknown>> = []): void => {
      self.dispatchEvent(
        Object.assign(event, {
          waitUntil: (promise: Promise<unknown>) => {
            pending.push(promise);
            extended.push(promise);
          },
        }),
      );
    },
    settled: Effect.tryPromise({ try: () => Promise.allSettled(pending), catch: String }),
  };
};

describe("onConnect", () => {
  it.live("serves a page that connects as the worker's first event, with no dropped warning", () =>
    Effect.gen(function* () {
      const worker = servingRunner();
      const tab = page();
      // The worker's first event is the page connecting: the layer is built
      // inside it, after the runner could have added its own listener.
      const connected = connectEvent(tab.workerEnd);
      worker.dispatch(connected.event, connected.extended);
      yield* until(() => hasReceived(tab, 1));
      expect(tab.received).toEqual([[0]]);
      tab.port.postMessage([0, "hello"], []);
      yield* until(() => hasReceived(tab, 2));
      expect(tab.received).toEqual([[0], [1, "0:HELLO"]]);
      // The worker's own messages still reach `onMessage`; only the garbage
      // one is dropped, not the connect.
      worker.dispatch(Object.assign(new Event("message"), { data: { type: "SKIP_WAITING" } }));
      worker.dispatch(Object.assign(new Event("message"), { data: "not a message" }));
      yield* until(
        () =>
          worker.handled.includes("SKIP_WAITING") &&
          worker.logs.filter((log) => log.includes("message dropped")).length === 1,
      );
      expect(worker.handled).toEqual(["SKIP_WAITING"]);
      // The connect event is held open until the page disconnects: the last
      // `waitUntil` promise it collected is the one the runner registered.
      let released = false;
      void connected.extended.at(-1)?.then(() => (released = true));
      yield* settle;
      expect(released).toBe(false);
      tab.port.postMessage([1], []);
      yield* until(() => released);
      yield* worker.settled;
      tab.port.close();
    }),
  );

  it.live("buffers pages that connect before the runner starts, and serves one connect once", () =>
    Effect.gen(function* () {
      const worker = servingRunner();
      const first = page();
      const second = page();
      worker.dispatch(connectEvent(first.workerEnd).event);
      worker.dispatch(connectEvent(second.workerEnd).event);
      yield* until(() => hasReceived(first, 1) && hasReceived(second, 1));
      first.port.postMessage([0, "a"], []);
      second.port.postMessage([0, "b"], []);
      yield* until(() => hasReceived(first, 2) && hasReceived(second, 2));
      expect(first.received).toEqual([[0], [1, "0:A"]]);
      expect(second.received).toEqual([[0], [1, "1:B"]]);
      // A page connecting after the runner started is served exactly once,
      // though both the handler and the runner's own listener see the event.
      const third = page();
      worker.dispatch(connectEvent(third.workerEnd).event);
      yield* until(() => hasReceived(third, 1));
      third.port.postMessage([0, "c"], []);
      yield* until(() => hasReceived(third, 2));
      expect(third.received).toEqual([[0], [1, "2:C"]]);
      // Disconnect every page, so the connect events settle.
      first.port.postMessage([1], []);
      second.port.postMessage([1], []);
      third.port.postMessage([1], []);
      yield* worker.settled;
      first.port.close();
      second.port.close();
      third.port.close();
    }),
  );

  it.live("buffers a connect until the runner starts, whenever that is", () =>
    Effect.gen(function* () {
      const self = new EventTarget();
      const pending: Array<Promise<unknown>> = [];
      const platform = make(self);
      // No layer starts the runner: the connect is buffered, and the test
      // starts the runner itself afterwards.
      listen(
        self,
        makeWorker(onConnect),
        Layer.succeed(WorkerRunner.WorkerRunnerPlatform, platform),
      );
      const tab = page();
      const connected = connectEvent(tab.workerEnd);
      self.dispatchEvent(
        Object.assign(connected.event, {
          waitUntil: (promise: Promise<unknown>) => {
            pending.push(promise);
          },
        }),
      );
      // The handler's effect ran and buffered the connection: the page is not
      // connected yet.
      yield* Effect.tryPromise({ try: () => Promise.all(pending), catch: String });
      yield* settle;
      expect(tab.received).toEqual([]);
      const runner = yield* platform.start<string, string>();
      const fiber = yield* Effect.forkChild(
        runner.run((portId, request) => runner.send(portId, `${portId}:${request.toUpperCase()}`)),
      );
      yield* until(() => hasReceived(tab, 1));
      expect(tab.received).toEqual([[0]]);
      tab.port.postMessage([0, "late"], []);
      yield* until(() => hasReceived(tab, 2));
      expect(tab.received).toEqual([[0], [1, "0:LATE"]]);
      tab.port.postMessage([1], []);
      yield* Fiber.interrupt(fiber);
      tab.port.close();
    }),
  );

  it.effect("ignores a connect for a platform that did not come from `make`", () =>
    Effect.gen(function* () {
      const self = new EventTarget();
      const foreign: WorkerRunner.WorkerRunnerPlatform["Service"] = {
        start: () =>
          Effect.fail(new WorkerError({ reason: new WorkerSpawnError({ message: "stub" }) })),
      };
      listen(
        self,
        makeWorker(onConnect),
        Layer.succeed(WorkerRunner.WorkerRunnerPlatform, foreign),
      );
      const pending: Array<Promise<unknown>> = [];
      const tab = page();
      self.dispatchEvent(
        Object.assign(connectEvent(tab.workerEnd).event, {
          waitUntil: (promise: Promise<unknown>) => {
            pending.push(promise);
          },
        }),
      );
      // The handler runs to completion without a connection state.
      expect(
        (yield* Effect.tryPromise({ try: () => Promise.allSettled(pending), catch: String })).map(
          (promiseSettledResult) => promiseSettledResult.status,
        ),
      ).toEqual(["fulfilled"]);
      yield* settle;
      expect(tab.received).toEqual([]);
      tab.port.close();
    }),
  );
});
