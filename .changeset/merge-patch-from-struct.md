---
"@thomasfosterau/effect-ext": minor
---

Add `MergePatch.fromStruct`: the schema of a JSON Merge Patch for the documents a struct describes. An absent member stays absent, `null` decodes to `Option.none()` and a value to `Option.some(value)`; nested structs take patches in turn. `rejectNull: true` refuses `null` for a member the document requires.
