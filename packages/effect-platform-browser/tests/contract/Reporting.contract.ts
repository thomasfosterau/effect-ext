/** What `Reporting` promises of a page that broke its policy: the double's, and each engine's. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Reporting } from "@thomasfosterau/effect-platform-worker-shared";

/** Registers the contract over `layer`, where `violate` breaks the page's `img-src`. */
export const reportingContract = <R>(
  label: string,
  layer: Layer.Layer<R>,
  violate: Effect.Effect<void, never, R>,
): void => {
  describe(`Reporting contract (${label})`, () => {
    it.live("reports a violation raised before anyone listened", () =>
      Effect.gen(function* () {
        yield* violate;
        const report = yield* Stream.runHead(Reporting.reports(["csp-violation"]));
        expect(report).toMatchObject({
          value: { _tag: "CspViolation", body: { effectiveDirective: Option.some("img-src") } },
        });
      }).pipe(Effect.provide(layer)),
    );
  });
};
