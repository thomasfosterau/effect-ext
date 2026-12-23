/**
 * The Trusted Types contract over each engine's own, in a frame whose policy
 * allows only `a`: the test page itself must keep running Vitest.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { TrustedTypes } from "@thomasfosterau/effect-platform-browser";
import { trustedTypesContract } from "../contract/TrustedTypes.contract.ts";

const frame = document.createElement("iframe");
frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="trusted-types a; require-trusted-types-for 'script'"><p></p>`;

const loaded = Effect.callback<void>((resume) => {
  frame.addEventListener("load", () => resume(Effect.void), { once: true });
  document.body.append(frame);
});

/** The frame's own `trustedTypes`, which the DOM lib does not have. */
const framed = (): Option.Option<TrustedTypes.TrustedTypesLike> =>
  Option.flatMap(Option.fromNullOr(frame.contentWindow), (page) => {
    const scope: { readonly trustedTypes?: TrustedTypes.TrustedTypesLike } & Pick<Window, "name"> =
      page;
    return Option.fromUndefinedOr(scope.trustedTypes);
  });

const paragraph = (): HTMLElement =>
  frame.contentDocument?.querySelector("p") ?? document.createElement("p");

describe.runIf("trustedTypes" in globalThis)("TrustedTypes", () => {
  trustedTypesContract(
    "browser",
    Layer.effect(
      TrustedTypes.TrustedTypes,
      Effect.map(loaded, () => TrustedTypes.make(Option.getOrUndefined(framed()))),
    ),
    paragraph,
  );

  describe("TrustedTypes under require-trusted-types-for", () => {
    it.live("fails a plain string", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(TrustedTypes.setHtml(paragraph(), "<b>hi</b>"));
        expect(error.reason).toBe("Failed");
      }),
    );
  });
});

describe.skipIf("trustedTypes" in globalThis)("TrustedTypes in a browser without it", () => {
  it.live("gives plain strings", () =>
    Effect.gen(function* () {
      const policy = yield* TrustedTypes.policy("a", { createHTML: (input) => input });
      expect(yield* TrustedTypes.html(policy, "<b>hi</b>")).toBe("<b>hi</b>");
    }).pipe(Effect.provide(TrustedTypes.layer)),
  );
});
