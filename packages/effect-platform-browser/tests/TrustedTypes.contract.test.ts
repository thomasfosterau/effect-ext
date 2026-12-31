/** The Trusted Types contract, held by the double, and what an agent without them does. */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { TrustedTypes } from "@thomasfosterau/effect-platform-browser";
import { TestTrustedTypes } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { trustedTypesContract } from "./contract/TrustedTypes.contract.ts";

trustedTypesContract("double", TestTrustedTypes.layer({ allowed: ["a"] }), () => {
  const held = { html: "" };
  return {
    get innerHTML() {
      return held.html;
    },
    // An element keeps the text of what it is given.
    set innerHTML(value) {
      held.html = Array.join([value], "");
    },
  };
});

const RULES: TrustedTypes.Rules = {
  createHTML: (input) => input.toUpperCase(),
  createScriptURL: (input) => `/scripts/${input}`,
};

const made = () => "made";

const asked: Array<string> = [];

/** A page that refuses the first policy it is asked for. */
const refusingFirst = (name: string): TrustedTypes.TrustedTypePolicyLike => {
  asked.push(name);
  if (asked.length === 1) throw new TypeError("not yet");
  return { name, createHTML: made, createScript: made, createScriptURL: made };
};

describe("TrustedTypes", () => {
  it.effect("applies the rules without the API, to plain strings", () =>
    Effect.gen(function* () {
      const policy = yield* TrustedTypes.policy("any", RULES);
      expect(yield* TrustedTypes.html(policy, "hi")).toBe("HI");
      expect(yield* TrustedTypes.scriptUrl(policy, "app.js")).toBe("/scripts/app.js");
      expect((yield* Effect.flip(TrustedTypes.script(policy, "x"))).reason).toBe("Failed");
      expect(yield* (yield* TestTrustedTypes.Control).policies).toStrictEqual([]);
    }).pipe(Effect.provide(TestTrustedTypes.layer({ supported: false }))),
  );

  it.effect("makes a policy again after the page refused it", () =>
    Effect.gen(function* () {
      const service = TrustedTypes.make({ createPolicy: refusingFirst });
      expect((yield* Effect.flip(service.policy("a", RULES))).reason).toBe("PolicyRefused");
      expect(yield* TrustedTypes.html(yield* service.policy("a", RULES), "hi")).toBe("made");
    }),
  );

  it.effect("serialises a trusted value as its text", () =>
    Effect.gen(function* () {
      const policy = yield* TrustedTypes.policy("any", RULES);
      const value = yield* TrustedTypes.html(policy, "hi");
      expect(Predicate.isString(value) ? "a plain string" : value.toJSON()).toBe("HI");
    }).pipe(Effect.provide(TestTrustedTypes.layer())),
  );
});
