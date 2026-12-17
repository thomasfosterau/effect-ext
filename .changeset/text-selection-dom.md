---
"@thomasfosterau/effect-platform-browser": minor
---

Add `TextSelection`: Web Annotation selectors over the DOM, on effect-ext's `TextAnchor`. `describe` turns a `Range` (or the user's `Selection`) under a root into quote and position selectors, plus a `RangeSelector` over the nearest elements with an `id`; `anchor` finds the passage again as a `Range` after edits before, inside or after it, failing with `TextAnchor.AnchorError` when it is gone; `Highlighter` draws ranges with the CSS Custom Highlight API, or wraps their text in `<mark>` elements where the browser lacks it.
