---
"@thomasfosterau/effect-platform-browser": minor
---

Add `Payments`, the Payment Request API as one effect that owns the browser's payment sheet: it opens it, runs your `settle` to charge the payment (or ask for a retry), and closes it however it ends. `BrowserTesting` gains `TestPayments`, which pays as the user would.
