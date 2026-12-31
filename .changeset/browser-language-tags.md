---
"@thomasfosterau/effect-platform-browser": minor
---

**Breaking:** `lang` in `SpeechRecognition`, `SpeechSynthesis` and `Nfc` records is effect-ext's `Langtag` `LanguageTag`, which a `Locale` also is, and an `Nfc` record's `mediaType` is `Mime`'s `MediaType`. Wrap a literal: `Locale.make("en-AU")`.
