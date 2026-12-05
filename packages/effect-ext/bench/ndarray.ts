// Element-wise add and pairwise sum over 1e6 elements, against plain loops.
// Run with `vpx bench/ndarray.ts` from the package directory.
import * as Effect from "effect/Effect";
import * as DType from "../src/DType.ts";
import * as NdArray from "../src/NdArray.ts";
import * as Ufunc from "../src/Ufunc.ts";
import * as timing from "./timing.ts";

const N = 1_000_000;
const ROUNDS = 40;

const bestOf = (run: () => number): number => timing.bestOf(ROUNDS, run);

const rows: Array<[string, number]> = [];
for (const dtype of [DType.f64, DType.f32, DType.i32, DType.u8]) {
  const a = Effect.runSync(NdArray.arange(dtype, 0, N));
  const b = Effect.runSync(NdArray.arange(dtype, 0, N));
  const out = Effect.runSync(NdArray.zeros(dtype, [N]));
  const x = a.data;
  const y = b.data;
  const o = out.data;
  rows.push([
    `${dtype.name} add, plain loop`,
    bestOf(() => {
      for (let i = 0; i < N; i++) o[i] = x[i] + y[i];
      return o[1];
    }),
  ]);
  rows.push([
    `${dtype.name} Ufunc.add into out`,
    bestOf(() => Effect.runSync(Ufunc.add(a, b, { out })).data[1]),
  ]);
  rows.push([
    `${dtype.name} Ufunc.add allocating`,
    bestOf(() => Effect.runSync(Ufunc.add(a, b)).data[1]),
  ]);
  rows.push([
    `${dtype.name} sum, plain loop`,
    bestOf(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += x[i];
      return s;
    }),
  ]);
  rows.push([`${dtype.name} Ufunc.sum (pairwise)`, bestOf(() => Ufunc.sum(a))]);
}
const m = Effect.runSync(
  NdArray.reshape(Effect.runSync(NdArray.arange(DType.f64, 0, N)), [1000, 1000]),
);
const t = NdArray.transpose(m);
rows.push([
  "f64 add of a 1000x1000 transpose",
  bestOf(() => Effect.runSync(Ufunc.add(t, 1)).data[1]),
]);
rows.push([
  "f64 sumAxis(0) of 1000x1000",
  bestOf(() => Effect.runSync(Ufunc.sumAxis(m, 0)).data[1]),
]);

for (const [name, ms] of rows) console.log(`${name.padEnd(40)} ${ms.toFixed(3)} ms`);
