---
"@thomasfosterau/effect-ext": minor
---

New `Random` module: seeded generators for simulation and statistics. `philox` (Philox4x32-10, counter-based, matching the Random123 known-answer vectors) and `pcg32` (matching the reference `pcg32_srandom_r`) take a numeric or string seed and a named `stream`; every generator has `nextU32`, `nextDouble` (53 bits), `nextBelow` (unbiased, Lemire), bulk `fillU32` / `fillDouble` into typed arrays, `split(name)` for independent child streams and `clone`. `keyedPhilox` and `keyedMix` are stateless draws from up to three integer keys. `mulberry32` and `mix` keep two widely copied small generators bit-for-bit, so data seeded with them stays reproducible. `toEffectRandom` and `withGenerator` run Effect's own `Random` service from any generator.
