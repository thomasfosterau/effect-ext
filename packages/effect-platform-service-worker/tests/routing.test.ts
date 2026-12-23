/** `Fetch`'s share target and static routes. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  shareTarget,
  type StaticRoute,
  staticRoutes,
} from "@thomasfosterau/effect-platform-service-worker/Fetch";
import { make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { serving } from "./helpers.ts";

const Shared = Schema.Struct({
  title: Schema.String,
  photos: Schema.optional(Schema.Array(Schema.File)),
});

const post = (fields: ReadonlyArray<readonly [string, string | File]>) => {
  const body = new FormData();
  fields.forEach(([name, value]) => body.append(name, value));
  return new Request("https://example.com/share", { method: "POST", body });
};

const titled = (title: string) => Effect.succeed(`/drafts?title=${title}`);

describe("shareTarget", () => {
  it.effect("decodes the text and the files, one or many, and redirects", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const share = shareTarget("/share", Shared, ({ title, photos }) => {
        seen.push([title, photos?.map((photo) => photo.name)]);
        return titled(title);
      });
      const [one, two] = [new File(["a"], "a.png"), new File(["b"], "b.png")];
      const response = yield* share.handle(
        post([
          ["title", "Hi"],
          ["photos", one],
          ["photos", two],
        ]),
      );
      yield* share.handle(
        post([
          ["title", "Yo"],
          ["photos", one],
        ]),
      );
      yield* share.handle(post([["title", "No photos"]]));
      expect([response.status, response.headers.get("location")]).toEqual([
        303,
        "https://example.com/drafts?title=Hi",
      ]);
      expect(seen).toEqual([
        ["Hi", ["a.png", "b.png"]],
        ["Yo", ["a.png"]],
        ["No photos", undefined],
      ]);
    }),
  );

  it.effect("answers 400 to a form it can't read or decode", () =>
    Effect.gen(function* () {
      const share = shareTarget("/share", Shared, ({ title }) => titled(title));
      const untitled = yield* share.handle(post([["text", "Hi"]]));
      const unreadable = yield* share.handle(
        new Request("https://example.com/share", { method: "POST", body: "not a form" }),
      );
      expect([untitled.status, unreadable.status]).toEqual([400, 400]);
    }),
  );

  it("matches only a POST to its path", () => {
    const share = shareTarget("/share", Shared, ({ title }) => titled(title));
    expect(share.match(post([]))).toBe(true);
    expect(share.match(new Request("https://example.com/share"))).toBe(false);
    expect(share.match(new Request("https://example.com/other", { method: "POST" }))).toBe(false);
  });
});

describe("staticRoutes", () => {
  const ROUTES: ReadonlyArray<StaticRoute> = [
    { condition: { urlPattern: "/api/*" }, source: "network" },
  ];

  it.effect(
    "gives the routes to a browser that takes them, and installs in one that does not",
    () =>
      Effect.gen(function* () {
        const added: Array<unknown> = [];
        const worker = serving(make(staticRoutes(ROUTES)), Layer.empty);
        worker.dispatch("install", {
          addRoutes: async (routes: unknown) => {
            added.push(routes);
          },
        });
        worker.dispatch("install");
        const outcomes = yield* worker.settled;
        expect(outcomes.map(({ status }) => status)).toEqual(["fulfilled", "fulfilled"]);
        expect(added).toEqual([ROUTES]);
      }),
  );

  it.effect("fails the install when the browser refuses them", () =>
    Effect.gen(function* () {
      const worker = serving(make(staticRoutes(ROUTES)), Layer.empty);
      worker.dispatch("install", { addRoutes: () => Promise.reject(new TypeError("bad pattern")) });
      const [outcome] = yield* worker.settled;
      expect(outcome).toMatchObject({
        status: "rejected",
        reason: { _tag: "StaticRoutesRejected" },
      });
    }),
  );
});
