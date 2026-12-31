/**
 * Unit tests for `ViewTransitions` over a fake `startViewTransition`. The
 * browsers' own is in `tests/browser/ViewTransitions.browser.ts`.
 */
import { describe, expect, it, vi } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Navigation, ViewTransitions } from "@thomasfosterau/effect-platform-browser";
import { TestNavigation } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

type Start = Required<
  ViewTransitions.ViewTransitionsEnvironment["document"]
>["startViewTransition"];

/** A document whose transitions run the update a microtask later, as a browser runs it a frame later. */
const fake = (options: { readonly takesTypes?: boolean; readonly hidden?: boolean } = {}) => {
  const log: Array<string> = [];
  const startViewTransition: Start = (argument) => {
    if (!Predicate.isFunction(argument) && options.takesTypes === false) {
      throw new TypeError("parameter 1 is not of type 'Function'");
    }
    const update = Predicate.isFunction(argument) ? argument : argument.update;
    const types = Predicate.isFunction(argument) ? [] : argument.types;
    log.push(`start ${Array.join(types, ",")}`);
    const state = { skipped: false };
    const updateCallbackDone = Promise.resolve().then(update);
    const ready = updateCallbackDone.then(() => {
      if (options.hidden === true) throw new DOMException("hidden", "InvalidStateError");
      if (state.skipped) throw new DOMException("skipped", "AbortError");
      return undefined;
    });
    return {
      updateCallbackDone,
      ready,
      finished: ready.then(() => void log.push("finished")),
      types,
      skipTransition: () => {
        state.skipped = true;
        log.push("skip");
      },
    };
  };
  const window = new EventTarget();
  return {
    log,
    window,
    transitions: ViewTransitions.make({ document: { startViewTransition }, window }),
  };
};

/** A document that refuses to start a transition. */
const refusing: ViewTransitions.ViewTransitionsEnvironment["document"] = {
  startViewTransition: () => {
    throw new DOMException("no document", "InvalidStateError");
  },
};

/** Whether the ambient layer supports transitions where `document` is this one. */
const supportedOver = (document: ViewTransitions.ViewTransitionsEnvironment["document"]) =>
  Effect.sync(() => vi.stubGlobal("document", document)).pipe(
    Effect.andThen(
      Effect.provide(
        ViewTransitions.ViewTransitions.use(({ supported }) => Effect.succeed(supported)),
        ViewTransitions.layer,
      ),
    ),
    Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())),
  );

/** Counts its runs and answers with the count. */
const counted = () => {
  const state = { runs: 0 };
  return Effect.sync(() => {
    state.runs += 1;
    return state.runs;
  });
};

describe("ViewTransitions.transition", () => {
  it.effect("runs the update once, with and without the API", () =>
    Effect.gen(function* () {
      const { transitions, log } = fake();
      expect(yield* transitions.transition(counted(), { types: ["back"] })).toBe(1);
      yield* transitions.ready;
      yield* transitions.finished;
      expect(log).toStrictEqual(["start back", "finished"]);
      const plain = yield* ViewTransitions.ViewTransitions;
      expect(yield* plain.transition(counted())).toBe(1);
      yield* plain.ready;
      yield* plain.finished;
      expect([transitions.supported, plain.supported]).toStrictEqual([true, false]);
    }).pipe(Effect.provide(ViewTransitions.layer)),
  );

  it.effect("runs without types where the browser does not take them", () =>
    Effect.gen(function* () {
      const { transitions, log } = fake({ takesTypes: false });
      expect(yield* transitions.transition(counted(), { types: ["back"] })).toBe(1);
      expect(log[0]).toBe("start ");
    }),
  );

  it.effect("fails with the update's own error", () =>
    Effect.gen(function* () {
      const { transitions } = fake();
      expect(yield* Effect.flip(transitions.transition(Effect.fail("render" as const)))).toBe(
        "render",
      );
      expect((yield* Effect.flip(transitions.ready)).reason).toBe("Failed");
      yield* transitions.finished;
    }),
  );

  it.effect("fails when the transition cannot start", () =>
    Effect.gen(function* () {
      const transitions = ViewTransitions.make({
        document: refusing,
        window: new EventTarget(),
      });
      const errors = [
        yield* Effect.flip(transitions.transition(counted())),
        yield* Effect.flip(transitions.transition(counted(), { types: ["a"] })),
      ];
      expect(Array.map(errors, (error) => error.message)).toStrictEqual([
        "view transition: InvalidState",
        "view transition: InvalidState",
      ]);
      yield* transitions.ready;
      yield* transitions.finished;
    }),
  );

  it.effect("interrupting it interrupts the update, waits for it, and skips", () =>
    Effect.gen(function* () {
      const { transitions, log } = fake();
      const started = yield* Queue.unbounded<void>();
      const update = Queue.offer(started, undefined).pipe(
        Effect.andThen(Effect.never),
        Effect.onInterrupt(() =>
          Effect.andThen(
            Effect.yieldNow,
            Effect.sync(() => log.push("update interrupted")),
          ),
        ),
      );
      const fiber = yield* Effect.forkChild(transitions.transition(update));
      yield* Queue.take(started);
      yield* Fiber.interrupt(fiber);
      expect(log).toStrictEqual(["start ", "skip", "update interrupted"]);
    }),
  );

  it.effect("ready says why a transition did not animate", () =>
    Effect.gen(function* () {
      const { transitions } = fake({ hidden: true });
      yield* transitions.transition(Effect.void);
      expect((yield* Effect.flip(transitions.ready)).reason).toBe("InvalidState");
    }),
  );
});

