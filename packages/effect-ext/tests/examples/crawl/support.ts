import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import { layer } from "../../../examples/crawl/crawler.ts";
import { scripted, settled } from "../../crawl/support.ts";

/** One page of a stub site: a body and its media type, or a status. */
export type Route = { readonly body: string; readonly type: string } | { readonly status: number };

export const html = (body: string): Route => ({ body, type: "text/html; charset=utf-8" });
export const xml = (body: string): Route => ({ body, type: "application/rss+xml" });

/**
 * A stub web: each URL answers with its route, anything else with a 404
 * (robots.txt included, which allows everything). Records what it was sent.
 */
export const web = (routes: Readonly<Record<string, Route>>) =>
  scripted((request) => {
    const route = routes[request.url];
    if (route === undefined) return new Response("", { status: 404 });
    if ("status" in route) return new Response("", { status: route.status });
    return new Response(route.body, { headers: { "content-type": route.type } });
  });

/** The URLs a stub web was sent, robots.txt aside. */
export const fetched = (site: ReturnType<typeof web>) =>
  site.requests.map((request) => request.url).filter((url) => !url.endsWith("/robots.txt"));

/** Runs an example against a stub web, moving the test clock through the polite client's pacing. */
export const crawl = <A, E, R>(site: ReturnType<typeof web>, effect: Effect.Effect<A, E, R>) =>
  settled(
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
