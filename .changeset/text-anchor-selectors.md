---
"@thomasfosterau/effect-ext": minor
---

Add `TextAnchor`: schemas for every Web Annotation selector (with `refinedBy`), `describe` to turn a passage of plain text into quote and position selectors, and `anchor` to find it again after edits (position, then exact quote, then a fuzzy match scored on the quote, its context and its old position), failing with a tagged `AnchorError` when the passage is gone. Offsets are Unicode code points, as the specification counts them.
