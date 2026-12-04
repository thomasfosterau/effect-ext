/**
 * The `asyncapigen` bin's entry point, built to `dist/bin.js` and loaded by
 * `bin/asyncapigen.js`.
 */
import * as Effect from "effect/Effect";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { run } from "./Cli.ts";

run.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
