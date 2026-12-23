import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ContactPicker } from "@thomasfosterau/effect-platform-browser";
import { TestContactPicker } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const ada = { name: ["Ada", "Countess"], email: ["ada@example.com"] };
const reasonOf = <A, R>(effect: Effect.Effect<A, ContactPicker.ContactPickerError, R>) =>
  Effect.map(Effect.flip(effect), ({ reason }) => reason);

describe("ContactPicker.select", () => {
  it.effect("returns the properties asked for, [] for one the contact lacks", () =>
    Effect.gen(function* () {
      const control = yield* TestContactPicker.Control;
      yield* control.respond([ada, { name: ["Grace"], tel: ["1"] }]);
      yield* control.respond([ada, { name: ["Grace"] }]);
      expect({
        one: yield* ContactPicker.select(["name", "tel"]),
        several: yield* ContactPicker.select(["name"], { multiple: true }),
        closed: yield* ContactPicker.select(["name"]),
        requests: yield* control.requests,
      }).toStrictEqual({
        one: [{ name: ["Ada", "Countess"], tel: [] }],
        several: [{ name: ["Ada", "Countess"] }, { name: ["Grace"] }],
        closed: [],
        requests: [
          { properties: ["name", "tel"], multiple: false },
          { properties: ["name"], multiple: true },
          { properties: ["name"], multiple: false },
        ],
      });
    }).pipe(Effect.provide(TestContactPicker.layer())),
  );

  it.effect("fails InvalidRequest before it shows a picker the device can't fill", () =>
    Effect.gen(function* () {
      const control = yield* TestContactPicker.Control;
      const refused = yield* Effect.flip(ContactPicker.select(["name", "icon", "address"]));
      expect({
        offered: yield* ContactPicker.properties,
        reason: refused.reason,
        missing: refused.cause,
        nothing: yield* reasonOf(ContactPicker.select([])),
        requests: yield* control.requests,
      }).toStrictEqual({
        offered: ["name", "tel"],
        reason: "InvalidRequest",
        missing: ["icon", "address"],
        nothing: "InvalidRequest",
        requests: [],
      });
    }).pipe(Effect.provide(TestContactPicker.layer({ properties: ["name", "tel"] }))),
  );

  it.effect("reports why the browser refused", () =>
    Effect.gen(function* () {
      const control = yield* TestContactPicker.Control;
      yield* control.deny();
      yield* control.deny("InvalidStateError");
      yield* control.deny("OperationError");
      const refusals = yield* Effect.forEach(
        ["no gesture", "open already", "other"],
        () => reasonOf(ContactPicker.select(["name"])),
        { concurrency: 1 },
      );
      expect(refusals).toStrictEqual(["NotAllowed", "InvalidState", "Failed"]);
    }).pipe(Effect.provide(TestContactPicker.layer())),
  );
});

it.effect("leaves out a property it does not know", () =>
  Effect.gen(function* () {
    const picker = ContactPicker.make({
      getProperties: () => Promise.resolve(["name", "birthday"]),
      select: () => Promise.resolve([]),
    });
    expect(yield* picker.properties).toStrictEqual(["name"]);
  }),
);

it.effect("fails Unsupported without navigator.contacts", () =>
  Effect.gen(function* () {
    const { supported } = yield* ContactPicker.ContactPicker;
    expect({
      supported,
      properties: yield* reasonOf(ContactPicker.properties),
      select: yield* reasonOf(ContactPicker.select(["name"])),
    }).toStrictEqual({ supported: false, properties: "Unsupported", select: "Unsupported" });
  }).pipe(Effect.provide(TestContactPicker.layer({ supported: false }))),
);
