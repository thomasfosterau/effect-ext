---
"@thomasfosterau/effect-ext": patch
---

Fix parser bugs found by fuzzing:

- `Edtf.parse` refuses a year with an exponent above 15 (`Y-17E777777777`) at once, instead of hanging or throwing while computing it. Such a year is always out of range.
- `RationalExt.parse` returns `Option.none()` for an exponent beyond ±10,000 instead of hanging or throwing.
- `RRule.parser` refuses a `COUNT` or `INTERVAL` past `Number.MAX_SAFE_INTEGER`, which was read inexactly and could not be formatted.
- `MimeType.parse` takes linear time on long runs of white space.
