---
"@thomasfosterau/effect-ext": minor
---

Add `Recyclable`, a trait for objects that reset themselves for reuse, and `Pool`, pools of reusable objects that a reset frees all at once: `take`, an O(1) `reset`, `makeScoped`, `resetOnClose` / `resetAfter` to reset with a `Scope` or around an effect, and `checked` pools whose `isCurrent` / `checkUnsafe` catch an instance kept past a reset.
