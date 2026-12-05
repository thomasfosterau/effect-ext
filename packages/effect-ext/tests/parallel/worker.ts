import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner";
import * as Layer from "effect/Layer";
import * as Parallel from "../../src/Parallel.ts";
import { handlers } from "./tasks.ts";

NodeRuntime.runMain(
  Layer.launch(Parallel.layerServer(handlers).pipe(Layer.provide(NodeWorkerRunner.layer))),
);
