---
"@thomasfosterau/effect-platform-browser": minor
---

Add `UiSources`: `PageVisibility`, `Navigator`, `MediaQuery` and `Frames` as the platform sources `effect/ui` reads (`Query.Visibility`, `Query.Connectivity`, `HtmlSubscription.MediaQueries`, `HtmlSubscription.AnimationFrames`), so an `effect/ui` app runs on the same services and `BrowserTesting` doubles as the rest of the page.
