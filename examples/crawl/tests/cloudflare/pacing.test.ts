import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import * as Pacing from "../../src/cloudflare/pacing.ts";
import { pacers } from "./doubles.ts";

describe("OriginPacer", () => {
  it.effect("gives isolates sharing an origin consecutive slots", () =>
    Effect.gen(function* () {
      const namespace = pacers().binding;
      // Two isolates: two stores over one namespace.
      const first = Pacing.pacingStore(namespace);
      const second = Pacing.pacingStore(namespace);
      const firstReserveValue = yield* first.reserve(
        Origin.make("https://example.com"),
        1000,
        5000,
      );
      const secondReserveValue = yield* second.reserve(
        Origin.make("https://example.com"),
        1000,
        5000,
      );
      const thirdReserveValue = yield* first.reserve(
        Origin.make("https://example.com"),
        1000,
        5200,
      );
      const other = yield* second.reserve(Origin.make("https://other.example"), 1000, 5000);
      expect([firstReserveValue, secondReserveValue, thirdReserveValue, other]).toEqual([
        5000, 6000, 7000, 5000,
      ]);
    }),
  );

  it.effect("holds an origin back after a deferral, never moving it earlier", () =>
    Effect.gen(function* () {
      const store = Pacing.pacingStore(pacers().binding);
      yield* store.defer(Origin.make("https://example.com"), 60_000);
      yield* store.defer(Origin.make("https://example.com"), 30_000);
      expect(yield* store.reserve(Origin.make("https://example.com"), 1000, 0)).toBe(60_000);
    }),
  );

  it.effect("says how long past the consumer's patience the next slot is", () => {
    const namespace = pacers().binding;
    return Effect.gen(function* () {
      const store = Pacing.pacingStore(namespace);
      yield* store.defer(Origin.make("https://example.com"), 45_000);
      const far = yield* Pacing.waitBeyond("https://example.com", 0, 20_000);
      const near = yield* Pacing.waitBeyond("https://example.com", 30_000, 20_000);
      expect([far, near]).toEqual([Option.some(45_000), Option.none()]);
    }).pipe(Effect.provideService(Pacing.OriginPacers, namespace));
  });
});
