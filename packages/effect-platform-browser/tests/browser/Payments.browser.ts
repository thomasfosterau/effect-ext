/**
 * Payment Request in each engine, short of a sheet: with no payment app and no
 * user, what shows is what the browser checks before it opens one.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Payments } from "@thomasfosterau/effect-platform-browser";

const methods = [{ supportedMethods: "https://localhost:1/none" }];
const costing = (value: string) => ({
  total: { label: "Total", amount: { currency: "AUD", value } },
});
const reasonFor = (value: string) =>
  Payments.request(methods, costing(value), {}, () => Effect.succeed("success")).pipe(
    Effect.flip,
    Effect.map(({ reason }) => reason),
  );

describe.runIf("PaymentRequest" in globalThis)("Payments", () => {
  it.live("reads a method nobody handles, and refuses what it can't show", () =>
    Effect.gen(function* () {
      expect({
        supported: (yield* Payments.Payments).supported,
        can: yield* Payments.canMakePayment(methods, costing("9.00")),
        negative: yield* reasonFor("-9.00"),
      }).toStrictEqual({ supported: true, can: false, negative: "InvalidRequest" });
      // With no gesture and no handler, either may be found out first.
      expect(["NotAllowed", "Unsupported"]).toContain(yield* reasonFor("9.00"));
    }).pipe(Effect.provide(Payments.layer)),
  );
});

describe.skipIf("PaymentRequest" in globalThis)("Payments in a browser without it", () => {
  it.live("fails Unsupported", () =>
    Effect.gen(function* () {
      expect((yield* Payments.Payments).supported).toBe(false);
      expect(yield* reasonFor("9.00")).toBe("Unsupported");
    }).pipe(Effect.provide(Payments.layer)),
  );
});
