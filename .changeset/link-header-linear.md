---
"@thomasfosterau/effect-ext": patch
---

`LinkHeader.parse` takes time linear in the header's length. A header of repeated `<` with no `>` took quadratic time: 80 KB blocked the thread for seconds. A target can no longer hold `<`, which no URI reference does, so `<a<b>; rel=next` now reads as a link to `b` rather than to `a<b`.
