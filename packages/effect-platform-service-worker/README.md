# @thomasfosterau/effect-platform-service-worker

[Effect](https://effect.website) utilities for code running inside a service worker: Cache Storage and the standard caching strategies, a route table for `fetch`, navigation preload, handlers for `install` / `activate` / `message` / `push` / `sync` / `periodicsync`, persistent notifications, the worker's clients, and an `effect/workers` runner so pages can call the worker over RPC. Everything here runs in the worker; the page's side (`navigator.serviceWorker`: registering, updates, the controller) belongs with the browser main-thread APIs. It builds on [`@thomasfosterau/effect-platform-worker-shared`](../effect-platform-worker-shared).

> [!CAUTION]
> Experimental and pre-1.0. APIs may change between minor versions; pin what you use.

## Install

```sh
pnpm add @thomasfosterau/effect-platform-service-worker effect
```

`effect` (`^4.2.0`) is a peer dependency: keep a single copy in your app. `@thomasfosterau/effect-platform-worker-shared` comes with it.

## Example

An offline-first worker. It is a list of handlers, which `run` registers together:

```ts
import { Effect, Schema } from "effect";
import { Caches } from "@thomasfosterau/effect-platform-worker-shared";
import {
  Clients,
  Events,
  Fetch,
  Lifecycle,
  Notifications,
  ServiceWorker,
} from "@thomasfosterau/effect-platform-service-worker";

const SHELL = "shell-v3";

const worker = ServiceWorker.make(
  Lifecycle.onInstall(Fetch.precache(SHELL, ["/", "/offline", "/app.css"])),
  Lifecycle.onActivate(Effect.ignore(Caches.deleteCachesExcept([SHELL, "pages", "assets"]))),
  Fetch.onFetch([
    Fetch.route(
      Fetch.isNavigationRequest,
      Fetch.networkFirst({ cacheName: "pages", timeout: "3 seconds" }),
    ),
    Fetch.route(
      (request) => new URL(request.url).pathname.startsWith("/_app/immutable/"),
      Fetch.cacheFirst({ cacheName: "assets" }),
    ),
  ]),
  Events.onMessage(
    Schema.Struct({ type: Schema.Literal("SKIP_WAITING") }),
    () => Lifecycle.skipWaiting,
  ),
  Notifications.onNotificationClick(Schema.Struct({ url: Schema.String }), ({ url }, event) => {
    event.notification.close();
    return Clients.focusOrOpen(url, globalThis.location.href);
  }),
);

ServiceWorker.run(worker);
```

When handlers need services, pass a layer: `ServiceWorker.run(worker, AppLayer)`. It is built when the first event arrives, inside that event's lifetime, so it may be asynchronous. The browser stops and starts the worker often, and each start builds it again.

Call `run` at the top level of the script. The browser only dispatches to listeners added while the script first evaluates, and a version whose `install` listener comes later is activated with nothing installed.

## Install and activate

| Handler | If it fails, or the browser stops the worker midway |
| --- | --- |
| `Lifecycle.onInstall(effect)` | This version is discarded, the previous one stays in charge, and the browser installs again at the next registration or update check |
| `Lifecycle.onActivate(effect)` | Nothing: the worker is active anyway, and the event is not sent again. `effect` must handle its own failures |
| `Lifecycle.migrate(id, effect)` | `effect` runs again before the next event is handled, until it succeeds once |

An install effect must be safe to repeat from the start, and must leave alone what the previous version is still serving from: write to caches named for the version.

Use `migrate` for work that has to finish before the new version serves anything, such as a database upgrade. Until it succeeds, `onFetch` answers from the network and other events fail. A `message` never waits for it, because a page can message a worker that is not active yet.

## Modules

| Module | What it is |
| --- | --- |
| `Caches` | Deprecated: import it from [`effect-platform-worker-shared`](../effect-platform-worker-shared), where a page can use it too. This subpath is removed in 0.16.0. |
| `Fetch` | `fetchRequest` through `FetchHttpClient.Fetch`; `withNavigationPreload`; the five strategies (`cacheFirst`, `networkFirst` with an optional timeout, `staleWhileRevalidate`, `cacheOnly`, `networkOnly`); `precache`, which writes only once every URL is a `200`; and `route` / `onFetch`, whose synchronous `match` decides whether to call `respondWith`. `shareTarget` is a route that decodes what another app shares and redirects to a page; `staticRoutes` gives the browser routes to follow without starting the worker. |
| `ServiceWorker` | `make` collects handlers into a worker, `run` registers them on the worker's global, and `listen` on any `EventTarget`, for tests. |
| `Lifecycle` | `onInstall`, `onActivate` and `migrate` (above), and `skipWaiting`. |
| `Events` | `onMessage` and `onPush` (decode the payload, drop and log what does not decode), `onSync` / `onPeriodicSync` (a handler per tag), `onEvent` for any other extendable event, and `EventLifetime`, where background work such as a cache write goes. |
| `BackgroundFetch` | Handlers for a download the page started with `effect-platform-browser`'s `BackgroundFetch` (Chromium): `onBackgroundFetchSuccess`, `onBackgroundFetchFail`, `onBackgroundFetchAbort` and `onBackgroundFetchClick`. Each gets the download's `id` and `records` (every request with its response, `None` for one that did not finish); the first two also get `updateUI`, to change what the browser shows. |
| `CookieSubscriptions` | `subscribe`, `unsubscribe` and `subscriptions` over `self.registration.cookies`, and `onCookieChange`, which hands each `cookiechange` to a handler as a `CookieStore.CookieChange`; `memoryCookieSubscriptions` for tests. |
| `NavigationPreload` | `enable`, `disable`, `setHeaderValue` and `state` over `self.registration.navigationPreload`; `Fetch.withNavigationPreload` answers a navigation with the preload. |
| `ServiceWorkerRunner` | A `WorkerRunnerPlatform` (`make`, `layer`) whose clients are pages, each on its own `MessagePort`, for `RpcServer.layerProtocolWorkerRunner`; and `onConnect`, the handler that serves it through a `ServiceWorker`. |
| `Notifications` | `showNotification` / `getNotifications` through `self.registration`, failing with `ShowNotificationError`; `onNotificationClick` / `onNotificationClose` decode `notification.data` first. |
| `Clients` | `self.clients`: `get`, `matchAll`, `windows`, `claim`, `openWindow`, `focus`, `navigate`, `focusOrOpen`, and schema-typed `postTo` / `broadcast`. |

## RPC from a page

The worker serves an `effect/workers` protocol over `ServiceWorkerRunner.layer`, as a dedicated worker would over `BrowserWorkerRunner.layer`. A page connects with a port of its own, then uses `@effect/platform-browser`'s `BrowserWorker` unchanged:

```ts
import { BrowserWorker } from "@effect/platform-browser";

const { port1, port2 } = new MessageChannel();
const registration = await navigator.serviceWorker.ready;
registration.active?.postMessage(
  "@thomasfosterau/effect-platform-service-worker/ServiceWorkerRunner/connect",
  [port2],
);
const WorkerLayer = BrowserWorker.layer(() => port1);
```

Serve the runner through `ServiceWorkerRunner.onConnect`, a handler in the worker given to `ServiceWorker.run`: it registers synchronously and buffers a page that connects as the worker's first event until the runner starts, so the layer may start the runner (beside `ServiceWorkerRunner.layer`, `RpcServer.layerProtocolWorkerRunner` works unchanged):

```ts
ServiceWorker.run(
  ServiceWorker.make(ServiceWorkerRunner.onConnect /* … */),
  Layer.mergeAll(ServiceWorkerRunner.layer, RpcServer.layerProtocolWorkerRunner(Api)),
);
```

A port message is no event to the worker, so the runner holds the `message` event that connected the page open until the page disconnects. Browsers cap how long one event may run (about five minutes in Chrome); after that the worker may stop, so a long-lived page should reconnect.

Each platform object (`caches`, `fetch`, `self.registration`, `self.clients`) is a context reference with the worker's own as its default, read on first use, so a worker provides nothing and a test provides a stub.

These modules were effect-ext's `ServiceWorker` subpath, split by event: replace `@thomasfosterau/effect-ext/ServiceWorker` with the module each name now lives in. `FetchFailed` is now `Fetch.FetchFailed` (same tag and fields as effect-ext `Net`'s), and the `Registration` default is `none` outside a `ServiceWorkerGlobalScope`.
