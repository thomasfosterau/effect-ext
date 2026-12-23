/** The pressure contract, held by the double, and what only it can say. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { ComputePressure } from "@thomasfosterau/effect-platform-worker-shared";
import { TestComputePressure } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { computePressureContract } from "./contract/ComputePressure.contract.ts";

computePressureContract("double", TestComputePressure.layer());

describe("TestComputePressure", () => {
  it.effect("tells every stream of a change, until it ends", () =>
    Effect.gen(function* () {
      const control = yield* TestComputePressure.Control;
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(
          Stream.take(ComputePressure.pressure("cpu", { sampleInterval: "2 seconds" }), 2),
        ),
        { startImmediately: true },
      );
      const running = yield* control.intervals;
      yield* control.set({ state: "serious", time: 9 });
      expect(yield* Fiber.join(fiber)).toStrictEqual([
        { state: "nominal", time: 0 },
        { state: "serious", time: 9 },
      ]);
      expect([running, yield* control.intervals]).toStrictEqual([[Option.some(2000)], []]);
    }).pipe(Effect.provide(TestComputePressure.layer())),
  );

  it.effect("refuses the next stream, or every one without the API", () =>
    Effect.gen(function* () {
      const control = yield* TestComputePressure.Control;
      yield* control.refuseNext("NotAllowedError");
      const refused = yield* Effect.flip(Stream.runDrain(ComputePressure.pressure("cpu")));
      const { computePressure } = TestComputePressure.make({ supported: false });
      const unsupported = yield* Effect.flip(Stream.runDrain(computePressure.pressure("cpu")));
      expect([refused.reason, unsupported.reason]).toStrictEqual(["NotAllowed", "Unsupported"]);
    }).pipe(Effect.provide(TestComputePressure.layer())),
  );
});
