---
"@thomasfosterau/effect-ext": minor
---

Add `Dataflow`: incremental queries in the style of Differential Dataflow, built on `Query`. Collections change by `[record, diff]` updates; `map`, `filter`, `flatMap`, `concat`, `negate`, `where` (a `Query` filter), `query` (a whole `Query`, its sort and window maintained), `distinct`, `reduce`, `count`, `sum`, `join`, `semijoin`, `antijoin` and `iterate` (fixed points, nested loops included) build a graph, and `Dataflow.make` / `Dataflow.step` run it, each step returning only the changes to its outputs. `Dataflow.stream` runs one over a `Stream` of change batches.
