/**
 * Type-level tests for the service worker modules: the expect-error directives
 * are the assertions, checked by tsconfig.test.json. Every binding is
 * exported so an unused-local error can never stand in for the assertion a
 * directive expects.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  type CacheError,
  deleteCachesExcept,
} from "@thomasfosterau/effect-platform-service-worker/Caches";
import { onMessage } from "@thomasfosterau/effect-platform-service-worker/Events";
import {
  cacheFirst,
  type CacheMiss,
  cacheOnly,
  type FetchFailed,
  networkOnly,
  onFetch,
  precache,
  type PrecacheRejected,
  route,
} from "@thomasfosterau/effect-platform-service-worker/Fetch";
import { onActivate, onInstall } from "@thomasfosterau/effect-platform-service-worker/Lifecycle";
import {
  type Handler,
  make,
  run,
  type ServiceWorker,
} from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";

type Assert<T extends true> = T;
type Equals<A, B> =
  (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;

// Strategies name their failures and need no service: both globals they
// touch are references with defaults.
export const answered = cacheFirst({ cacheName: "assets" })(new Request("https://example.com/"));
export const missed = cacheOnly({ cacheName: "shell" })(new Request("https://example.com/"));
export const installed = precache("shell", ["https://example.com/"]);

// `cacheOnly` writes nothing, so it takes no `cacheable`.
// @ts-expect-error -- `cacheable` is not an option of cacheOnly
export const writingCacheOnly = cacheOnly({ cacheName: "shell", cacheable: () => true });

// A route's match is decided during dispatch: it cannot be an effect.
// @ts-expect-error -- `match` must return a boolean synchronously
export const asyncMatch = route(() => Effect.succeed(true), networkOnly);

// A route table's services are the union of its routes' services.
export class Offline extends Context.Service<Offline, { readonly page: Response }>()(
  "tests/Offline",
) {}
export const answering = onFetch([
  route(() => true, networkOnly),
  route(
    () => true,
    () => Offline.useSync((offline) => offline.page),
  ),
]);

// A message handler gets the decoded type, never `unknown`.
const Ping = Schema.Struct({ id: Schema.Finite });
export const pinged = onMessage(Ping, (message: { readonly id: number }) =>
  Effect.succeed(message.id),
);

// A worker needs the union of its handlers' services, and a layer for them.
export class Flags extends Context.Service<Flags, { readonly on: boolean }>()("tests/Flags") {}
export const worker = make(answering, pinged, onInstall(Flags));
const OfflineLive = Layer.succeed(Offline, { page: new Response() });
const FlagsLive = Layer.succeed(Flags, { on: true });
export const registering = (): void => {
  run(worker, Layer.merge(OfflineLive, FlagsLive));
  run(make(pinged));
  // @ts-expect-error -- `Flags` is missing from the layer
  run(worker, OfflineLive);
  // @ts-expect-error -- a worker that needs services needs a layer
  run(worker);
};

// Activation cannot fail, so a sweep's `CacheError` has to be handled first.
export const sweep = deleteCachesExcept(["shell"]);
export const handledSweep = onActivate(Effect.ignore(sweep));
type OnActivateAccepts<A> = A extends Parameters<typeof onActivate>[0] ? true : false;

export type Checks = [
  /** _cacheFirstErrors */ Assert<Equals<Effect.Error<typeof answered>, CacheError | FetchFailed>>,
  /** _cacheFirstNeedsNoService */ Assert<Equals<Effect.Services<typeof answered>, never>>,
  /** _cacheOnlyErrors */ Assert<Equals<Effect.Error<typeof missed>, CacheError | CacheMiss>>,
  /** _precacheErrors */ Assert<
    Equals<Effect.Error<typeof installed>, CacheError | FetchFailed | PrecacheRejected>
  >,
  /** _routeServicesUnion */ Assert<Equals<typeof answering, Handler<Offline>>>,
  /** _workerServicesUnion */ Assert<Equals<typeof worker, ServiceWorker<Offline | Flags>>>,
  /** _activateRefusesAFailure */ Assert<Equals<OnActivateAccepts<typeof sweep>, false>>,
  /** _noServices */ Assert<Equals<typeof handledSweep, Handler>>,
];
