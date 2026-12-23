import * as Layer from "effect/Layer";
import { Caches, memoryCacheStorage } from "@thomasfosterau/effect-platform-worker-shared/Caches";
import { cachesContract } from "./contract/Caches.contract.ts";

cachesContract(
  "memory",
  Layer.sync(Caches, () => memoryCacheStorage()),
);
