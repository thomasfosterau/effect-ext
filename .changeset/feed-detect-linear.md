---
"@thomasfosterau/effect-ext": patch
---

`Feed.detect` and `Feed.parse` find the root element in time linear in the body's length. A body of comments or processing instructions with no root element took exponential time: 26 empty comments blocked the thread for seconds. A comment and a processing instruction now end at their first terminator, as XML requires, one DOCTYPE is read, and a `]` inside a literal, comment or instruction of its internal subset no longer ends the subset.
