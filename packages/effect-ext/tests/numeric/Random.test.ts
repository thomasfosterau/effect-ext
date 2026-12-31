import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as EffectRandom from "effect/Random";
import * as fc from "fast-check";
import * as Random from "@thomasfosterau/effect-ext/Random";
import { philoxBlock } from "../../src/internal/random/philox.ts";
import { mulhi32 } from "../../src/internal/random/words.ts";

const hex = (words: ArrayLike<number>) =>
  globalThis.Array.from(words, (index) => index.toString(16).padStart(8, "0")).join(" ");

const block = (
  keys: readonly [number, number],
  coefficients: readonly [number, number, number, number],
) => {
  const out = new Uint32Array(4);
  philoxBlock(
    keys[0],
    keys[1],
    coefficients[0],
    coefficients[1],
    coefficients[2],
    coefficients[3],
    out,
    0,
  );
  return hex(out);
};

const draws = (generator: Random.Generator, count: number) =>
  Array.makeBy(count, () => generator.nextU32());

/** mulberry32 as politic and the atlas wrote it, before the shared module. */
const referenceMulberry32 = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let currentState = state;
    currentState = Math.imul(currentState ^ (currentState >>> 15), currentState | 1);
    currentState ^=
      currentState + Math.imul(currentState ^ (currentState >>> 7), currentState | 61);
    return ((currentState ^ (currentState >>> 14)) >>> 0) / 4294967296;
  };
};

