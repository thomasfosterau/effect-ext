---
"@thomasfosterau/effect-ext": minor
---

`Pool` is renamed `ObjectPool` (`@thomasfosterau/effect-ext/ObjectPool`, and `ObjectPool` on the barrel), so it no longer shares a name with `effect/Pool`, an unrelated pool of scoped resources. The interface `Pool.Pool` is now `ObjectPool.ObjectPool`; nothing else changes. `@thomasfosterau/effect-ext/Pool` and the barrel's `Pool` stay as deprecated aliases for this minor and are removed in 0.12.0.
