---
"@thomasfosterau/effect-platform-browser": minor
---

Adds `Document`, the page's `document` as a service (title, ready state and `awaitReadyState`, the focused element, `querySelector` / `querySelectorAll` / `getElementById` reading `Option` and narrowing through `instanceOf`, and the document's events as a stream), and `DomEvents`, any event target's events as a `Stream` (`events`) or the next one as an `Effect` (`next`), typed by the target's DOM event map, with `filter`, `preventDefault` and `stopPropagation` applied inside the listener. `Browser.layer` includes `Document`, and `BrowserTesting` adds `TestDocument`.
