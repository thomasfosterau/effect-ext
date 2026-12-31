// Element-wise add and pairwise sum over 1e6 elements, against plain loops.
// Run with `vpx bench/ndarray.ts` from the package directory.
import * as Effect from "effect/Effect";
import * as DType from "../src/DType.ts";
import * as NdArray from "../src/NdArray.ts";
import * as Ufunc from "../src/Ufunc.ts";
import * as timing from "./timing.ts";

const total = 1_000_000;
const ROUNDS = 40;

const bestOf = (run: () => number): number => timing.bestOf(ROUNDS, run);

const rows: Array<[string, number]> = [];
for (const dtype of [DType.f64, DType.f32, DType.i32, DType.u8]) {
  const ndArray = Effect.runSync(NdArray.arange(dtype, 0, total));
  const second = Effect.runSync(NdArray.arange(dtype, 0, total));
  const out = Effect.runSync(NdArray.zeros(dtype, [total]));
  const firstData = ndArray.data;
  const secondData = second.data;
  const thirdData = out.data;
  rows.push([
    `${dtype.name} add, plain loop`,
    bestOf(() => {
      for (let index = 0; index < total; index++)
        thirdData[index] = firstData[index] + secondData[index];
      return thirdData[1];
    }),
  ]);
  rows.push([
    `${dtype.name} Ufunc.add into out`,
    bestOf(() => Effect.runSync(Ufunc.add(ndArray, second, { out })).data[1]),
  ]);
  rows.push([
    `${dtype.name} Ufunc.add allocating`,
    bestOf(() => Effect.runSync(Ufunc.add(ndArray, second)).data[1]),
  ]);
  rows.push([
    `${dtype.name} sum, plain loop`,
    bestOf(() => {
      let scale = 0;
      for (let index = 0; index < total; index++) scale += firstData[index];
      return scale;
    }),
  ]);
  rows.push([`${dtype.name} Ufunc.sum (pairwise)`, bestOf(() => Ufunc.sum(ndArray))]);
}
const firstNdArray = Effect.runSync(
  NdArray.reshape(Effect.runSync(NdArray.arange(DType.f64, 0, total)), [1000, 1000]),
);
const secondNdArray = NdArray.transpose(firstNdArray);
rows.push([
  "f64 add of a 1000x1000 transpose",
  bestOf(() => Effect.runSync(Ufunc.add(secondNdArray, 1)).data[1]),
]);
rows.push([
  "f64 sumAxis(0) of 1000x1000",
  bestOf(() => Effect.runSync(Ufunc.sumAxis(firstNdArray, 0)).data[1]),
]);

for (const [name, ms] of rows) console.log(`${name.padEnd(40)} ${ms.toFixed(3)} ms`);
