/**
 * The Payment Request API as an Effect service: one effect owns the browser's
 * payment sheet from the moment it opens until it closes.
 *
 * Chromium and Safari ship it, in a secure page and from a user gesture;
 * Firefox does not. The page still charges the payment itself: the sheet only
 * hands over what the payment method gives.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import { constVoid } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import { reasonOf, settled } from "./internal/dom.ts";
import { ambientPaymentRequest } from "./internal/globals.ts";

/**
 * The structural slice of a `PaymentRequestUpdateEvent` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface PaymentUpdateEventLike {
  updateWith(details: Promise<PaymentDetailsUpdate>): void;
}

/**
 * The structural slice of a `PaymentResponse` this module uses. Its members
 * change when the user pays again after a retry.
 *
 * @since 0.15.0
 * @category models
 */
export interface PaymentResponseLike {
  readonly requestId: string;
  readonly methodName: string;
  readonly details: unknown;
  readonly payerName?: string | null;
  readonly payerEmail?: string | null;
  readonly payerPhone?: string | null;
  readonly shippingAddress?: PaymentAddress | null;
  readonly shippingOption?: string | null;
  complete(result: "success" | "fail"): Promise<void>;
  retry(errors: PaymentValidationErrors): Promise<void>;
}

/**
 * The structural slice of a `PaymentRequest` this module uses.
 *
 * @since 0.15.0
 * @category models
 */
export interface PaymentRequestLike extends Stream.EventListener<PaymentUpdateEventLike> {
  readonly shippingAddress?: PaymentAddress | null;
  readonly shippingOption?: string | null;
  canMakePayment(): Promise<boolean>;
  show(): Promise<PaymentResponseLike>;
  abort(): Promise<void>;
}

/**
 * Builds a `PaymentRequest`, as its constructor does.
 *
 * @since 0.15.0
 * @category models
 */
export type MakePaymentRequest = (
  methods: ReadonlyArray<PaymentMethodData>,
  details: PaymentDetailsInit,
  options?: PaymentOptions,
) => PaymentRequestLike;

/**
 * What the user paid with. `details` is the payment method's own data, to send
 * to whoever charges it. The payer's and shipping members are there only where
 * the options asked for them.
 *
 * @since 0.15.0
 * @category models
 */
export interface PaymentResponseData {
  readonly requestId: string;
  readonly methodName: string;
  readonly details: unknown;
  readonly payerName: Option.Option<string>;
  readonly payerEmail: Option.Option<string>;
  readonly payerPhone: Option.Option<string>;
  readonly shippingAddress: Option.Option<PaymentAddress>;
  readonly shippingOption: Option.Option<string>;
}

/**
 * How {@link request} asks: the platform's options, and what the sheet shows
 * once the user picks where or how to ship. Before the user pays, a browser may
 * leave parts of the address out.
 *
 * @since 0.15.0
 * @category models
 */
export interface RequestOptions<E = never, R = never> extends PaymentOptions {
  readonly onShippingAddress?: (
    address: PaymentAddress,
  ) => Effect.Effect<PaymentDetailsUpdate, E, R>;
  readonly onShippingOption?: (id: string) => Effect.Effect<PaymentDetailsUpdate, E, R>;
}

/**
 * What came of charging a payment: `"success"` or `"fail"`, which the sheet
 * shows as it closes, or `retry`, which keeps it open for the user to correct
 * what these errors name.
 *
 * @since 0.15.0
 * @category models
 */
export type Settlement = "success" | "fail" | { readonly retry: PaymentValidationErrors };

/**
 * Why no payment was made.
 *
 * - `Unsupported` — the agent has no Payment Request, or none of the methods is
 *   one it can pay with.
 * - `NotAllowed` — no transient user activation (call it from a click
 *   handler), or a permissions policy forbids it.
 * - `InvalidRequest` — the methods or details are not valid, such as a negative
 *   total.
 * - `Cancelled` — the user closed the sheet. A browser says the same when it
 *   can't open one: another is open, or the page is hidden.
 * - `Declined` — `settle` said `"fail"`.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type PaymentErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidRequest"
  | "Cancelled"
  | "Declined"
  | "Failed";

/**
 * A payment that was not made. `cause` carries the browser's rejection, or for
 * `Declined` the {@link PaymentResponseData}.
 *
 * @since 0.15.0
 * @category errors
 */
export class PaymentError extends Schema.TaggedError<
  PaymentError,
  { readonly brand: unique symbol }
