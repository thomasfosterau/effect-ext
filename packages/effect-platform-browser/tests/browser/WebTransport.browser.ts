/** WebTransport where there is no server to reach: how each engine refuses a session. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { WebTransport } from "@thomasfosterau/effect-platform-worker-shared";

const refusal = (url: string) =>
  Effect.map(Effect.flip(Effect.scoped(WebTransport.connect(url))), ({ reason }) => reason);

describe.runIf("WebTransport" in globalThis)("WebTransport", () => {
  it.live("fails Network with no server there, and InvalidUrl without https", () =>
    Effect.gen(function* () {
      expect(yield* refusal("https://localhost:1/")).toBe("Network");
      expect(yield* refusal("http://localhost:1/")).toBe("InvalidUrl");
    }),
  );
});

describe.skipIf("WebTransport" in globalThis)("WebTransport in a browser without it", () => {
  it.live("fails Unsupported", () =>
    Effect.gen(function* () {
      expect(yield* refusal("https://localhost:1/")).toBe("Unsupported");
    }),
  );
});
