import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import { PoliteClient } from "@thomasfosterau/effect-ext/Crawl";
import { scripted, settled } from "./support.ts";

const site = scripted((request) =>
  new URL(request.url).pathname === "/robots.txt"
    ? new Response("", { status: 404 })
    : new Response("page"),
);

const Polite = PoliteClient.layerMemory({
  identity: {
    token: "ExampleBot",
    userAgent: "ExampleBot/1.0 (+https://example.com/bot)",
    from: Option.none(),
  },
}).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, site.client)));

layer(Polite)("PoliteClient.layerMemory", (it) => {
  it.effect("provides the client as a service, with its own stores", () =>
    Effect.gen(function* () {
      const client = yield* PoliteClient.PoliteClient;
      const response = yield* settled(client.get("https://example.com/"));
      expect(yield* response.text).toBe("page");
    }),
  );
});
