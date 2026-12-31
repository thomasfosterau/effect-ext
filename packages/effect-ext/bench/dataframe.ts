// A 1e6-row group-by (151 divisions by 5 age bands, sum and mean of a
// float column), against a plain loop over the same arrays.
// Run with `vpx bench/dataframe.ts` from the package directory.
import * as Column from "../src/Column.ts";
import * as DataFrame from "../src/DataFrame.ts";
import * as DType from "../src/DType.ts";
import * as Random from "../src/Random.ts";
import * as timing from "./timing.ts";

const total = 1_000_000;
const DIVISIONS = 151;
const BANDS = 5;
const ROUNDS = 10;

const rng = Random.philox(1);
const divisions = Array.from(
  { length: DIVISIONS },
  (_, index) => `D${String(index).padStart(3, "0")}`,
);
const codes = Int32Array.from({ length: total }, () => rng.nextBelow(DIVISIONS));
const bands = Int32Array.from({ length: total }, () => rng.nextBelow(BANDS));
const votes = Float64Array.from({ length: total }, () => rng.nextDouble() * 1000);

const df = DataFrame.make({
  division: Column.fromCodes(divisions, codes),
  band: Column.fromArray(DType.i32, bands),
  votes: Column.fromArray(DType.f64, votes),
});

const rows: Array<[string, number]> = [
  [
    "plain loop: sums and counts per cell",
    timing.bestOf(ROUNDS, () => {
      const sums = new Float64Array(DIVISIONS * BANDS);
      const counts = new Uint32Array(DIVISIONS * BANDS);
      for (let index = 0; index < total; index++) {
        const cell = codes[index] * BANDS + bands[index];
        sums[cell] += votes[index];
        counts[cell]++;
      }
      return sums[0] / counts[0];
    }),
  ],
  [
    "groupBy(division): sum, mean",
    timing.bestOf(
      ROUNDS,
      () =>
        DataFrame.groupBy(df, ["division"], {
          sum: DataFrame.sum("votes"),
          mean: DataFrame.mean("votes"),
        }).length,
    ),
  ],
  [
    "groupBy(division, band): sum, mean",
    timing.bestOf(
      ROUNDS,
      () =>
        DataFrame.groupBy(df, ["division", "band"], {
          sum: DataFrame.sum("votes"),
          mean: DataFrame.mean("votes"),
        }).length,
    ),
  ],
];

for (const [name, ms] of rows) console.log(`${name.padEnd(40)} ${ms.toFixed(1)} ms`);
