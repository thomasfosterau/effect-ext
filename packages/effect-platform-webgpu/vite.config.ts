import { type CoverageFloor, packageConfig } from "../../vite.package.ts";

// Coverage ratchet: the measured % at adoption (in the comments),
// rounded down to the integer. Raise a metric as coverage rises; never lower one.
export const coverageFloor: CoverageFloor = {
  lines: 100, // 100
  branches: 100, // 100
  functions: 100, // 100
  statements: 100, // 100
};

export default packageConfig({
  coverageFloor,
  entry: {
    index: "src/index.ts",
    Gpu: "src/Gpu.ts",
    GpuBuffer: "src/GpuBuffer.ts",
    GpuCanvas: "src/GpuCanvas.ts",
    GpuCommands: "src/GpuCommands.ts",
    GpuError: "src/GpuError.ts",
    GpuPipeline: "src/GpuPipeline.ts",
    GpuResource: "src/GpuResource.ts",
    GpuTesting: "src/GpuTesting.ts",
  },
});
