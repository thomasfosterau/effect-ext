// Per-string cost of `Str` views over short slices of one buffer: equality,
// order and decoding. Run with `vpx bench/str.ts` from the package directory.
import * as Str from "../src/Str.ts";
import * as timing from "./timing.ts";

const COUNT = 50_000;
const ROUNDS = 60;

const makeInput = (width: number) => {
  const bytes = new Uint8Array(COUNT * width);
  for (let index = 0; index < bytes.length; index++) bytes[index] = 0x61 + ((index * 7) % 26);
  return bytes;
};

const bestOf = (run: () => number): number => (timing.bestOf(ROUNDS, run) * 1e6) / COUNT;

const views = (bytes: Uint8Array, width: number) => {
  const out: Array<Str.Str> = [];
  for (let index = 0; index < COUNT; index++) {
    out.push(Str.fromUtf8Unsafe(bytes.subarray(index * width, (index + 1) * width)));
  }
  return out;
};

const rows: Array<[string, number]> = [];
for (const width of [4, 8, 12, 16, 64]) {
  const bytes = makeInput(width);
  const keys = views(bytes.slice(), width);
  rows.push([
    `${width} B: subarray + fromUtf8Unsafe + len`,
    bestOf(() => {
      let total = 0;
      for (let index = 0; index < COUNT; index++) {
        total += Str.len(Str.fromUtf8Unsafe(bytes.subarray(index * width, (index + 1) * width)));
      }
      return total;
    }),
  ]);
  rows.push([
    `${width} B: Str.Equivalence(view, key), equal`,
    bestOf(() => {
      let equal = 0;
      for (let index = 0; index < COUNT; index++) {
        const view = Str.fromUtf8Unsafe(bytes.subarray(index * width, (index + 1) * width));
        if (Str.Equivalence(view, keys[index])) equal++;
      }
      return equal;
    }),
  ]);
  rows.push([
    `${width} B: Str.Order(view, key), equal`,
    bestOf(() => {
      let sum = 0;
      for (let index = 0; index < COUNT; index++) {
        const view = Str.fromUtf8Unsafe(bytes.subarray(index * width, (index + 1) * width));
        sum += Str.Order(view, keys[index]);
      }
      return sum;
    }),
  ]);
  rows.push([
    `${width} B: String(view)`,
    bestOf(() => {
      let total = 0;
      for (let index = 0; index < COUNT; index++) {
        total += String(
          Str.fromUtf8Unsafe(bytes.subarray(index * width, (index + 1) * width)),
        ).length;
      }
      return total;
    }),
  ]);
}
const multi = new TextEncoder().encode("héllo wörld!".repeat(COUNT));
const multiWidth = multi.length / COUNT;
rows.push([
  `${multiWidth} B non-ASCII: String(view)`,
  bestOf(() => {
    let total = 0;
    for (let index = 0; index < COUNT; index++) {
      total += String(
        Str.fromUtf8Unsafe(multi.subarray(index * multiWidth, (index + 1) * multiWidth)),
      ).length;
    }
    return total;
  }),
]);

console.log(`| Operation | Per string |\n| --- | --: |`);
for (const [name, ns] of rows) console.log(`| ${name} | ${ns.toFixed(0)} ns |`);
