---
"@thomasfosterau/effect-platform-browser": minor
---

Add `Windows`: popups, iframes, and messages between them that check who is speaking.

- `Windows.popup` and `Windows.frame` open a window or an iframe that closes with its scope. `Windows.closed` waits for the user to close a popup.
- `Windows.endpoint` is a schema-typed conversation with another window. It takes messages only from that window and only on an accepted origin. Sending to `"*"` needs `allowAnyOrigin: true`.
- `Windows.connect` and `Windows.accept` hand over a `MessagePort` after a checked handshake, whichever page is ready first.
- `Windows.storageAccess` wraps the Storage Access API.
- `TestWindows` in `BrowserTesting` plays both windows. `Browser.layer` provides the service.
