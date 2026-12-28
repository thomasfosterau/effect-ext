# @thomasfosterau/effect-platform-service-worker

Service workers, from the inside: only APIs a `ServiceWorkerGlobalScope` exposes (`BackgroundFetch`, `Fetch`, `Events`, `Lifecycle`, `NavigationPreload`, `Notifications`, `Clients`, `CookieSubscriptions`, `ServiceWorker`, `ServiceWorkerRunner`). Nothing here runs on a page's main thread: `navigator.serviceWorker` (registration, updates, the controller) belongs with the browser main-thread APIs, not this package. A test may fake the worker's globals.

## Boundary

Peer: `effect`. Dependency: `@thomasfosterau/effect-platform-worker-shared` (`.fallowrc.json` zone `service-worker`, allowed into `worker-shared` only). `Fetch` and `Lifecycle` import worker-shared's `Caches` (`src/Caches.ts` re-exports it until 0.16.0); every module with a handler shares `internal/events.ts` (the `Handler` type, the `EventLifetime` reference and the `waitUntil` plumbing), which imports no public module. `ServiceWorker` registers handlers and knows no event by name. `ServiceWorkerRunner` imports `effect/workers` and the shared `internal/events.ts` only; it never imports `@effect/platform-browser`, whose runner module assigns `self.onconnect` at import.

## Invariants

- The shared package's invariants hold here: no global read at import or in a constructor, structural `*Like` types under the `dom` lib, each platform object a `Context.Reference` read on first use. `caches`, `fetch` (Effect's `FetchHttpClient.Fetch`), `self.registration`, `self.registration.cookies` and `self.clients` are the references; the last three are an `Option` that is `none` outside a `ServiceWorkerGlobalScope`, so every call fails `Unsupported` rather than throwing.
- **Listeners are added synchronously**: `ServiceWorker.run` takes a value and registers every handler before it returns. The browser dispatches only to listeners added while the script first evaluates, and activates a version whose `install` listener came late.
- **`waitUntil` / `respondWith` come before any user code.** A handler's callback runs inside the effect, never during dispatch (a route's `match` excepted): were it to throw first, the browser would count an `install` as a success.
- **The layer is built inside the first event**, on a detached fiber every event shares. A failed build fails the events waiting on it, and the next event builds again.
- **`onActivate`'s error is `never`**, because the browser ignores an `activate` failure. `migrate` is the one that is retried: its record is an entry in the `Caches.MIGRATIONS_CACHE` cache, which `deleteCachesExcept` always keeps, and `install`, `activate` and `message` never wait for it (a waiting worker receives messages, and must not migrate).
- **A route's `match` is synchronous.** `respondWith` must be called during dispatch, so whether a route answers can never wait on an effect; no match means no `respondWith`, and the browser fetches the request itself.
- **The page never waits on a cache write.** Strategies clone the response and hand the `put` to `EventLifetime`, which inside a handler is bound to the event's `waitUntil`; a background failure is logged, never served.
- **A received payload is untrusted.** `onMessage`, `onPush` and the notification handlers decode with the caller's schema and drop, with a warning log, what cannot be read or does not decode.
- **A tag with no handler settles at once** (`onSync`, `onPeriodicSync`), logged at `Warning`: it is not retried, while a failed handler rejects `waitUntil` so the browser retries the sync.
- **The runner serves until it is interrupted.** A page's close or `messageerror` ends only that page's requests and releases the `waitUntil` that kept the worker alive for it; pages that connect later are served by the same run.
- **`onConnect` buffers connects until the runner starts.** Passed to `ServiceWorker.make`, it registers synchronously and holds a page that connects as the worker's first event until the runner started from the same platform runs; a connect is served once, though both the handler and the runner's own listener see the event. `Events.onMessage` ignores `CONNECT` rather than dropping it.
- **Rejections map onto reasons by `DOMException` name** (`effect-platform-worker-shared`'s `PlatformAdapter.reasonOf`, a table per module), read structurally; anything unmapped is `Failed` with the `cause` kept.
- **The `*Like` interfaces keep the platform's `T | null` / `T | undefined`** where the DOM spells it so (`openWindow`, `navigate`, `Clients.get`, `Cache.match`), so the real objects stay assignable; every reading past the adapter is an `Option`.
- **Messages go through `WorkerMessaging`**: `postTo` and `broadcast` are its `sender`, never a second encoder.

## Terms

- **Handler** — `ServiceWorker.Handler`: one event type and what to do with it, as a value. Nothing is registered until `run`.
- **Strategy** — `(request: Request) => Effect<Response, E, R>`: how one request is answered. The five standard ones are built from `StrategyOptions`; any function of that shape is one.
- **Event lifetime** — `EventLifetime`: where background work goes. Inside a handler it is the event's `waitUntil`; outside one, a detached fiber.

## Tests

A fake event cannot show what the browser does with a failure, so `tests/browser/Lifecycle.browser.ts` registers `lifecycle.worker.ts` in each engine. Its cases that stop the worker use the DevTools protocol, so they run in Chromium only.
