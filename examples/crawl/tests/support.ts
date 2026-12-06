import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";
import { layer } from "../src/crawler.ts";

/** One page of a stub site: a body and its media type, or a status. */
export type Route = { readonly body: string; readonly type: string } | { readonly status: number };

export const html = (body: string): Route => ({ body, type: "text/html; charset=utf-8" });
export const xml = (body: string): Route => ({ body, type: "application/rss+xml" });

/**
 * A stub web: each URL answers with its route, anything else with a 404
 * (robots.txt included, which allows everything). Records what it was sent.
 */
export const web = (routes: Readonly<Record<string, Route>>) => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push(request);
      const route = routes[request.url];
      const response =
        route === undefined
          ? new Response("", { status: 404 })
          : "status" in route
            ? new Response("", { status: route.status })
            : new Response(route.body, { headers: { "content-type": route.type } });
      return HttpClientResponse.fromWeb(request, response);
    }),
  );
  return { client, requests };
};

/** The URLs a stub web was sent, robots.txt aside. */
export const fetched = (site: ReturnType<typeof web>) =>
  site.requests.map((request) => request.url).filter((url) => !url.endsWith("/robots.txt"));

/** Gives up after this many quarter-second steps (four hours of test time). */
const MAX_STEPS = 4 * 60 * 60 * 4;

/**
 * Runs an example against a stub web, moving the test clock a quarter-second
 * at a time (and letting `Response` body promises settle between steps) so
 * the polite client's pacing passes at its own time.
 */
export const crawl = <A, E, R>(site: ReturnType<typeof web>, effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(
      effect.pipe(
        Effect.provide(
          layer({
            identity: {
              token: "ExampleBot",
              userAgent: "ExampleBot/1.0 (+https://example.com/bot)",
              from: Option.none(),
            },
          }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, site.client))),
        ),
      ),
    );
    yield* Effect.repeat(
      Effect.andThen(TestClock.withLive(Effect.sleep("1 millis")), TestClock.adjust("250 millis")),
      { while: () => fiber.pollUnsafe() === undefined, times: MAX_STEPS },
    );
    return yield* Fiber.join(fiber);
  });
