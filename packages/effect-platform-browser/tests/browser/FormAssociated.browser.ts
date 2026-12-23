/**
 * Form-associated custom elements from `CustomElements.define`, in each
 * browser: the value reaches the form's data, and reset and disabling reach
 * the element. Restoring state across a reload needs a navigation, which a
 * Vitest browser run cannot make; the Node suite drives that callback.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { CustomElements } from "@thomasfosterau/effect-platform-browser";

const setValue = (parts: CustomElements.Parts, value: string) =>
  Effect.sync(() => Option.map(parts.internals, (internals) => internals.setFormValue(value)));

describe("Form-associated elements in the browser", () => {
  it.live("submit their value and hear reset and disabling", () =>
    Effect.gen(function* () {
      const heard: Array<string> = [];
      yield* CustomElements.define("x-rating", {
        formAssociated: true,
        shadow: { mode: "open", styles: [":host { display: inline-block }"] },
        connected: (_element, parts) => setValue(parts, "5"),
        formReset: (_element, parts) =>
          Effect.andThen(
            setValue(parts, "0"),
            Effect.sync(() => heard.push("reset")),
          ),
        formDisabled: (_element, disabled) => Effect.sync(() => heard.push(`disabled ${disabled}`)),
      }).pipe(Effect.provide(CustomElements.layer));
      const form = document.createElement("form");
      form.innerHTML = `<fieldset><x-rating name="rating"></x-rating></fieldset>`;
      document.body.append(form);
      yield* Effect.sleep("10 millis");
      const element = form.querySelector("x-rating");
      expect(element?.shadowRoot?.adoptedStyleSheets).toHaveLength(1);
      expect(new FormData(form).get("rating")).toBe("5");
      form.reset();
      form.querySelector("fieldset")?.setAttribute("disabled", "");
      yield* Effect.sleep("10 millis");
      expect(new FormData(form).get("rating")).toBeNull();
      expect(heard).toStrictEqual(["reset", "disabled true"]);
      form.remove();
    }),
  );
});
