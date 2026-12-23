import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as ComputePressure from "@thomasfosterau/effect-platform-worker-shared/ComputePressure";

/** An agent whose `observe` answers as told, and says how it was called. */
const agent = (answer: () => Promise<void>) => {
  const calls: Array<unknown> = [];
  const service = ComputePressure.make(
    class {
      readonly #deliver: (records: ReadonlyArray<ComputePressure.PressureReading>) => void;
      constructor(deliver: (records: ReadonlyArray<ComputePressure.PressureReading>) => void) {
        this.#deliver = deliver;
      }
      observe(source: string, options?: { readonly sampleInterval?: number }): Promise<void> {
        calls.push([source, options]);
        this.#deliver([
          { state: "nominal", time: 1 },
          { state: "fair", time: 2 },
        ]);
        return answer();
      }
      disconnect(): void {
        calls.push("disconnect");
      }
    },
  );
  return { calls, service };
};

describe("ComputePressure.pressure", () => {
  it.effect("reads each record, and stops observing when the stream ends", () =>
    Effect.gen(function* () {
      const { calls, service } = agent(() => Promise.resolve());
      const states = ComputePressure.pressure("cpu").pipe(
        Stream.map(({ state }) => state),
        Stream.take(2),
        Stream.runCollect,
        Effect.provideService(ComputePressure.ComputePressure, service),
      );
      expect(yield* states).toStrictEqual(["nominal", "fair"]);
      yield* Stream.runHead(service.pressure("cpu", { sampleInterval: "1 second" }));
      expect(calls).toStrictEqual([
        ["cpu", undefined],
        "disconnect",
        ["cpu", { sampleInterval: 1000 }],
        "disconnect",
      ]);
    }),
  );

  it.effect("says why the agent refused", () =>
    Effect.gen(function* () {
      const reasons = yield* Effect.forEach(
        ["NotSupportedError", "NotAllowedError", "AbortError"],
        (name) => {
          const { service } = agent(() => Promise.reject(new DOMException("no", name)));
          return Effect.map(
            Effect.flip(Stream.runDrain(service.pressure("cpu"))),
            ({ reason }) => reason,
          );
        },
        { concurrency: 1 },
      );
      expect(reasons).toStrictEqual(["Unsupported", "NotAllowed", "Failed"]);
      const missing = yield* Effect.flip(Stream.runDrain(ComputePressure.make().pressure("cpu")));
      expect(missing.reason).toBe("Unsupported");
    }),
  );
});
