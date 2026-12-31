/**
 * An in-memory `PaymentRequest` for tests of code that uses `Payments`:
 * {@link layer} provides the real adapter over it, plus {@link Control}, which
 * does what the user would at the payment sheet.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { constant } from "effect/Function";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import {
  make as makePayments,
  type MakePaymentRequest,
  type PaymentRequestLike,
  type PaymentResponseLike,
  Payments,
  type PaymentUpdateEventLike,
} from "../Payments.ts";

/**
 * The in-memory browser's setup: `supported` (default `true`) builds the
 * unsupported service when `false`; `methods` (default every one) are those the
 * browser can pay with.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly methods?: ReadonlyArray<string>;
}

/**
 * What the user pays with: `methodName` defaults to the first method asked for
 * that the browser can pay with, and `details` to `{}`.
 *
 * @since 0.15.0
 * @category models
 */
export interface Payment {
  readonly methodName?: string;
  readonly details?: unknown;
  readonly payerName?: string;
  readonly payerEmail?: string;
  readonly payerPhone?: string;
}

/**
 * How a payment sheet was closed: by the page completing the payment, by the
 * page aborting it, or by the user.
 *
 * @since 0.15.0
 * @category models
 */
export type Closed = "success" | "fail" | "aborted" | "cancelled";

/**
 * Drives the in-memory sheet. Each waits for a sheet that is waiting for the
 * user, which one is once a request shows it or asks to retry.
 *
 * - `pay(payment?)` — the user pays.
 * - `cancel` — the user closes the sheet.
 * - `shipTo(address)`, `shipBy(id)` — the user picks a shipping address (what is
 *   given, the rest `""`) or option. Each returns what the page then shows:
 *   `None` if it has no handler, or its handler failed.
 * - `refuse(name)` — the next sheet is refused with a `DOMException` of this
 *   name (default `"SecurityError"`, for no user gesture).
 * - `errors` — what each retry asked the user to correct.
 * - `closed` — how each sheet was closed.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly pay: (payment?: Payment) => Effect.Effect<void>;
    readonly cancel: Effect.Effect<void>;
    readonly shipTo: (
      address: Partial<PaymentAddress>,
    ) => Effect.Effect<Option.Option<PaymentDetailsUpdate>>;
    readonly shipBy: (id: string) => Effect.Effect<Option.Option<PaymentDetailsUpdate>>;
    readonly refuse: (name?: string) => Effect.Effect<void>;
    readonly errors: Effect.Effect<ReadonlyArray<PaymentValidationErrors>>;
    readonly closed: Effect.Effect<ReadonlyArray<Closed>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/PaymentsControl") {}

/**
 * What {@link make} builds: the `Payments` service over the in-memory
 * constructor, and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly payments: Payments["Service"];
  readonly control: Control["Service"];
}

/** A sheet waiting for the user, on a first payment or, not `abortable`, a retry. */
interface Sheet {
  readonly request: TestRequest;
  readonly abortable: boolean;
  readonly pay: (payment: Payment) => void;
  readonly refuse: (cause: DOMException) => void;
}

interface State {
  sheet: Option.Option<Sheet>;
}

type Listener = (event: PaymentUpdateEventLike) => void;

/** What a request keeps between the page and the user. */
interface TestRequest {
  readonly listeners: MutableHashMap.MutableHashMap<string, Listener>;
  shippingAddress: PaymentAddress | null;
  shippingOption: string | null;
}

const NO_ADDRESS = {
  addressLine: [],
  city: "",
  country: "",
  dependentLocality: "",
  organization: "",
  phone: "",
  postalCode: "",
  recipient: "",
  region: "",
  sortingCode: "",
};

const toAddress = (address: Partial<PaymentAddress>): PaymentAddress => {
  const full = { ...NO_ADDRESS, ...address };
  return { ...full, toJSON: constant(full) };
};

const refusal = (name: string) => new DOMException("the payment sheet was refused", name);

