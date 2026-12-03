---
"@thomasfosterau/effect-ext": minor
---

`Ratio` is replaced by Effect's own `Rational`. The new `RationalExt` module adds only what `Rational` lacks, over Effect's values: `floor`, `ceil`, `trunc`, `round`, `fract`, `recip`, `mediant`, `limitDenominator`, `approximate`, `parse` (fractions and decimals with exponents), `toFixed`, and `Field`, the `Num` instance for generic code (`Num.sum(RationalExt.Field)`, `Range.rangeInclusive(RationalExt.Field)`).

Migration: `Ratio.make(n, d)` → `Rational.makeUnsafe(BigInt(n), BigInt(d))`; `add` / `sub` / `mul` / `div` → `Rational.sum` / `subtract` / `multiply` / `divide` (`Option`, not `Result`); `numer` / `denom` → `numerator` / `denominator`; `Ratio.toString` → `Rational.format` (always `n/d`); `Ratio.schema` / `schemaFromString` → `Schema.Rational` / `Schema.RationalFromString`; `Ratio.Field` → `RationalExt.Field`.
