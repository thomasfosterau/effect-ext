---
"@thomasfosterau/effect-platform-worker-shared": minor
---

Deprecate `TaskScheduler.make` and `TaskScheduler.layer` in favour of `effect/ui/html`'s `HtmlScheduler`, which runs in a window and in every worker scope, and in a benchmark (`bench/scheduler.browser.ts`) matched it on CPU-bound fiber work and on input latency in Chromium, Firefox and WebKit.

To migrate, replace `TaskScheduler.layer()` with `HtmlScheduler.layer()` (`import { HtmlScheduler } from "effect/ui/html"`). For a priority, replace `TaskScheduler.layer({ priority: "background" })` with `yield* Effect.yieldNowWith(1)` at the start of the background work (below 0 is `"user-blocking"`). `TaskScheduler.withPriority` and `yieldToMain` stay.
