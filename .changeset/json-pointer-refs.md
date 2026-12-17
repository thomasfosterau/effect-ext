---
"@thomasfosterau/effect-ext": patch
"@thomasfosterau/effect-asyncapi-generator": patch
---

AsyncAPI references are written and read with `effect/JsonPointer`. `AsyncApi` percent-encodes a channel id in a `$ref` (a space, `%` or `#` in a key now gives a valid URI fragment), and the generator matches a reference to its target however the reference spells it, so a key with `%` round-trips.
