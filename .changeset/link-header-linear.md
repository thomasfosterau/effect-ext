---
"@thomasfosterau/effect-ext": patch
---

`LinkHeader.parse` takes linear time on a header full of unclosed `<`: a link target can no longer contain `<` (RFC 8288 targets are URI references, which cannot).
