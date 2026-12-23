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

/**
 * Whether the browser answers payment requests at all. Playwright's headless
 * Chromium has the constructor, but nothing behind it: every call is rejected
 * for want of a "PaymentRequest service".
 */
const answers =
  "PaymentRequest" in globalThis &&
  (await new PaymentRequest(methods, costing("9.00")).canMakePayment().then(
    () => true,
    () => false,
  ));

describe.runIf("PaymentRequest" in globalThis)("Payments", () => {
  it.live("is supported, and refuses a negative total", () =>
    Effect.gen(function* () {
      expect((yield* Payments.Payments).supported).toBe(true);
      expect(yield* reasonFor("-9.00")).toBe("InvalidRequest");
    }).pipe(Effect.provide(Payments.layer)),
  );
});

describe.runIf(answers)("Payments in a browser that answers", () => {
  it.live("reads a method nobody handles, and refuses to show it", () =>
    Effect.gen(function* () {
      expect(yield* Payments.canMakePayment(methods, costing("9.00"))).toBe(false);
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
