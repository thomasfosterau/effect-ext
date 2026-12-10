import { describe, expect, it } from "@effect/vitest";
import * as Recyclable from "@thomasfosterau/effect-ext/Recyclable";

describe("Recyclable", () => {
  it("recognises only a method under the symbol", () => {
    expect(Recyclable.isRecyclable({ [Recyclable.symbol]: () => {} })).toBe(true);
    expect(Recyclable.isRecyclable({ [Recyclable.symbol]: 1 })).toBe(false);
    expect(Recyclable.isRecyclable(null)).toBe(false);
    expect(Recyclable.isRecyclable("text")).toBe(false);
  });
});
