---
"@thomasfosterau/effect-platform-browser": minor
"@thomasfosterau/effect-platform-service-worker": minor
---

Add background sync registration, background fetch, static routes and share targets.

- `ServiceWorkerContainer`: `registerSync`, `registerPeriodicSync`, `unregisterPeriodicSync` and `syncTags` (Chromium). `ContainerError` gains the reason `NotAllowed`.
- `BackgroundFetch` (browser): start a download that outlives the page, follow its progress and stop it (Chromium).
- `BackgroundFetch` (service worker): handlers for a download that succeeded, failed, was stopped or was clicked.
- `Fetch.staticRoutes`: routes the browser follows without starting the worker.
- `Fetch.shareTarget`: a route that decodes what another app shares, then redirects to a page.
