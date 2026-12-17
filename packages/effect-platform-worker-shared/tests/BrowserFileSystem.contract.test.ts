import { layerHandle } from "@thomasfosterau/effect-platform-worker-shared/BrowserFileSystem";
import { make } from "@thomasfosterau/effect-platform-worker-shared/MemoryFileSystemHandle";
import { browserFileSystemContract } from "./contract/BrowserFileSystem.contract.ts";

browserFileSystemContract("memory handle", layerHandle(make()));
