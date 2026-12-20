---
"@thomasfosterau/effect-ext": minor
---

Add `httpsOnly` to `Net.followRedirects` and `Net.withSafeRedirects` to refuse plain-HTTP initial URLs and redirect hops before requesting them. Cross-origin redirects now strip `Signature` and `Signature-Input` alongside other credential headers, and the SSRF block list now covers `192.88.99.0/24`, `3fff::/20`, and `2001:2::/48`.
