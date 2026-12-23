---
"@thomasfosterau/effect-platform-browser": minor
---

Add three services over Chromium's desktop APIs, each with a double in `BrowserTesting`.

- `EyeDropper`: a colour from anywhere on the screen, `None` when the user presses Esc.
- `Screens`: every screen and the one the window is on, now and as they change. `Fullscreen.enter` and `withFullscreen` take one as `{ screen }`.
- `LocalFonts`: the installed fonts, each file read only when asked for.
