/**
 * A private package of worked examples, outside the published packages so
 * the peer-floor check (which covers what is published) leaves them alone:
 * they depend on effect-xml, which effect-ext does not.
 */
import { defineConfig } from "vite-plus";
import { effectExtAlias } from "../../vite.package.ts";

export default defineConfig({
  run: {
    tasks: {
      check: {
        command: "tsc -p tsconfig.json && tsc -p worker/tsconfig.json",
        cache: { input: [{ auto: true }, "!node_modules/**"], output: [] },
      },
      "test:unit": {
        command: "vp test run tests",
        cache: { input: [{ auto: true }, "!node_modules/**"], output: [] },
      },
      // No coverage floor: the examples aren't published. The name puts them
      // in `vp run -r test:coverage`, the task CI runs.
      "test:coverage": {
        command: "vp test run tests",
        cache: { input: [{ auto: true }, "!node_modules/**"], output: [] },
      },
    },
  },
  resolve: { alias: effectExtAlias },
  test: { include: ["tests/**/*.test.ts"], testTimeout: 30_000 },
});
