/**
 * What `TrustedTypes` promises of a page that allows only the policy `a`: the
 * double's, and each engine's.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import { TrustedTypes } from "@thomasfosterau/effect-platform-browser";

/** Registers the contract over `layer`; `element` is one of that page's. */
export const trustedTypesContract = <E>(
  label: string,
  layer: Layer.Layer<TrustedTypes.TrustedTypes, E>,
  element: () => Pick<Element, "innerHTML">,
): void => {
  describe(`TrustedTypes contract (${label})`, () => {
    it.live("makes an allowed policy once, and refuses another", () =>
      Effect.gen(function* () {
        const first = yield* TrustedTypes.policy("a", { createHTML: (input) => `<b>${input}</b>` });
        const second = yield* TrustedTypes.policy("a", { createHTML: () => "ignored" });
        expect(second).toBe(first);
        const refused = yield* Effect.flip(TrustedTypes.policy("b", {}));
        expect(refused.reason).toBe("PolicyRefused");

        const value = yield* TrustedTypes.html(second, "hi");
        expect(String(value)).toBe("<b>hi</b>");
        const target = element();
        yield* TrustedTypes.setHtml(target, value);
        expect(target.innerHTML).toBe("<b>hi</b>");

        const missing = yield* Effect.flip(TrustedTypes.script(first, "run()"));
        expect(missing.reason).toBe("Failed");
      }).pipe(Effect.provide(layer)),
    );
  });
};
