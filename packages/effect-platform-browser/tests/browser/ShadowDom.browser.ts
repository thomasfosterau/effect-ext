import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ShadowDom } from "@thomasfosterau/effect-platform-browser";
import { shadowDomContract } from "../contract/ShadowDom.contract.ts";

shadowDomContract("browser");

describe("ShadowDom in the browser", () => {
  it.live("an adopted style applies to the root's content", () =>
    Effect.gen(function* () {
      const element = document.createElement("div");
      document.body.append(element);
      const root = yield* ShadowDom.attach(element, {
        mode: "open",
        styles: ["p { margin-left: 7px }"],
      });
      root.innerHTML = "<p>styled</p>";
      const paragraph = root.querySelector("p");
      expect(paragraph === null ? "" : getComputedStyle(paragraph).marginLeft).toBe("7px");
      element.remove();
    }),
  );

  it.live("attach fails NotSupported for an element that cannot host a root", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        ShadowDom.attach(document.createElement("input"), { mode: "open" }),
      );
      expect(error.reason).toBe("NotSupported");
    }),
  );
});
