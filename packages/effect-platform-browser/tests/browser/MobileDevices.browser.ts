/**
 * Web NFC and the Contact Picker are Chromium on Android's alone, so all a
 * desktop engine can show is that each reports itself unsupported.
 */
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ContactPicker, Nfc } from "@thomasfosterau/effect-platform-browser";

it.live("Nfc and ContactPicker are unsupported on a desktop", () =>
  Effect.gen(function* () {
    const nfc = yield* Effect.provide(Nfc.Nfc, Nfc.layer);
    const contacts = yield* Effect.provide(ContactPicker.ContactPicker, ContactPicker.layer);
    expect({
      supported: [nfc.supported, contacts.supported],
      write: (yield* Effect.flip(nfc.write("text"))).reason,
      select: (yield* Effect.flip(contacts.select(["name"]))).reason,
    }).toStrictEqual({
      supported: [false, false],
      write: "Unsupported",
      select: "Unsupported",
    });
  }),
);
