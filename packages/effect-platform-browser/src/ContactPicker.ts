/**
 * The Contact Picker (`navigator.contacts`) as an Effect service: the user
 * picks contacts, and the page gets the properties it asked for and no others.
 *
 * Only Chromium on Android ships it, in a top-level secure page, from a user
 * gesture. `supported: false` is the common case, so keep a form beside it.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { reasonOf } from "./internal/dom.ts";
import { ambientContacts } from "./internal/globals.ts";

/**
 * A postal address, as the platform's `ContactAddress` gives it: `""` for a
 * part the contact does not have.
 *
 * @since 0.15.0
 * @category models
 */
export interface ContactAddress {
  readonly addressLine: ReadonlyArray<string>;
  readonly city: string;
  readonly country: string;
  readonly dependentLocality: string;
  readonly organization: string;
  readonly phone: string;
  readonly postalCode: string;
  readonly recipient: string;
  readonly region: string;
  readonly sortingCode: string;
}

/**
 * A contact, every property included. A contact may have several of each, or
 * none.
 *
 * @since 0.15.0
 * @category models
 */
export interface Contact {
  readonly name: ReadonlyArray<string>;
  readonly email: ReadonlyArray<string>;
  readonly tel: ReadonlyArray<string>;
  readonly address: ReadonlyArray<ContactAddress>;
  readonly icon: ReadonlyArray<Blob>;
}

/**
 * A property a page can ask for.
 *
 * @since 0.15.0
 * @category models
 */
export type ContactProperty = keyof Contact;

/**
 * A picked contact: the properties `P` that were asked for.
 *
 * @since 0.15.0
 * @category models
 */
export type ContactOf<P extends ContactProperty> = Pick<Contact, P>;

/**
 * Whether the user may pick several contacts (`multiple`, default `false`).
 *
 * @since 0.15.0
 * @category models
 */
export interface SelectOptions {
  readonly multiple?: boolean;
}

/**
 * The structural slice of `navigator.contacts` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface ContactsManagerLike {
  getProperties(): Promise<ReadonlyArray<string>>;
  select(
    properties: ReadonlyArray<ContactProperty>,
    options: { readonly multiple: boolean },
  ): Promise<ReadonlyArray<Partial<Contact>>>;
}

/**
 * Why the picker gave no answer.
 *
 * - `Unsupported` — the agent has no Contact Picker.
 * - `NotAllowed` — no transient user activation: call it from a click
 *   handler.
 * - `InvalidRequest` — no properties were asked for, or one this device does
 *   not offer. Nothing was shown.
 * - `InvalidState` — a picker is already open, none could be opened, or the page is
 *   in a frame.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type ContactPickerErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidRequest"
  | "InvalidState"
  | "Failed";

/**
 * A Contact Picker call that failed. `cause` carries the browser's rejection,
 * or for `InvalidRequest` the properties the device does not offer.
 *
 * @since 0.15.0
 * @category errors
 */
export class ContactPickerError extends Schema.TaggedError<
  ContactPickerError,
  { readonly brand: unique symbol }
