---
"@thomasfosterau/effect-platform-browser": minor
---

**Breaking:** the binary fields of `Credentials`' WebAuthn JSON are effect-ext's `EncodedBytes.Base64UrlString`, and `Credentials.Base64UrlString` is gone. Decode options with `CreationOptionsJson` / `RequestOptionsJson` before `register` / `authenticate`: an object literal no longer fits their type. Decoding now accepts padding and refuses a value of impossible length, so a malformed field fails there rather than as an `Encoding` error from the ceremony.
