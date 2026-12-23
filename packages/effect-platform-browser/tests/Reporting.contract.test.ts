/** The reporting contract, held by the double, and what only it can say. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { Reporting } from "@thomasfosterau/effect-platform-worker-shared";
import { TestReporting } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { reportingContract } from "./contract/Reporting.contract.ts";

reportingContract(
  "double",
  TestReporting.layer(),
  TestReporting.Control.use((control) =>
    control.raise({
      type: "csp-violation",
      url: "/",
      body: { effectiveDirective: "img-src", blockedURL: "/blocked.png" },
    }),
  ),
);

describe("TestReporting", () => {
  it.effect("gives each observer its own types, and the past only when it is asked for", () =>
    Effect.gen(function* () {
      const control = yield* TestReporting.Control;
      yield* control.raise({ type: "deprecation", url: "/old", body: null });
      const fiber = yield* Effect.forkChild(
        Stream.runHead(Reporting.reports(["deprecation"], { buffered: false })),
        { startImmediately: true },
      );
      yield* control.raise({ type: "coep", url: "/other", body: null });
      const observing = yield* control.observing;
      yield* control.raise({ type: "deprecation", url: "/new", body: null });
      expect(yield* Fiber.join(fiber)).toMatchObject({ value: { url: "/new" } });
      expect([observing, yield* control.observing]).toStrictEqual([1, 0]);
    }).pipe(Effect.provide(TestReporting.layer())),
  );

  it.effect("has no reports without the API", () =>
    Effect.gen(function* () {
      expect(yield* Stream.runCollect(Reporting.reports())).toStrictEqual([]);
    }).pipe(Effect.provide(TestReporting.layer({ supported: false }))),
  );
});