describe("Random", () => {
  it("mulhi32 matches a bigint reference", () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffffffff }), fc.nat({ max: 0xffffffff }), (left, right) => {
        expect(mulhi32(left, right)).toBe(Number((BigInt(left) * BigInt(right)) >> 32n));
      }),
    );
  });

  it("Philox4x32-10 matches the Random123 known-answer vectors", () => {
    expect(block([0, 0], [0, 0, 0, 0])).toBe("6627e8d5 e169c58d bc57ac4c 9b00dbd8");
    expect(block([0xffffffff, 0xffffffff], [0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff])).toBe(
      "408f276d 41c83b0e a20bc7c6 6d5451fd",
    );
    expect(block([0xa4093822, 0x299f31d0], [0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344])).toBe(
      "d16cfe09 94fdcceb 5001e420 24126ea1",
    );
  });

  it("PCG32 matches pcg32-demo", () => {
    expect(hex(draws(Random.pcg32(42, { stream: 54 }), 6))).toBe(
      "a15c02b7 7b47f409 ba1d3330 83d2f293 bfa4784b cbed606e",
    );
  });

  it("mulberry32 reproduces the reference sequence, and its state restores", () => {
    const next = referenceMulberry32(12345);
    const dice = Random.mulberry32(12345);
    const expected = Array.makeBy(100, () => next());
    expect(Array.makeBy(100, () => dice.nextFloat32())).toEqual(expected);
    const restored = Random.mulberry32(0);
    restored.state = dice.state;
    expect(restored.nextU32()).toBe(dice.nextU32());
  });

  it("mix keeps its pinned outputs", () => {
    // Seeded worlds depend on these exact values.
    expect([
      Random.mix(0, 0, 0, 0),
      Random.mix(1, 2, 3, 4),
      Random.mix(0xffffffff, 7, 365, 10),
    ]).toEqual([3346343940, 1092688319, 856123319]);
    expect(Random.keyedMix(1).u32(2, 3, 4)).toBe(Random.mix(1, 2, 3, 4));
    expect(Random.keyedMix(1).double(2, 3, 4)).toBe(Random.mix(1, 2, 3, 4) / 4294967296);
  });

  it("bulk fills equal one-at-a-time draws, from any starting offset", () => {
    const makers = [() => Random.philox(7), () => Random.pcg32(7), () => Random.mulberry32(7)];
    Array.forEach(makers, (make) =>
      Array.forEach([0, 1, 2, 3, 5], (skip) => {
        const firstGenerator = make();
        const secondGenerator = make();
        draws(firstGenerator, skip);
        draws(secondGenerator, skip);
        expect(globalThis.Array.from(firstGenerator.fillU32(new Uint32Array(37)))).toEqual(
          draws(secondGenerator, 37),
        );
        expect(firstGenerator.nextU32()).toBe(secondGenerator.nextU32());
      }),
    );
  });

  it("streams and splits are reproducible and distinct", () => {
    const generator = Random.philox("seed", { stream: "x" });
    const first = generator.nextU32();
    expect(Random.philox("seed", { stream: "x" }).nextU32()).toBe(first);
    expect(Random.philox("seed", { stream: "y" }).nextU32()).not.toBe(first);

    const parent = Random.pcg32(1);
    const child = parent.split("weather").nextU32();
    parent.nextU32();
    expect(parent.split("weather").nextU32()).toBe(child);
    expect(parent.split("traffic").nextU32()).not.toBe(child);

    const clone = generator.clone();
    expect(clone.nextU32()).toBe(generator.nextU32());
  });

  it("split and clone hold for every generator", () => {
    const makers = [() => Random.philox(2), () => Random.pcg32(2), () => Random.mulberry32(2)];
    Array.forEach(makers, (make) => {
      const generator = make();
      generator.nextU32();
      expect(draws(generator.clone(), 5)).toEqual(draws(generator.clone(), 5));
      expect(draws(generator.split("a"), 5)).toEqual(draws(make().split("a"), 5));
      expect(draws(generator.split("a"), 5)).not.toEqual(draws(generator.split("b"), 5));
      expect(draws(generator.split("a"), 5)).not.toEqual(draws(generator.clone(), 5));
    });
    expect(globalThis.Array.from(Random.fillU32(Random.philox(1), new Uint32Array(3)))).toEqual(
      draws(Random.philox(1), 3),
    );
  });

  it("keyed Philox is one block of the counter (a, b, c, stream)", () => {
    const keyed = Random.keyedPhilox(9);
    expect(keyed.u32(1, 2, 3)).toBe(Random.keyedPhilox(9).u32(1, 2, 3));
    expect(keyed.u32(1, 2, 3)).not.toBe(keyed.u32(1, 2, 4));
    const out = new Uint32Array(4);
    philoxBlock(9, 0, 1, 2, 3, 0, out, 0);
    expect(keyed.u32(1, 2, 3)).toBe(out[0]);
    expect(keyed.double(1, 2, 3)).toBe(keyed.u32(1, 2, 3) / 4294967296);
  });

  it("doubles are in [0, 1) and roughly uniform", () => {
    const xs = globalThis.Array.from(
      Random.fillDouble(Random.philox(3), new Float64Array(100_000)),
    );
    expect(Array.every(xs, (xValue) => xValue >= 0 && xValue < 1)).toBe(true);
    expect(
      Math.abs(Array.reduce(xs, 0, (sum, xValue) => sum + xValue) / xs.length - 0.5),
    ).toBeLessThan(0.005);
  });

  it("nextBelow is in range and unbiased", () => {
    const rng = Random.pcg32(11);
    const rolls = Array.makeBy(60_000, () => rng.nextBelow(6));
    const counts = Array.makeBy(6, (face) => Array.filter(rolls, (roll) => roll === face).length);
    expect(Array.every(counts, (count) => Math.abs(count - 10_000) < 400)).toBe(true);
    expect(rng.nextBelow(1)).toBe(0);
    // Just over 2^31: half the words are rejected, so the rejection loop runs.
    const half = 0x80000001;
    expect(
      Array.every(
        Array.makeBy(64, () => rng.nextBelow(half)),
        (xValue) => xValue < half,
      ),
    ).toBe(true);
    expect(rng.nextBelow(0x100000000)).toBeLessThan(0x100000000);
  });

  it("rejects an unusable seed", () => {
    expect(() => Random.philox(-1)).toThrow(/non-negative safe integer/);
    expect(() => Random.pcg32(1.5)).toThrow(/non-negative safe integer/);
  });

  it.effect("drives Effect's Random service reproducibly", () =>
    Effect.gen(function* () {
      const program = Effect.all(
        [EffectRandom.next, EffectRandom.nextIntBetween(1, 6), EffectRandom.nextInt],
        { concurrency: 1 },
      );
      const left = yield* program.pipe(Random.withGenerator(Random.philox(5)));
      const generator = yield* Random.withGenerator(program, Random.philox(5));
      expect(left).toEqual(generator);
      expect(Number.isSafeInteger(left[2])).toBe(true);
    }),
  );
});
