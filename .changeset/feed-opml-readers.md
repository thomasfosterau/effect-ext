---
"@thomasfosterau/effect-ext": minor
---

Add `Feed` and `Opml`: readers for RSS 0.9x / 2.0, RSS 1.0, Atom and JSON Feed (one normalised model, format detection, the common extensions, `xml:base` resolution, lenient dates and diagnostics) and for OPML outlines and their subscriptions. Both need the new optional peer `@thomasfosterau/effect-xml` (`^0.6.0`), which reads through effect-parse's `Parser.combinator` (first in 0.5.0), so the `@thomasfosterau/effect-parse` peer floor rises from `^0.4.1` to `^0.5.0`.
