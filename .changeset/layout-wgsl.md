---
"@thomasfosterau/effect-ext": minor
---

`Layout` describes WGSL buffers: `vector` and `matrix` lay out `vec2f` … `mat4x4f` as WGSL does (a struct field may sit in a `vec3`'s padding, as `extent` reports), and `wgslIssues` lists what stops a layout describing a storage or uniform buffer.
