---
"@thomasfosterau/effect-platform-browser": minor
---

Add `AppTabs`: app-level tabs that each keep their own back and forward history, captured page state and scroll position, persisted through a `KeyValueStore`, for a Safari-style tab switcher. The router reports each navigation and writes the returned tag into the entry's state; a browser Back that would leave the current tab steps back within it instead.
