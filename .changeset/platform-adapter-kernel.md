---
"@thomasfosterau/effect-platform-worker-shared": minor
"@thomasfosterau/effect-platform-browser": minor
"@thomasfosterau/effect-platform-service-worker": patch
---

Add `PlatformAdapter`, the shared kernel for the web platform modules (unstable): `listen` and `once`, `watch`, `observer`, `tryPlatform` with `reasonOf`, `ambient` and `signalOf`. `AppBadge`, `CookieStore`, `Performance`, the device modules, `DomObservers` and the service worker modules now build on it.

`DomEvents` gains a sliding `buffer` option, `perFrame` (at most the latest event per animation frame), `delegate` (one listener on a root, with the matching element), typed custom events (`customEvent`, `dispatch`, `custom`) and pointer `drags` under pointer capture.