/**
 * Builds an in-memory `PaymentRequest`: the `Payments` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestPayments } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { payments } = TestPayments.make({ methods: [] })
 * const total = { label: "Total", amount: { currency: "AUD", value: "9.00" } }
 * Effect.runPromise(
 *   payments.canMakePayment([{ supportedMethods: "https://pay.example" }], { total }),
 * ).then(console.log) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const state: State = { sheet: Option.none() };
  /** Open while a sheet waits for the user. */
  const waiting = Latch.makeUnsafe(false);
  const refusals: Array<string> = [];
  const errors: Array<PaymentValidationErrors> = [];
  const closed: Array<Closed> = [];

  const present = (sheet: Sheet): void => {
    state.sheet = Option.some(sheet);
    waiting.openUnsafe();
  };
  const answer = (user: (sheet: Sheet) => void): void => {
    const { sheet } = state;
    state.sheet = Option.none();
    waiting.closeUnsafe();
    Option.map(sheet, user);
  };
  const close = (how: Closed): void =>
    answer((sheet) => {
      closed.push(how);
      sheet.refuse(refusal("AbortError"));
    });

  const makeRequest: MakePaymentRequest = (methods, details): PaymentRequestLike => {
    const payable = Array.findFirst(
      methods,
      ({ supportedMethods }) => options?.methods?.includes(supportedMethods) ?? true,
    );
    const request: TestRequest = {
      listeners: MutableHashMap.empty(),
      shippingAddress: null,
      shippingOption: null,
    };
    const paidWith = (method: PaymentMethodData, payment: Payment) => ({
      requestId: details.id ?? "test",
      methodName: payment.methodName ?? method.supportedMethods,
      details: payment.details ?? {},
      payerName: payment.payerName ?? null,
      payerEmail: payment.payerEmail ?? null,
      payerPhone: payment.payerPhone ?? null,
      shippingAddress: request.shippingAddress,
      shippingOption: request.shippingOption,
    });
    const respond = (method: PaymentMethodData, first: Payment): PaymentResponseLike => {
      const response = {
        ...paidWith(method, first),
        complete: (result: "success" | "fail") => {
          closed.push(result);
          return Promise.resolve();
        },
        retry: (fields: PaymentValidationErrors) => {
          errors.push(fields);
          return new Promise<void>((resolve, refuse) => {
            const pay = (payment: Payment): void => {
              Object.assign(response, paidWith(method, payment));
              resolve();
            };
            present({ request, abortable: false, pay, refuse });
          });
        },
      };
      return response;
    };
    const show = (method: PaymentMethodData): Promise<PaymentResponseLike> =>
      new Promise((resolve, refuse) => {
        const pay = (payment: Payment): void => resolve(respond(method, payment));
        present({ request, abortable: true, pay, refuse });
      });
    return {
      get shippingAddress() {
        return request.shippingAddress;
      },
      get shippingOption() {
        return request.shippingOption;
      },
      addEventListener: (type, listener) => {
        MutableHashMap.set(request.listeners, type, listener);
      },
      removeEventListener: (type) => {
        MutableHashMap.remove(request.listeners, type);
      },
      canMakePayment: () => Promise.resolve(Option.isSome(payable)),
      show: () =>
        Option.match(Option.fromUndefinedOr(refusals.shift()), {
          onSome: (name) => Promise.reject(refusal(name)),
          onNone: () =>
            Option.match(payable, {
              onNone: () => Promise.reject(refusal("NotSupportedError")),
              onSome: show,
            }),
        }),
      abort: () => {
        if (!Option.exists(state.sheet, (sheet) => sheet.abortable)) {
          return Promise.reject(refusal("InvalidStateError"));
        }
        close("aborted");
        return Promise.resolve();
      },
    };
  };

  /** Tells the page of a change, and gives what it then shows; a page that fails to say loses its sheet. */
  const change = (
    type: string,
    apply: (request: TestRequest) => void,
  ): Effect.Effect<Option.Option<PaymentDetailsUpdate>> =>
    Effect.andThen(
      waiting.await,
      Effect.callback<Option.Option<PaymentDetailsUpdate>>((resume) => {
        const listener = Option.flatMap(state.sheet, ({ request }) => {
          apply(request);
          return MutableHashMap.get(request.listeners, type);
        });
        Option.match(listener, {
          onNone: () => resume(Effect.succeedNone),
          onSome: (tell) =>
            tell({
              updateWith: (update) => {
                update.then(
                  (details) => resume(Effect.succeedSome(details)),
                  () => {
                    close("aborted");
                    resume(Effect.succeedNone);
                  },
                );
              },
            }),
        });
      }),
    );

  return {
    payments: makePayments(options?.supported === false ? undefined : makeRequest),
    control: Control.of({
      pay: (payment = {}) =>
        Effect.andThen(
          waiting.await,
          Effect.sync(() => answer((sheet) => sheet.pay(payment))),
        ),
      cancel: Effect.andThen(
        waiting.await,
        Effect.sync(() => close("cancelled")),
      ),
      shipTo: (address) =>
        change("shippingaddresschange", (request) => {
          request.shippingAddress = toAddress(address);
        }),
      shipBy: (id) =>
        change("shippingoptionchange", (request) => {
          request.shippingOption = id;
        }),
      refuse: (name = "SecurityError") =>
        Effect.sync(() => {
          refusals.push(name);
        }),
      errors: Effect.sync(() => [...errors]),
      closed: Effect.sync(() => [...closed]),
    }),
  };
};

/**
 * Provides `Payments` over a fresh in-memory `PaymentRequest`, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Payments } from "@thomasfosterau/effect-platform-browser"
 * import { TestPayments } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestPayments.Control
 *   yield* Effect.forkChild(control.cancel)
 *   return yield* Effect.flip(
 *     Payments.request(
 *       [{ supportedMethods: "https://pay.example" }],
 *       { total: { label: "Total", amount: { currency: "AUD", value: "9.00" } } },
 *       {},
 *       () => Effect.succeed("success"),
 *     ),
 *   )
 * })
 * Effect.runPromise(Effect.provide(program, TestPayments.layer())).then((error) =>
 *   console.log(error.reason), // "Cancelled"
 * )
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Payments | Control> =>
  Layer.syncContext(() => {
    const { payments, control } = make(options);
    return Context.make(Payments, payments).pipe(Context.add(Control, control));
  });
