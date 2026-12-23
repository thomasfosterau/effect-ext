---
"@thomasfosterau/effect-platform-browser": minor
"@thomasfosterau/effect-platform-worker-shared": minor
---

Add browser reports, compute pressure and Trusted Types.

- `Reporting` (worker-shared): policy violations, deprecations and interventions as a stream, and `layerLogger` to send them to Effect's logger.
- `ComputePressure` (worker-shared): how hard the CPU is working, as a stream (Chromium).
- `TrustedTypes`: policies by name for pages that require Trusted Types, giving plain strings where the browser lacks them.
- `BrowserTesting`: `TestReporting`, `TestComputePressure` and `TestTrustedTypes`.