>()("ContactPickerError", {
  reason: Schema.Literals([
    "Unsupported",
    "NotAllowed",
    "InvalidRequest",
    "InvalidState",
    "Failed",
  ]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const contactPickerError = (reason: ContactPickerErrorReason, cause: unknown) =>
  new ContactPickerError({ reason, cause, message: `contact picker: ${reason}` });

const REJECTION_REASONS = {
  SecurityError: "NotAllowed",
  NotAllowedError: "NotAllowed",
  TypeError: "InvalidRequest",
  InvalidStateError: "InvalidState",
} satisfies Readonly<Record<string, ContactPickerErrorReason>>;

const rejected = (cause: unknown) =>
  contactPickerError(reasonOf(cause, REJECTION_REASONS, "Failed"), cause);

/**
 * The Contact Picker service. Provide {@link layer} in a page, or
 * `TestContactPicker.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has `navigator.contacts`.
 * - `properties` — the properties this device offers.
 * - `select` — shows the picker and returns what the user picked, `[]` when
 *   they closed it. A property a contact does not have is `[]`. The browser
 *   gives no way to close the picker: interruption stops waiting for it.
 *
 * @since 0.15.0
 * @category services
 */
export class ContactPicker extends Context.Service<
  ContactPicker,
  {
    readonly supported: boolean;
    readonly properties: Effect.Effect<ReadonlyArray<ContactProperty>, ContactPickerError>;
    readonly select: <P extends ContactProperty>(
      properties: ReadonlyArray<P>,
      options?: SelectOptions,
    ) => Effect.Effect<ReadonlyArray<ContactOf<P>>, ContactPickerError>;
  }
>()("@thomasfosterau/effect-platform-browser/ContactPicker") {}

const NO_CONTACT: Contact = { name: [], email: [], tel: [], address: [], icon: [] };

const isContactProperty = Schema.is(Schema.Literals(["name", "email", "tel", "address", "icon"]));

const unsupported = (): ContactPicker["Service"] =>
  ContactPicker.of({
    supported: false,
    properties: Effect.fail(contactPickerError("Unsupported", undefined)),
    select: () => Effect.fail(contactPickerError("Unsupported", undefined)),
  });

/**
 * Builds the {@link ContactPicker} service over a `navigator.contacts`;
 * `undefined` builds the unsupported service. {@link layer} passes the ambient
 * one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ContactPicker } from "@thomasfosterau/effect-platform-browser"
 *
 * const picker = ContactPicker.make()
 * Effect.runPromise(Effect.flip(picker.select(["name"]))).then(
 *   (error) => console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (contacts?: ContactsManagerLike): ContactPicker["Service"] => {
  if (contacts === undefined) return unsupported();
  const properties = Effect.map(
    Effect.tryPromise({ try: () => contacts.getProperties(), catch: rejected }),
    Array.filter(isContactProperty),
  );
  const select = <P extends ContactProperty>(
    wanted: ReadonlyArray<P>,
    options?: SelectOptions,
  ): Effect.Effect<ReadonlyArray<ContactOf<P>>, ContactPickerError> =>
    Effect.gen(function* () {
      const missing = Array.difference<ContactProperty>(wanted, yield* properties);
      if (Array.isReadonlyArrayEmpty(wanted) || Array.isReadonlyArrayNonEmpty(missing)) {
        return yield* contactPickerError("InvalidRequest", missing);
      }
      const picked = yield* Effect.tryPromise({
        try: () => contacts.select(wanted, { multiple: options?.multiple ?? false }),
        catch: rejected,
      });

      return Array.map(picked, (contact) => Struct.pick({ ...NO_CONTACT, ...contact }, wanted));
    });
  return ContactPicker.of({ supported: true, properties, select });
};

/**
 * The {@link ContactPicker} service over the ambient `navigator.contacts`;
 * reports `supported: false` where there is none, which is everywhere but
 * Chromium on Android.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ContactPicker } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(ContactPicker.ContactPicker, (picker) => picker.supported)
 * Effect.runPromise(Effect.provide(program, ContactPicker.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<ContactPicker> = Layer.sync(ContactPicker, () =>
  make(Option.getOrUndefined(ambientContacts())),
);

/**
 * The properties this device offers, from the {@link ContactPicker} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ContactPicker } from "@thomasfosterau/effect-platform-browser"
 * import { TestContactPicker } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * Effect.runPromise(
 *   Effect.provide(
 *     ContactPicker.properties,
 *     TestContactPicker.layer({ properties: ["name", "tel"] }),
 *   ),
 * ).then(console.log) // ["name", "tel"]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const properties: Effect.Effect<
  ReadonlyArray<ContactProperty>,
  ContactPickerError,
  ContactPicker
> = Effect.flatMap(ContactPicker, (picker) => picker.properties);

/**
 * Shows the picker and returns what the user picked, `[]` when they closed it,
 * from the {@link ContactPicker} service. Call it from a user gesture.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ContactPicker } from "@thomasfosterau/effect-platform-browser"
 * import { TestContactPicker } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestContactPicker.Control
 *   yield* control.respond([{ name: ["Ada"], email: ["ada@example.com"] }])
 *   return yield* ContactPicker.select(["name", "tel"])
 * })
 * Effect.runPromise(Effect.provide(program, TestContactPicker.layer())).then(console.log)
 * // [{ name: ["Ada"], tel: [] }]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const select = <P extends ContactProperty>(
  wanted: ReadonlyArray<P>,
  options?: SelectOptions,
): Effect.Effect<ReadonlyArray<ContactOf<P>>, ContactPickerError, ContactPicker> =>
  Effect.flatMap(ContactPicker, (picker) => picker.select(wanted, options));
