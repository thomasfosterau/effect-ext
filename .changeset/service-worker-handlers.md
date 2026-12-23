---
"@thomasfosterau/effect-platform-service-worker": minor
---

A service worker is now a list of handlers that one synchronous call registers: `ServiceWorker.run(ServiceWorker.make(...handlers), layer)`. The layer is built inside the first event, so it may be asynchronous.

New: `Lifecycle.onInstall`, `Lifecycle.onActivate`, `Lifecycle.migrate` (activation work that is retried until it succeeds, before the worker serves anything) and `Lifecycle.skipWaiting`; `Events.onEvent` for an extendable event with no handler of its own.

**Breaking:** the listener builders are gone. Pass the handler to `ServiceWorker.make` instead of calling `addEventListener`:

- `Events.extendableListener` → `Lifecycle.onInstall` / `Lifecycle.onActivate` (each takes an effect, not a callback), or `Events.onEvent`
- `Events.messageListener` / `pushListener` / `syncListener` / `periodicSyncListener` → `Events.onMessage` / `onPush` / `onSync` / `onPeriodicSync`
- `Fetch.fetchListener` → `Fetch.onFetch`
- `Notifications.notificationClickListener` / `notificationCloseListener` → `Notifications.onNotificationClick` / `onNotificationClose`
- `CookieSubscriptions.cookieChangeListener` → `CookieSubscriptions.onCookieChange`

Fixed: an `install` handler that threw before returning its effect let the browser activate the version with nothing installed.
