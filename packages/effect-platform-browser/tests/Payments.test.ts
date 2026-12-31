import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { Payments } from "@thomasfosterau/effect-platform-browser";
import { TestPayments } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const card = { supportedMethods: "https://pay.example" };
const total = (value: string) => ({ label: "Total", amount: { currency: "AUD", value } });
const details = { id: "order-1", total: total("9.00") };
const success = () => Effect.succeed<Payments.Settlement>("success");

/** Asks for a payment in the background. */
const ask = <E = never, R = never, E2 = never, R2 = never>(
  settle: (response: Payments.PaymentResponseData) => Effect.Effect<Payments.Settlement, E2, R2>,
  options: Payments.RequestOptions<E, R> = {},
) => Effect.forkChild(Payments.request([card], details, options, settle));

const failure = <A, E>(fiber: Fiber.Fiber<A, E>) => Effect.flip(Fiber.join(fiber));
const reasonOf = <A, R>(effect: Effect.Effect<A, Payments.PaymentError, R>) =>
  Effect.map(Effect.flip(effect), ({ reason }) => reason);

/** How the sheets were closed, once what the browser was left to do is done. */
const closed = Effect.andThen(
  Effect.yieldNow,
  Effect.flatMap(TestPayments.Control, (control) => control.closed),
);

