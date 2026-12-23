import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as StorageBuckets from "@thomasfosterau/effect-platform-worker-shared/StorageBuckets";

/** Chromium alone has buckets. */
const supported = "storageBuckets" in navigator;

describe("StorageBuckets in the browser", () => {
  it.live("open answers in every browser, isolated where there are buckets", () =>
    Effect.gen(function* () {
      const bucket = yield* StorageBuckets.open("contract", { durability: "relaxed" });
      expect(bucket.isolated).toBe(supported);
      expect((yield* bucket.estimate).quota).toBeGreaterThan(0);
      expect(yield* StorageBuckets.names).toStrictEqual(supported ? ["contract"] : []);
      yield* StorageBuckets.remove("contract");
      expect(yield* StorageBuckets.names).toStrictEqual([]);
    }),
  );

  it.live("two buckets do not share caches, and a bad name is Invalid", ({ skip }) =>
    Effect.gen(function* () {
      if (!supported) skip("no storage buckets");
      const one = yield* StorageBuckets.open("one");
      const two = yield* StorageBuckets.open("two");
      yield* Effect.tryPromise({
        try: () => one.caches.open("pages"),
        catch: () => "unopened" as const,
      });
      const has = Effect.tryPromise({
        try: () => Promise.all([one.caches.has("pages"), two.caches.has("pages")]),
        catch: () => "unread" as const,
      });
      expect(yield* has).toStrictEqual([true, false]);
      expect((yield* Effect.flip(StorageBuckets.open("Not Valid"))).reason).toBe("Invalid");
      yield* StorageBuckets.remove("one");
      yield* StorageBuckets.remove("two");
    }),
  );
});
