import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ViewTransitions } from "@thomasfosterau/effect-platform-browser";

const supported = "startViewTransition" in document;
/** Types, and reading the active transition back, came later than the API itself. */
const readsTypes = supported && "activeViewTransition" in document;

const setText = (text: string) =>
  Effect.sync(() => {
    document.body.dataset["route"] = text;
    return text;
  });

describe("ViewTransitions in the browser", () => {
  it.live("runs the update and animates it, or just runs it", () =>
    Effect.gen(function* () {
      const transitions = yield* ViewTransitions.ViewTransitions;
      expect(transitions.supported).toBe(supported);
      const result = yield* setText("a").pipe(ViewTransitions.withViewTransition());
      expect([result, document.body.dataset["route"]]).toStrictEqual(["a", "a"]);
      yield* transitions.finished;
    }).pipe(Effect.provide(ViewTransitions.layer)),
  );

  it.live("the update's failure is the caller's", () =>
    Effect.gen(function* () {
      const failed = Effect.fail("render" as const).pipe(ViewTransitions.withViewTransition());
      expect(yield* Effect.flip(failed)).toBe("render");
    }).pipe(Effect.provide(ViewTransitions.layer)),
  );

  it.live("types reach the active transition", ({ skip }) =>
    Effect.gen(function* () {
      if (!readsTypes) skip("no document.activeViewTransition");
      const transitions = yield* ViewTransitions.ViewTransitions;
      const seen = yield* transitions.transition(
        Effect.sync(() => [...(document.activeViewTransition?.types ?? [])]),
        { types: ["forward"] },
      );
      expect(seen).toStrictEqual(["forward"]);
      yield* transitions.finished;
    }).pipe(Effect.provide(ViewTransitions.layer)),
  );

  it.live("interrupting the caller skips the transition", ({ skip }) =>
    Effect.gen(function* () {
      if (!supported) skip("no view transitions");
      const transitions = yield* ViewTransitions.ViewTransitions;
      const state = { interrupted: false };
      const started = yield* Effect.forkChild(
        transitions.transition(
          Effect.onInterrupt(Effect.never, () =>
            Effect.sync(() => {
              state.interrupted = true;
            }),
          ),
        ),
        { startImmediately: true },
      );
      yield* Effect.sleep("100 millis");
      yield* Fiber.interrupt(started);
      expect(state.interrupted).toBe(true);
      yield* transitions.finished;
      expect(yield* transitions.transition(setText("after"))).toBe("after");
    }).pipe(Effect.provide(ViewTransitions.layer)),
  );
});
