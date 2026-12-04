#!/usr/bin/env node
/**
 * The `asyncapigen` bin: runs the built CLI (`dist/bin.js`). In the
 * workspace, run `vp run -r build` first.
 *
 * @module bin/asyncapigen
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const entry = new URL("../dist/bin.js", import.meta.url);
if (!existsSync(fileURLToPath(entry))) {
  console.error(
    `asyncapigen: ${fileURLToPath(entry)} does not exist. In the workspace, run \`vp run -r build\` first.`,
  );
  process.exit(1);
}
await import(entry.href);