describe("ViewTransitions.layer", () => {
  it.effect("reads the ambient document", () =>
    Effect.gen(function* () {
      expect(yield* supportedOver(refusing)).toBe(true);
      expect(yield* supportedOver({})).toBe(false);
    }),
  );
});

describe("ViewTransitions across documents", () => {
  it.effect("streams the transitions into and out of the page", () =>
    Effect.gen(function* () {
      const { transitions, window } = fake();
      const reveals = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(transitions.reveals, 1)),
        { startImmediately: true },
      );
      const swaps = yield* Effect.forkChild(Stream.runCollect(Stream.take(transitions.swaps, 3)), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      const viewTransition = { types: ["forward"] };
      const events = [
        Object.assign(new Event("pagereveal"), { viewTransition: null }),
        Object.assign(new Event("pagereveal"), { viewTransition }),
        Object.assign(new Event("pageswap"), {
          viewTransition,
          activation: { entry: { url: "https://example.com/next" } },
        }),
        Object.assign(new Event("pageswap"), {
          viewTransition,
          activation: { entry: { url: null } },
        }),
        Object.assign(new Event("pageswap"), { viewTransition: {} }),
      ];
      Array.forEach(events, (event) => window.dispatchEvent(event));
      expect(yield* Fiber.join(reveals)).toStrictEqual([{ types: ["forward"] }]);
      expect(
        Array.map(yield* Fiber.join(swaps), ({ to }) => Option.map(to, (url) => url.pathname)),
      ).toStrictEqual([Option.some("/next"), Option.none(), Option.none()]);
    }),
  );

  it.effect("is empty without a document", () =>
    Effect.gen(function* () {
      const { reveals, swaps } = ViewTransitions.make();
      expect(yield* Stream.runCollect(Stream.merge(reveals, swaps))).toStrictEqual([]);
    }),
  );
});

describe("Navigation.intercept with viewTransition", () => {
  it.effect("animates each route it renders, forward and back", () => {
    const { transitions, log } = fake();
    return Effect.gen(function* () {
      const from: Array<string> = [];
      yield* Navigation.intercept(
        (destination) => {
          Option.map(destination.from, (url) => from.push(url.pathname));
          return destination.url.pathname === "/plain"
            ? Option.none()
            : Option.some(Effect.sync(() => log.push(`render ${destination.url.pathname}`)));
        },
        { viewTransition: ({ direction }) => [direction] },
      );
      yield* Navigation.navigate("/a");
      yield* Navigation.navigate("/plain");
      yield* Navigation.navigate("/b", { replace: true });
      yield* Navigation.back;
      yield* Navigation.forward;
      yield* transitions.finished;
      expect(Array.filter(log, (line) => line !== "finished")).toStrictEqual([
        "start forward",
        "render /a",
        "start none",
        "render /b",
        "start back",
        "render /a",
        "start forward",
        "render /b",
      ]);
      expect(from).toStrictEqual(["/", "/a", "/plain", "/b", "/a"]);
    }).pipe(
      Effect.provideService(ViewTransitions.ViewTransitions, transitions),
      Effect.provide(TestNavigation.layer()),
    );
  });
});
