/**
 * An in-memory Contact Picker for tests of code that uses `ContactPicker`:
 * {@link layer} provides the real adapter over it, plus {@link Control}, which
 * answers the picker as the user would.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import {
  type Contact,
  ContactPicker,
  type ContactProperty,
  type ContactsManagerLike,
  make as makeContactPicker,
} from "../ContactPicker.ts";

/**
 * The in-memory picker's setup: `supported` (default `true`) builds the
 * unsupported service when `false`, and `properties` (default all five) is what
 * the device offers.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly properties?: ReadonlyArray<ContactProperty>;
}

/**
 * What one picker was opened with.
 *
 * @since 0.15.0
 * @category models
 */
export interface Request {
  readonly properties: ReadonlyArray<ContactProperty>;
  readonly multiple: boolean;
}

/**
 * Drives the in-memory picker.
 *
 * - `respond(contacts)` — what the user picks next. The page gets only the
 *   properties it asked for, and one contact unless it asked for several.
 *   With nothing to respond with, the user closes the picker.
 * - `deny(name)` — the next picker is refused with a `DOMException` of this
 *   name (default `"SecurityError"`, for no user gesture).
 * - `requests` — each picker opened.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly respond: (contacts: ReadonlyArray<Partial<Contact>>) => Effect.Effect<void>;
    readonly deny: (name?: string) => Effect.Effect<void>;
    readonly requests: Effect.Effect<ReadonlyArray<Request>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/ContactPickerControl") {}

/**
 * What {@link make} builds: the `ContactPicker` service over the in-memory
 * picker, and the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly contactPicker: ContactPicker["Service"];
  readonly control: Control["Service"];
}

/**
 * Builds an in-memory `navigator.contacts`: the `ContactPicker` service over
 * it, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestContactPicker } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { contactPicker } = TestContactPicker.make()
 * Effect.runPromise(contactPicker.select(["name"])).then(console.log) // []: the user closed it
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const answers: Array<() => Promise<ReadonlyArray<Partial<Contact>>>> = [];
  const requests: Array<Request> = [];
  const contacts: ContactsManagerLike = {
    getProperties: () =>
      Promise.resolve(options?.properties ?? ["name", "email", "tel", "address", "icon"]),
    select: (properties, { multiple }) => {
      requests.push({ properties, multiple });
      return Option.match(Option.fromUndefinedOr(answers.shift()), {
        onNone: () => Promise.resolve([]),
        onSome: (answer) =>
          answer().then((picked) =>
            picked
              .slice(0, multiple ? picked.length : 1)
              .map((contact) => Struct.pick(contact, properties)),
          ),
      });
    },
  };
  return {
    contactPicker: makeContactPicker(options?.supported === false ? undefined : contacts),
    control: Control.of({
      respond: (picked) =>
        Effect.sync(() => {
          answers.push(() => Promise.resolve(picked));
        }),
      deny: (name = "SecurityError") =>
        Effect.sync(() => {
          answers.push(() => Promise.reject(new DOMException("the picker was refused", name)));
        }),
      requests: Effect.sync(() => [...requests]),
    }),
  };
};

/**
 * Provides `ContactPicker` over a fresh in-memory picker, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ContactPicker } from "@thomasfosterau/effect-platform-browser"
 * import { TestContactPicker } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.flip(ContactPicker.select(["icon"]))
 * Effect.runPromise(
 *   Effect.provide(program, TestContactPicker.layer({ properties: ["name"] })),
 * ).then((error) => console.log(error.reason)) // "InvalidRequest"
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<ContactPicker | Control> =>
  Layer.syncContext(() => {
    const { contactPicker, control } = make(options);
    return Context.make(ContactPicker, contactPicker).pipe(Context.add(Control, control));
  });
