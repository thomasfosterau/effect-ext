/** The pressure contract over Chromium's own, and `Unsupported` elsewhere. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ComputePressure } from "@thomasfosterau/effect-platform-worker-shared";
import { computePressureContract } from "../contract/ComputePressure.contract.ts";

interface RawObserver {
  observe(source: "cpu", options: { readonly sampleInterval: number }): Promise<void>;
  disconnect(): void;
}

/** The browser's own observer, which the DOM lib does not have. */
const scope: {
  readonly PressureObserver?: new (onRecords: () => void) => RawObserver;
} & Pick<typeof globalThis, "navigator"> = globalThis;

/** Whether the browser's own observer gets a reading: some virtual machines give none. */
const reads = Effect.callback<boolean>((resume) => {
  if (scope.PressureObserver === undefined) return;
  const raw = new scope.PressureObserver(() => {
    raw.disconnect();
    resume(Effect.succeed(true));
  });
  void raw.observe("cpu", { sampleInterval: 200 });
}).pipe(Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.succeed(false) }));

/** Twice, as the contract asks for two readings. */
const readable = Effect.flatMap(reads, (first) => (first ? reads : Effect.succeed(false)));

describe.runIf("PressureObserver" in globalThis)("ComputePressure", () => {
  computePressureContract("browser", Layer.empty, readable);
});

describe.skipIf("PressureObserver" in globalThis)("ComputePressure in a browser without it", () => {
  it.live("fails Unsupported", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Stream.runDrain(ComputePressure.pressure("cpu")));
      expect(error.reason).toBe("Unsupported");
    }),
  );
});