>()("PaymentError", {
  reason: Schema.Literals([
    "Unsupported",
    "NotAllowed",
    "InvalidRequest",
    "Cancelled",
    "Declined",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const paymentError = (reason: PaymentErrorReason, cause: unknown) =>
  new PaymentError({ reason, cause, message: `payment: ${reason}` });

const REJECTION_REASONS = {
  NotSupportedError: "Unsupported",
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  TypeError: "InvalidRequest",
  RangeError: "InvalidRequest",
  DataError: "InvalidRequest",
  AbortError: "Cancelled",
} satisfies Readonly<Record<string, PaymentErrorReason>>;

const rejected = (cause: unknown) =>
  paymentError(reasonOf(cause, REJECTION_REASONS, "Failed"), cause);

/**
 * The payments service. Provide {@link layer} in a page, or
 * `TestPayments.layer` from `@thomasfosterau/effect-platform-browser/BrowserTesting`
 * in tests.
 *
 * - `supported` — whether the agent has `PaymentRequest`.
 * - `canMakePayment` — whether it can pay with one of `methods`, without
 *   opening anything.
 * - `request` — opens the sheet, waits for the user to pay, and runs `settle` to
 *   charge it. It succeeds once `settle` says `"success"`. The sheet is closed
 *   however it ends: a failure or interruption in `settle` shows as a failed
 *   payment, and one before the user pays takes the sheet away. A shipping
 *   handler that fails, fails the request.
 *
 * @since 0.15.0
 * @category services
 */
export class Payments extends Context.Service<
  Payments,
  {
    readonly supported: boolean;
    readonly canMakePayment: (
      methods: ReadonlyArray<PaymentMethodData>,
      details: PaymentDetailsInit,
    ) => Effect.Effect<boolean, PaymentError>;
    readonly request: <E = never, R = never, E2 = never, R2 = never>(
      methods: ReadonlyArray<PaymentMethodData>,
      details: PaymentDetailsInit,
      options: RequestOptions<E, R>,
      settle: (response: PaymentResponseData) => Effect.Effect<Settlement, E2, R2>,
    ) => Effect.Effect<PaymentResponseData, PaymentError | E | E2, R | R2>;
  }
>()("@thomasfosterau/effect-platform-browser/Payments") {}

const toData = (response: PaymentResponseLike): PaymentResponseData => ({
  requestId: response.requestId,
  methodName: response.methodName,
  details: response.details,
  payerName: Option.fromNullishOr(response.payerName),
  payerEmail: Option.fromNullishOr(response.payerEmail),
  payerPhone: Option.fromNullishOr(response.payerPhone),
  shippingAddress: Option.fromNullishOr(response.shippingAddress),
  shippingOption: Option.fromNullishOr(response.shippingOption),
});

const unsupported = (): Payments["Service"] =>
  Payments.of({
    supported: false,
    canMakePayment: () => Effect.fail(paymentError("Unsupported", undefined)),
    request: () => Effect.fail(paymentError("Unsupported", undefined)),
  });

/** What it takes to close the sheet now. */
interface Sheet {
  close: Effect.Effect<void>;
}

/**
 * Builds the {@link Payments} service over a `PaymentRequest` constructor;
 * `undefined` builds the unsupported service. {@link layer} passes the ambient
 * one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Payments } from "@thomasfosterau/effect-platform-browser"
 *
 * const payments = Payments.make()
 * const total = { label: "Total", amount: { currency: "AUD", value: "9.00" } }
 * Effect.runPromise(
 *   Effect.flip(payments.canMakePayment([{ supportedMethods: "https://pay.example" }], { total })),
 * ).then((error) => console.log(error.reason)) // "Unsupported"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (makeRequest?: MakePaymentRequest): Payments["Service"] => {
  if (makeRequest === undefined) return unsupported();

  const pay = <E, R, E2, R2>(
    methods: ReadonlyArray<PaymentMethodData>,
    details: PaymentDetailsInit,
    { onShippingAddress, onShippingOption, ...options }: RequestOptions<E, R>,
    settle: (response: PaymentResponseData) => Effect.Effect<Settlement, E2, R2>,
  ): Effect.Effect<PaymentResponseData, PaymentError | E | E2, R | R2 | Scope.Scope> =>
    Effect.gen(function* () {
      const request = yield* Effect.try({
        try: () => makeRequest(methods, details, options),
        catch: rejected,
      });
      const sheet: Sheet = { close: Effect.void };
      yield* Effect.addFinalizer(() => Effect.suspend(() => sheet.close));

      // A handler runs within `updateWith`, in a fiber of its own. Its failure
      // is the request's: the browser would report no more than an `AbortError`.
      const handlerFailed = yield* Deferred.make<never, E>();
      const runHandler = yield* FiberSet.makeRuntimePromise<R, PaymentDetailsUpdate, E>();
      const handle = <A>(
        type: string,
        read: () => A | null | undefined,
        handler: ((value: A) => Effect.Effect<PaymentDetailsUpdate, E, R>) | undefined,
      ) => {
        if (handler === undefined) return Effect.void;
        const onChange = (event: PaymentUpdateEventLike): void => {
          Option.map(Option.fromNullishOr(read()), (value) =>
            event.updateWith(
              runHandler(
                Effect.tapCause(handler(value), (cause) =>
                  Deferred.failCause(handlerFailed, cause),
                ),
              ),
            ),
          );
        };
        return Effect.acquireRelease(
          Effect.sync(() => request.addEventListener(type, onChange)),
          () => Effect.sync(() => request.removeEventListener(type, onChange)),
        );
      };
      yield* handle("shippingaddresschange", () => request.shippingAddress, onShippingAddress);
      yield* handle("shippingoptionchange", () => request.shippingOption, onShippingOption);

      /** Waits for the user, or for a handler to fail. The browser has closed a sheet that rejects. */
      const untilPaid = <A>(user: () => Promise<A>): Effect.Effect<A, PaymentError | E> =>
        Effect.raceFirst(
          Deferred.await(handlerFailed),
          Effect.tapError(Effect.tryPromise({ try: user, catch: rejected }), () =>
            Effect.sync(() => {
              sheet.close = Effect.void;
            }),
          ),
        );

      const shown = yield* untilPaid(() => {
        const response = request.show();
        sheet.close = settled(() =>
          // Refused once the user has paid, though this fiber was not told so yet.
          request.abort().catch(() => {
            response.then((late) => late.complete("fail")).catch(constVoid);
          }),
        );
        return response;
      });

      const settling = (): Effect.Effect<PaymentResponseData, PaymentError | E | E2, R2> => {
        sheet.close = settled(() => shown.complete("fail"));
        const response = toData(shown);
        return Effect.flatMap(settle(response), (settlement) => {
          if (settlement === "success" || settlement === "fail") {
            sheet.close = Effect.void;
            // Charged or not by now: a sheet that would not close says nothing of that.
            return Effect.andThen(
              settled(() => shown.complete(settlement)),
              settlement === "success"
                ? Effect.succeed(response)
                : Effect.fail(paymentError("Declined", response)),
            );
          }
          return Effect.flatMap(
            untilPaid(() => {
              const paidAgain = shown.retry(settlement.retry);
              // Until the user answers, a browser refuses to close it at all.
              sheet.close = Effect.sync(() => {
                paidAgain.then(() => shown.complete("fail")).catch(constVoid);
              });
              return paidAgain;
            }),
            settling,
          );
        });
      };
      return yield* settling();
    });

  return Payments.of({
    supported: true,
    canMakePayment: (methods, details) =>
      Effect.tryPromise({
        try: () => makeRequest(methods, details).canMakePayment(),
        catch: rejected,
      }),
    request: (methods, details, options, settle) =>
      Effect.scoped(pay(methods, details, options, settle)),
  });
};

/**
 * The {@link Payments} service over the ambient `PaymentRequest`; reports
 * `supported: false` where there is none, as in Firefox.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Payments } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(Payments.Payments, (payments) => payments.supported)
 * Effect.runPromise(Effect.provide(program, Payments.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Payments> = Layer.sync(Payments, () =>
  make(Option.getOrUndefined(ambientPaymentRequest())),
);

/**
 * Whether the browser can pay with one of `methods`, from the {@link Payments}
 * service: show a pay button only where it can.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Payments } from "@thomasfosterau/effect-platform-browser"
 * import { TestPayments } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Payments.canMakePayment([{ supportedMethods: "https://pay.example" }], {
 *   total: { label: "Total", amount: { currency: "AUD", value: "9.00" } },
 * })
 * Effect.runPromise(
 *   Effect.provide(program, TestPayments.layer({ methods: ["https://pay.example"] })),
 * ).then(console.log) // true
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const canMakePayment = (
  methods: ReadonlyArray<PaymentMethodData>,
  details: PaymentDetailsInit,
): Effect.Effect<boolean, PaymentError, Payments> =>
  Effect.flatMap(Payments, (payments) => payments.canMakePayment(methods, details));

/**
 * Opens the payment sheet, waits for the user to pay, and runs `settle` to
 * charge it, through the {@link Payments} service. It succeeds once `settle`
 * says `"success"`, and the sheet is closed however it ends. Call it from a user
 * gesture.
 *
 * Bound how long `settle` may take: a browser gives up on a page that leaves the
 * sheet waiting.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import { Payments } from "@thomasfosterau/effect-platform-browser"
 * import { TestPayments } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const charge = (_details: unknown) => Effect.succeed(true) // your server's answer
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPayments.Control
 *   const paying = yield* Effect.forkChild(
 *     Payments.request(
 *       [{ supportedMethods: "https://pay.example" }],
 *       { total: { label: "Total", amount: { currency: "AUD", value: "9.00" } } },
 *       { requestPayerEmail: true },
 *       (response) =>
 *         Effect.map(charge(response.details), (charged) => (charged ? "success" : "fail")),
 *     ),
 *   )
 *   yield* control.pay({ payerEmail: "ada@example.com" })
 *   return (yield* Fiber.join(paying)).methodName
 * })
 * Effect.runPromise(Effect.provide(program, TestPayments.layer())).then(console.log)
 * // "https://pay.example"
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const request = <E = never, R = never, E2 = never, R2 = never>(
  methods: ReadonlyArray<PaymentMethodData>,
  details: PaymentDetailsInit,
  options: RequestOptions<E, R>,
  settle: (response: PaymentResponseData) => Effect.Effect<Settlement, E2, R2>,
): Effect.Effect<PaymentResponseData, PaymentError | E | E2, R | R2 | Payments> =>
  Effect.flatMap(Payments, (payments) => payments.request(methods, details, options, settle));
