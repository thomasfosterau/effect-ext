---
"@thomasfosterau/effect-platform-worker-shared": minor
"@thomasfosterau/effect-platform-service-worker": minor
---

`Caches` (the Cache Storage API as typed effects) moves to `effect-platform-worker-shared`, so a page can use it without depending on the service worker package.

**Deprecated:** `@thomasfosterau/effect-platform-service-worker/Caches`, and `Caches` from that package's index. Both re-export the new module, and are removed in 0.16.0. Import `@thomasfosterau/effect-platform-worker-shared/Caches` instead.
