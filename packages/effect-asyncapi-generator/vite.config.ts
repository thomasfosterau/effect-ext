import { type CoverageFloor, packageConfig } from "../../vite.package.ts";

// Coverage ratchet: the measured % at adoption (in the comments),
// rounded down to the integer. Raise a metric as coverage rises; never lower one.
export const coverageFloor: CoverageFloor = {
  statements: 96, // 96.88
  branches: 88, // 88.23
  functions: 94, // 94.94
  lines: 97, // 97.46
};

export default packageConfig({
  coverageFloor,
  // The bin's entry point: a one-line, side-effecting launcher of `Cli.run`.
  coverageExclude: ["src/bin.ts"],
  entry: {
    index: "src/index.ts",
    AsyncApiGenerator: "src/AsyncApiGenerator.ts",
    Cli: "src/Cli.ts",
    // Built, not exported: `bin/asyncapigen.js` imports `dist/bin.js`.
    bin: "src/bin.ts",
  },
});
