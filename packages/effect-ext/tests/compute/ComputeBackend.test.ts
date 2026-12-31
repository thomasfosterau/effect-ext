import { describe, expect, it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as ComputeBackend from "@thomasfosterau/effect-ext/ComputeBackend";
import * as ComputeConformance from "@thomasfosterau/effect-ext/ComputeConformance";
import * as DType from "@thomasfosterau/effect-ext/DType";
import * as Kernel from "@thomasfosterau/effect-ext/Kernel";
import * as NdArray from "@thomasfosterau/effect-ext/NdArray";
import * as Panic from "@thomasfosterau/effect-ext/Panic";
import * as Random from "@thomasfosterau/effect-ext/Random";

const defect = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<unknown> =>
  Effect.map(Effect.exit(effect), (exit) => Result.getOrUndefined(Exit.findDefect(exit)));

const signature = (dtype: DType.DType, shape: ReadonlyArray<number>) => ({ dtype, shape });

const describeOutput = (kernel: Kernel.Kernel, inputs: ReadonlyArray<Kernel.Signature>) => {
  const out = Kernel.output(kernel, inputs);
  return `${out.dtype.name} [${out.shape.join(", ")}]`;
};

/** The CPU backend, but `add` subtracts. */
const wrong: ComputeBackend.Backend = {
  ...ComputeBackend.cpu,
  name: "wrong",
  run: (kernel, inputs, output) =>
    ComputeBackend.cpu.run(
      Schema.is(Kernel.Binary)(kernel) && kernel.op === "add" ? Kernel.binary("subtract") : kernel,
      inputs,
      output,
    ),
};

/** The CPU backend, but every download gains a leading axis. */
const reshaping: ComputeBackend.Backend = {
  ...ComputeBackend.cpu,
  name: "reshaping",
  download: (resident) =>
    Effect.flatMap(ComputeBackend.cpu.download(resident), (array) =>
      Effect.orDie(NdArray.reshape(array, [1, ...array.shape])),
    ),
};

const fill = (dtype: Kernel.Philox["dtype"]) =>
  Effect.map(
    ComputeBackend.compute(
      Kernel.philox({ seed: "turnout", stream: "seat", keys: [7, 9], dtype, shape: [5, 8] }),
      [],
    ),
    NdArray.toFlatArray,
  );

describe("Kernel", () => {
  it("infers the output by Ufunc's rules", () => {
    const u8 = signature(DType.u8, [3, 1]);
    const i8 = signature(DType.i8, [4]);
    const f32 = signature(DType.f32, [2, 5]);
    expect(describeOutput(Kernel.binary("add"), [u8, i8])).toBe("i16 [3, 4]");
    expect(describeOutput(Kernel.binary("divide"), [u8, i8])).toBe("f64 [3, 4]");
    expect(describeOutput(Kernel.binary("less"), [u8, i8])).toBe("bool [3, 4]");
    const flags = signature(DType.bool, [2]);
    expect(describeOutput(Kernel.binary("add"), [flags, flags])).toBe("u8 [2]");
    expect(describeOutput(Kernel.unary("negative"), [flags])).toBe("u8 [2]");
    expect(describeOutput(Kernel.unary("exp"), [f32])).toBe("f32 [2, 5]");
    expect(describeOutput(Kernel.unary("sqrt"), [u8])).toBe("f64 [3, 1]");
    expect(describeOutput(Kernel.reduce("sum"), [u8])).toBe("f64 []");
    expect(describeOutput(Kernel.reduce("max", { axis: -1 }), [f32])).toBe("f32 [2]");
    expect(describeOutput(Kernel.reduce("argmin", { axis: 0 }), [f32])).toBe("i32 [5]");
    expect(describeOutput(Kernel.cumsum(), [f32])).toBe("f32 [10]");
    expect(describeOutput(Kernel.cumsum({ axis: 1 }), [f32])).toBe("f32 [2, 5]");
    expect(describeOutput(Kernel.histogram({ bins: 8, min: 0, max: 1 }), [f32])).toBe("u32 [8]");
    expect(describeOutput(Kernel.philox({ seed: 1, dtype: "f32", shape: [3, 3] }), [])).toBe(
      "f32 [3, 3]",
    );
  });

  it("panics on inputs that do not fit", () => {
    const signatureResult = signature(DType.f32, [4]);
    expect(() => Kernel.output(Kernel.unary("exp"), [])).toThrow(Panic.InvalidArgumentError);
    expect(() =>
      Kernel.output(Kernel.binary("add"), [signatureResult, signature(DType.f32, [3])]),
    ).toThrow(Panic.InvalidArgumentError);
    expect(() => Kernel.output(Kernel.reduce("sum", { axis: 1 }), [signatureResult])).toThrow(
      Panic.InvalidArgumentError,
    );
    expect(() => Kernel.output(Kernel.cumsum({ axis: 2 }), [signatureResult])).toThrow(
      Panic.InvalidArgumentError,
    );
    expect(() =>
      Kernel.output(Kernel.histogram({ bins: 2, min: 1, max: 1 }), [signatureResult]),
    ).toThrow(Panic.InvalidArgumentError);
  });

  it.effect("is data: it decodes from and encodes to JSON-shaped values", () =>
    Effect.gen(function* () {
      const kernel = Kernel.philox({
        seed: "s",
        stream: 3,
        keys: [1, 2],
        dtype: "u32",
        shape: [4],
      });
      const encoded = yield* Schema.encodeEffect(Kernel.Kernel)(kernel);
      expect(yield* Schema.decodeEffect(Kernel.Kernel)(encoded)).toEqual(kernel);
      const bad = yield* Effect.exit(
        Schema.decodeUnknownEffect(Kernel.Kernel)({ _tag: "Unary", op: "frobnicate" }),
      );
      expect(Exit.isFailure(bad)).toBe(true);
      expect(Kernel.reduce("sum")).toEqual({ _tag: "Reduce", op: "sum" });
      expect(Kernel.arity(Kernel.philox({ seed: 0, dtype: "u32", shape: [] }))).toBe(0);
      expect(
        Kernel.philoxWords(
          Kernel.philox({ seed: 2 ** 40 + 5, stream: "x", dtype: "u32", shape: [] }),
        ),
      ).toMatchObject({ k0: 5, k1: 256 });
    }),
  );
});

describe("ComputeBackend.cpu", () => {
  it.effect("passes the conformance suite", () =>
    Effect.map(ComputeConformance.verify(), (mismatches) => expect(mismatches).toEqual([])),
  );

  it.effect("fills with exactly Random's keyed Philox draws", () =>
    Effect.gen(function* () {
      const draws = Random.keyedPhilox("turnout", { stream: "seat" });
      const expected = Array.makeBy(40, (index) => draws.u32(index, 7, 9));
      expect(yield* fill("u32")).toEqual(expected);
      expect(yield* fill("f64")).toEqual(Array.makeBy(40, (index) => draws.double(index, 7, 9)));
      const singles = yield* fill("f32");
      expect(singles).toEqual(Array.map(expected, (weight) => (weight >>> 8) / 2 ** 24));
      expect(Array.every(singles, (single) => Number(single) >= 0 && Number(single) < 1)).toBe(
        true,
      );
    }),
  );

  it.effect("bins histograms as NumPy does", () =>
    Effect.gen(function* () {
      const xs = yield* NdArray.fromArray(DType.f64, [0, 0.5, 1, 1.5, 2, -1, 3, Number.NaN, 1.999]);
      const counts = yield* ComputeBackend.compute(Kernel.histogram({ bins: 4, min: 0, max: 2 }), [
        xs,
      ]);
      // The last bin includes its right edge; outside values and NaN are dropped.
      expect(NdArray.toArray(counts)).toEqual([1, 1, 1, 3]);
    }),
  );

  it.effect("keeps residents between runs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const backend = ComputeBackend.cpu;
        const xs = yield* backend.upload(
          yield* NdArray.fromArray(DType.f32, [
            [1, 2, 3],
            [4, 5, 6],
          ]),
        );
        const squares = yield* backend.allocate(DType.f32, [2, 3]);
        yield* backend.run(Kernel.unary("square"), [xs], squares);
        const rows = yield* backend.allocate(DType.f32, [2]);
        yield* backend.run(Kernel.reduce("sum", { axis: 1 }), [squares], rows);
        const total = yield* backend.allocate(DType.f32, []);
        yield* backend.run(Kernel.reduce("sum"), [rows], total);
        expect(NdArray.toArray(yield* backend.download(rows))).toEqual([14, 77]);
        expect(NdArray.toArray(yield* backend.download(total))).toBe(91);
        const running = yield* backend.allocate(DType.f32, [2, 3]);
        yield* backend.run(Kernel.cumsum({ axis: 0 }), [xs], running);
        expect(NdArray.toArray(yield* backend.download(running))).toEqual([
          [1, 2, 3],
          [5, 7, 9],
        ]);
        expect(xs.backend).toBe("cpu");
        expect(xs.dtype).toBe(DType.f32);
      }),
    ),
  );

  it.effect("dies on an output of the wrong signature or a foreign array", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const backend = ComputeBackend.cpu;
        const xs = yield* backend.upload(yield* NdArray.fromArray(DType.f32, [1, 2]));
        const wrongType = yield* backend.allocate(DType.f64, [2]);
        expect(yield* defect(backend.run(Kernel.unary("exp"), [xs], wrongType))).toBeInstanceOf(
          Panic.InvalidArgumentError,
        );
        const foreign: ComputeBackend.Resident<"f32"> = {
          [ComputeBackend.ResidentTypeId]: ComputeBackend.ResidentTypeId,
          backend: "elsewhere",
          dtype: DType.f32,
          shape: [2],
        };
        expect(yield* defect(backend.run(Kernel.unary("exp"), [foreign], xs))).toBeInstanceOf(
          Panic.InvalidArgumentError,
        );
        expect(yield* defect(backend.download(foreign))).toBeInstanceOf(Panic.InvalidArgumentError);
      }),
    ),
  );

  it.effect("reports allocation failures as ComputeErrors", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.scoped(ComputeBackend.cpu.allocate(DType.f64, [2 ** 40])),
      );
      expect(error._tag).toBe("ComputeError");
      expect(error.message).toContain("cpu: allocate failed");
    }),
  );
});

