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
  browserTests: true,
  entry: {
    index: "src/index.ts",
    AppBadge: "src/AppBadge.ts",
    Serial: "src/Serial.ts",
    Usb: "src/Usb.ts",
    Reporting: "src/Reporting.ts",
    ComputePressure: "src/ComputePressure.ts",
    Hid: "src/Hid.ts",
    Sensors: "src/Sensors.ts",
    WorkerScope: "src/WorkerScope.ts",
    WorkerRuntime: "src/WorkerRuntime.ts",
    WebTransport: "src/WebTransport.ts",
    WorkerMessaging: "src/WorkerMessaging.ts",
    Blobs: "src/Blobs.ts",
    Compression: "src/Compression.ts",

    Canvas: "src/Canvas.ts",
    CanvasTesting: "src/CanvasTesting.ts",
    CookieStore: "src/CookieStore.ts",
    EventSource: "src/EventSource.ts",
    Performance: "src/Performance.ts",
    PlatformAdapter: "src/PlatformAdapter.ts",
    Caches: "src/Caches.ts",
    StorageBuckets: "src/StorageBuckets.ts",
    TaskScheduler: "src/TaskScheduler.ts",
    BrowserFileSystem: "src/BrowserFileSystem.ts",
    MediaCapabilities: "src/MediaCapabilities.ts",
    MemoryFileSystemHandle: "src/MemoryFileSystemHandle.ts",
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
