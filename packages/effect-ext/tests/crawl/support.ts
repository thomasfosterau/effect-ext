import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { HttpCache, Pacing } from "@thomasfosterau/effect-ext/Crawl";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

/** A scripted origin: answers each request with `respond`, and records what it was sent. */
export const scripted = (
  respond: (
    request: HttpClientRequest.HttpClientRequest,
    index: number,
  ) => Response | Effect.Effect<Response>,
) => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      requests.push(request);
      const answer = respond(request, requests.length - 1);
      const response = Effect.isEffect(answer) ? yield* answer : answer;

      return HttpClientResponse.fromWeb(request, response);
    }),
  );
  return { client, requests };
};

/** The paths of the requests a scripted origin received. */
export const pathsOf = (requests: ReadonlyArray<HttpClientRequest.HttpClientRequest>) =>
  requests.map((request) => new URL(request.url).pathname);

/** Runs `effect` with fresh in-memory pacing and HTTP cache stores. */
export const withStores = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const pacing = yield* Pacing.makeMemory;
    const cache = yield* HttpCache.makeMemory();
    return yield* effect.pipe(
      Effect.provideService(Pacing.PacingStore, pacing),
      Effect.provideService(HttpCache.HttpCacheStore, cache),
    );
  });

/** Gives up after this many quarter-second steps (four hours of test time). */
const MAX_STEPS = 4 * 60 * 60 * 4;

/**
 * Runs `effect` in a fiber, moving the test clock a quarter-second at a time
 * (and letting `Response` body promises settle between steps) until it
 * finishes, so every wait it makes passes at its own time.
 */
export const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    yield* Effect.repeat(
      Effect.andThen(TestClock.withLive(Effect.sleep("1 millis")), TestClock.adjust("250 millis")),
      { while: () => fiber.pollUnsafe() === undefined, times: MAX_STEPS },
    );
    return yield* Fiber.join(fiber);
  });
