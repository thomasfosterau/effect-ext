/**
 * The worker `Lifecycle.browser.ts` registers: `?case=` picks what it does.
 * What ran is kept in Cache Storage, which outlives the worker.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import { openCache, type CacheError } from "@thomasfosterau/effect-platform-worker-shared/Caches";
import { onFetch, route, staticRoutes } from "@thomasfosterau/effect-platform-service-worker/Fetch";
import {
  migrate,
  onActivate,
  onInstall,
} from "@thomasfosterau/effect-platform-service-worker/Lifecycle";
import { make, run } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";

const query = new URL(globalThis.location.href).searchParams;
const kind = query.get("case") ?? "";

const note = (entry: string): Effect.Effect<void, CacheError> =>
  Effect.flatMap(openCache(`log-${kind}`), (cache) =>
    cache.put(new Request(`/${crypto.randomUUID()}?${entry}`), new Response()),
  );

/** Work long enough to stop the worker in the middle of. */
const slow = (name: string) =>
  note(`${name} started`).pipe(
    Effect.andThen(Effect.sleep("2 seconds")),
    Effect.andThen(note(`${name} finished`)),
  );

class Version extends Context.Service<Version, string>()("tests/Version") {}

const answering = onFetch([
  route(
    (request) => request.url.includes("/answer"),
    () => Effect.as(note("fetch"), new Response("from the worker")),
  ),
]);

const worker = Match.value(kind).pipe(
  Match.when("succeeds", () => make(onInstall(Effect.flatMap(Version, note)))),
  Match.when("fails", () => make(onInstall(Effect.fail("offline")))),
  Match.when("layer-fails", () => make(onInstall(Effect.flatMap(Version, note)))),
  Match.when("slow-install", () => make(onInstall(slow("install")))),
  Match.when("slow-activate", () => make(onActivate(Effect.ignore(slow("activate"))), answering)),
  Match.when("slow-migrate", () => make(migrate("db", slow("migrate")), answering)),
  Match.when("static-routes", () =>
    make(
      staticRoutes([
        { condition: { urlPattern: { pathname: "*/answer-direct" } }, source: "network" },
      ]),
      answering,
    ),
  ),
  Match.orElse(() => make()),
);

const VersionLive = Layer.effect(Version)(
  kind === "layer-fails"
    ? Effect.fail("no database")
    : Effect.delay(Effect.succeed("installed"), "50 millis"),
);

run(worker, VersionLive);
