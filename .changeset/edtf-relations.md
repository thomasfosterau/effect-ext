---
"@thomasfosterau/effect-ext": minor
---

`Edtf.relates` tells whether one date or period is before, after, overlaps, contains, is during or equals another, certainly (on every reading) or possibly (on some reading). `Edtf.asAt` asks whether a date falls in a period, `Edtf.extent` gives the start and end days they compare, and `Edtf.DateOrPeriod` is the schema of what they take. `Query.fields` gains `relates` and `asAt` over `Edtf` fields, as a new `Relate` node: a backend that matches every `Query.Expr` tag needs a case for it. `QueryParams` reads it as `filter[valid][certainlyContains]=1985-06` and `certainlyContains(valid, '1985-06')`. `Edtf` fields now also work in `Query.FilterFor` and `QueryParams`, which used to reject their values.
