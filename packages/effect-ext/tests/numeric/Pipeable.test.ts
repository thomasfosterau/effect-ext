import { describe, expect, it } from "vite-plus/test";
import * as Complex from "@thomasfosterau/effect-ext/Complex";

describe("Pipeable values", () => {
  it("Complex values pipe through data-last operators", () => {
    expect(Complex.make(3, 4).pipe(Complex.mul(Complex.i), Complex.conj, Complex.toString)).toBe(
      "-4-3i",
    );
  });
});