describe("ComputeConformance", () => {
  it.effect("reports a backend that disagrees with the CPU", () =>
    Effect.gen(function* () {
      const mismatches = yield* ComputeConformance.verify({
        filter: (name) => name.startsWith("binary add f32"),
      }).pipe(Effect.provideService(ComputeBackend.ComputeBackend, wrong));
      expect(Array.map(mismatches, (mismatch) => mismatch.name)).toEqual([
        "binary add f32, broadcast [64, 1] by [33]",
      ]);
      expect(mismatches[0]?.reason).toMatch(/^element 0: expected/);
    }),
  );
});

layer(ComputeBackend.layer(reshaping))("ComputeConformance on an installed backend", (test) => {
  test.effect("reports outputs of the wrong shape", () =>
    Effect.map(
      ComputeConformance.verify({ filter: (name) => name === "reduce sum i32" }),
      (mismatches) =>
        expect(Array.map(mismatches, (mismatch) => mismatch.reason)).toEqual([
          "expected f64 [], got f64 [1]",
        ]),
    ),
  );

  test.effect("skips cases with an element type the backend does not hold", () =>
    Effect.map(
      ComputeConformance.verify({
        filter: (name) => name === "reduce sum i32",
        dtypes: ["f32", "i32", "u32", "bool"],
      }),
      (mismatches) => expect(mismatches).toEqual([]),
    ),
  );
});
