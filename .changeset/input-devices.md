---
"@thomasfosterau/effect-platform-browser": minor
"@thomasfosterau/effect-platform-worker-shared": minor
---

Add input devices and sensors.

- `Gamepads`: connected pads, their buttons and sticks at each animation frame, and rumble that stops when interrupted.
- `PointerLock`: raw mouse movement for the lifetime of a scope.
- `Keyboard`: keys taken from the system while fullscreen, and the user's layout (Chromium).
- `Motion`: device orientation and motion, with the permission some browsers ask for.
- `Sensors` (worker-shared): accelerometer, gyroscope and orientation sensors as streams (Chromium).
- `BrowserTesting`: `TestGamepads`, `TestPointerLock`, `TestKeyboard`, `TestMotion` and `TestSensors`.