describe("Payments.request", () => {
  it.effect("charges what the user paid with, then closes the sheet as paid", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const charged: Array<Payments.PaymentResponseData> = [];
      const paying = yield* ask((response) =>
        Effect.sync((): Payments.Settlement => {
          charged.push(response);
          return "success";
        }),
      );
      yield* control.pay({ details: { token: "t" }, payerEmail: "ada@example.com" });
      const paid = {
        requestId: "order-1",
        methodName: "https://pay.example",
        details: { token: "t" },
        payerName: Option.none(),
        payerEmail: Option.some("ada@example.com"),
        payerPhone: Option.none(),
        shippingAddress: Option.none(),
        shippingOption: Option.none(),
      };
      expect(yield* Fiber.join(paying)).toStrictEqual(paid);
      expect(charged).toStrictEqual([paid]);
      expect(yield* closed).toStrictEqual(["success"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("fails Declined when the charge does", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* ask(() => Effect.succeed("fail"));
      yield* control.pay();
      const error = yield* failure(paying);
      expect(error).toMatchObject({ reason: "Declined", cause: { requestId: "order-1" } });
      expect(yield* closed).toStrictEqual(["fail"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("asks again on a retry, and reads what the user then paid with", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const retry = { payer: { email: "No such address" } };
      const paying = yield* ask(({ payerEmail }) =>
        Effect.succeed(Option.contains(payerEmail, "ada@example.com") ? "success" : { retry }),
      );
      yield* control.pay({ payerEmail: "ada@" });
      yield* control.pay({ payerEmail: "ada@example.com" });
      const { payerEmail } = yield* Fiber.join(paying);
      expect(payerEmail).toStrictEqual(Option.some("ada@example.com"));
      expect(yield* control.errors).toStrictEqual([retry]);
      expect(yield* closed).toStrictEqual(["success"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("fails Cancelled when the user closes the sheet, or a retry", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const first = yield* ask(success);
      yield* control.cancel;
      const second = yield* ask(() => Effect.succeed({ retry: {} }));
      yield* control.pay();
      yield* control.cancel;
      expect([yield* failure(first), yield* failure(second)]).toMatchObject([
        { reason: "Cancelled" },
        { reason: "Cancelled" },
      ]);
      expect(yield* closed).toStrictEqual(["cancelled", "cancelled"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("closes the sheet as failed when settle fails or is interrupted", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const failing = yield* ask(() => Effect.fail("no server"));
      yield* control.pay();
      const failed = yield* failure(failing);
      const hanging = yield* ask(() => Effect.never);
      yield* control.pay();
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(hanging);
      expect(failed).toBe("no server");
      expect(yield* closed).toStrictEqual(["fail", "fail"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("takes the sheet away when it is interrupted before the user pays", () =>
    Effect.gen(function* () {
      const paying = yield* Effect.forkChild(Payments.request([card], details, {}, success), {
        startImmediately: true,
      });
      yield* Fiber.interrupt(paying);
      expect(yield* closed).toStrictEqual(["aborted"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("leaves a retry open when it is interrupted, and fails what the user then pays", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* ask(() => Effect.succeed({ retry: {} }));
      yield* control.pay();
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(paying);
      const during = yield* closed;
      yield* control.pay();
      expect([during, yield* closed]).toStrictEqual([[], ["fail"]]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("fails a payment the user makes just as it is interrupted", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* Effect.forkChild(
        Payments.request([card], { total: total("9.00") }, {}, success),
        { startImmediately: true },
      );
      yield* control.pay();
      // Paid, so the browser refuses to abort, but the page's promise is yet to say so.
      yield* Fiber.interrupt(paying);
      expect(yield* closed).toStrictEqual(["fail"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );
});

describe("Payments.request with shipping", () => {
  const shipping = [{ id: "post", label: "Post", amount: total("5.00").amount }];

  it.effect("shows what each handler answers, and returns where to ship", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* ask(success, {
        requestShipping: true,
        onShippingAddress: ({ country }) =>
          Effect.succeed({
            total: total(country === "AU" ? "14.00" : "29.00"),
            shippingOptions: shipping,
          }),
        onShippingOption: (id) => Effect.succeed({ error: `no ${id}` }),
      });
      const shown = [yield* control.shipTo({ country: "AU" }), yield* control.shipBy("courier")];
      yield* control.pay();
      const { shippingAddress, shippingOption } = yield* Fiber.join(paying);
      expect(shown).toStrictEqual([
        Option.some({ total: total("14.00"), shippingOptions: shipping }),
        Option.some({ error: "no courier" }),
      ]);
      expect(Option.map(shippingAddress, (address) => address.country)).toStrictEqual(
        Option.some("AU"),
      );
      expect(shippingOption).toStrictEqual(Option.some("courier"));
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("fails with a handler's own error, and closes the sheet", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* ask(success, {
        onShippingAddress: () => Effect.fail("no rates"),
      });
      const shown = yield* control.shipTo({});
      expect([shown, yield* failure(paying)]).toStrictEqual([Option.none(), "no rates"]);
      expect(yield* closed).toStrictEqual(["aborted"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("fails with a handler's own error during a retry", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* ask(() => Effect.succeed({ retry: {} }), {
        onShippingOption: () => Effect.fail("no rates"),
      });
      yield* control.pay();
      yield* control.shipBy("post");
      expect(yield* failure(paying)).toBe("no rates");
      expect(yield* closed).toStrictEqual(["aborted"]);
    }).pipe(Effect.provide(TestPayments.layer())),
  );

  it.effect("shows nothing new without a handler, or without an address", () =>
    Effect.gen(function* () {
      const control = yield* TestPayments.Control;
      const paying = yield* ask(success);
      const shown = yield* control.shipTo({});
      yield* control.pay();
      yield* Fiber.join(paying);

      const answered: Array<Promise<unknown>> = [];
      const payments = Payments.make(() => ({
        addEventListener: (_type, listener) =>
          listener({ updateWith: (update) => answered.push(update) }),
        removeEventListener: () => {},
        canMakePayment: () => Promise.resolve(true),
        show: () => Promise.reject(new DOMException("closed", "AbortError")),
        abort: () => Promise.resolve(),
      }));
      const reason = yield* reasonOf(
        payments.request([card], details, { onShippingAddress: () => Effect.succeed({}) }, success),
      );
      expect({ shown, answered, reason }).toStrictEqual({
        shown: Option.none(),
        answered: [],
        reason: "Cancelled",
      });
    }).pipe(Effect.provide(TestPayments.layer())),
  );
});

/** A browser whose constructor takes nothing it is given. */
const invalid = Payments.make(() => {
  throw new RangeError("bad currency");
});

it.effect("says why there is no sheet", () =>
  Effect.gen(function* () {
    const control = yield* TestPayments.Control;
    const wallet = { supportedMethods: "https://wallet.example" };
    const pay = (method: PaymentMethodData) =>
      reasonOf(Payments.request([method], details, {}, success));
    yield* control.refuse();
    const gesture = yield* pay(card);
    yield* control.refuse("OperationError");
    expect({
      can: yield* Effect.forEach([card, wallet], (one) => Payments.canMakePayment([one], details), {
        concurrency: 1,
      }),
      gesture,
      other: yield* pay(card),
      method: yield* pay(wallet),
      invalid: [
        yield* reasonOf(invalid.canMakePayment([card], details)),
        yield* reasonOf(invalid.request([card], details, {}, success)),
      ],
    }).toStrictEqual({
      can: [true, false],
      gesture: "NotAllowed",
      other: "Failed",
      method: "Unsupported",
      invalid: ["InvalidRequest", "InvalidRequest"],
    });
  }).pipe(Effect.provide(TestPayments.layer({ methods: ["https://pay.example"] }))),
);

it.effect("fails Unsupported without PaymentRequest", () =>
  Effect.gen(function* () {
    expect((yield* Payments.Payments).supported).toBe(false);
    const reasons = Array.make(
      yield* reasonOf(Payments.canMakePayment([card], details)),
      yield* reasonOf(Payments.request([card], details, {}, success)),
    );
    expect(reasons).toStrictEqual(["Unsupported", "Unsupported"]);
  }).pipe(Effect.provide(TestPayments.layer({ supported: false }))),
);
