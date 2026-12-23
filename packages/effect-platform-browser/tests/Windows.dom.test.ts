// @vitest-environment happy-dom
/** `Windows` over the window it finds itself in, and an iframe in its document. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Windows } from "@thomasfosterau/effect-platform-browser";

describe("Windows in a document", () => {
  it.live("frame waits for the load, and removes the iframe with its scope", () =>
    Effect.gen(function* () {
      const parent = document.createElement("div");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const adding = yield* Effect.forkScoped(
            Windows.frame(new URL("https://embed.example/"), parent, { title: "embed" }),
            { startImmediately: true },
          );
          const added = yield* Effect.fromNullishOr(parent.querySelector("iframe"));
          yield* Effect.sleep("5 millis");
          expect(adding.pollUnsafe()).toBeUndefined();
          // happy-dom loads no pages, so the test says when this one has.
          added.dispatchEvent(new Event("load"));
          expect(yield* Fiber.join(adding)).toBe(added);
          expect([added.src, added.title]).toStrictEqual(["https://embed.example/", "embed"]);
        }),
      );
      expect(parent.children).toHaveLength(0);
    }),
  );

  it.effect("the live layer finds the window's document, which here has no storage access", () =>
    Effect.gen(function* () {
      const refused = [
        yield* Effect.flip(Windows.storageAccess.has),
        yield* Effect.flip(Windows.storageAccess.request),
      ];
      expect(refused).toMatchObject([
        { operation: "hasStorageAccess", reason: "Unsupported" },
        { operation: "requestStorageAccess", reason: "Unsupported" },
      ]);
    }).pipe(Effect.provide(Windows.layer)),
  );
});
