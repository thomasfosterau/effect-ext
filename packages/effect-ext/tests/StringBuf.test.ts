import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Allocator from "@thomasfosterau/effect-ext/Allocator";
import * as Str from "@thomasfosterau/effect-ext/Str";
import * as StringBuf from "@thomasfosterau/effect-ext/StringBuf";

describe("StringBuf", () => {
  it.effect("make, from, toString and len", () =>
    Effect.gen(function* () {
      const empty = yield* StringBuf.make();
      expect(StringBuf.isEmpty(empty)).toBe(true);
      expect(StringBuf.capacity(empty)).toBe(0);
      const stringBuf = yield* StringBuf.from("héllo");
      expect(stringBuf.toString()).toBe("héllo");
      expect(StringBuf.len(stringBuf)).toBe(6);
      expect(StringBuf.isStringBuf(stringBuf)).toBe(true);
      expect(stringBuf.toJSON()).toEqual({ _id: "StringBuf", value: "héllo" });
    }),
  );

  it.effect("toString decodes short ASCII, longer text and non-ASCII alike", () =>
    Effect.gen(function* () {
      const firstStringBuf = yield* StringBuf.make();
      yield* StringBuf.pushStr(firstStringBuf, "abcdefghijk");
      expect(firstStringBuf.toString()).toBe("abcdefghijk");
      yield* StringBuf.push(firstStringBuf, "l");
      expect(firstStringBuf.toString()).toBe("abcdefghijkl");
      yield* StringBuf.push(firstStringBuf, "m");
      expect(firstStringBuf.toString()).toBe("abcdefghijklm");
      const secondStringBuf = yield* StringBuf.from("\u007f\u0080");
      expect(secondStringBuf.toString()).toBe("\u007f\u0080");
    }),
  );

  it.effect("withCapacity, reserve, reserveExact, shrinkTo and shrinkToFit", () =>
    Effect.gen(function* () {
      const capacity = yield* StringBuf.withCapacity(10);
      expect(StringBuf.len(capacity)).toBe(0);
      expect(StringBuf.capacity(capacity)).toBeGreaterThanOrEqual(10);
      yield* StringBuf.pushStr(capacity, "abc");
      yield* StringBuf.shrinkToFit(capacity);
      expect(StringBuf.capacity(capacity)).toBe(3);
      yield* StringBuf.reserveExact(capacity, 7);
      expect(StringBuf.capacity(capacity)).toBe(10);
      yield* StringBuf.reserve(capacity, 100);
      expect(StringBuf.capacity(capacity)).toBeGreaterThanOrEqual(103);
      yield* StringBuf.shrinkTo(capacity, 20);
      expect(StringBuf.capacity(capacity)).toBe(20);
      yield* StringBuf.shrinkTo(capacity, 0);
      expect(StringBuf.capacity(capacity)).toBe(3);
      expect(capacity.toString()).toBe("abc");
    }),
  );

  it.effect("push and pop", () =>
    Effect.gen(function* () {
      const firstStringBuf = yield* StringBuf.from("abc");
      yield* StringBuf.push(firstStringBuf, "1");
      yield* StringBuf.push(firstStringBuf, "2");
      yield* StringBuf.push(firstStringBuf, "🦀");
      expect(firstStringBuf.toString()).toBe("abc12🦀");
      const secondStringBuf = yield* StringBuf.from("abč");
      expect([
        StringBuf.pop(secondStringBuf),
        StringBuf.pop(secondStringBuf),
        StringBuf.pop(secondStringBuf),
        StringBuf.pop(secondStringBuf),
      ]).toEqual([Option.some("č"), Option.some("b"), Option.some("a"), Option.none()]);
    }),
  );

  it.effect("push rejects anything but a single character", () =>
    Effect.gen(function* () {
      const stringBuf = yield* StringBuf.make();
      const exit = yield* Effect.exit(StringBuf.push(stringBuf, "ab"));
      expect(Exit.hasDies(exit)).toBe(true);
      expect(Exit.hasDies(yield* Effect.exit(StringBuf.push(stringBuf, "")))).toBe(true);
    }),
  );

  it.effect("insert and insertStr", () =>
    Effect.gen(function* () {
      const firstStringBuf = yield* StringBuf.make();
      yield* StringBuf.insert(firstStringBuf, 0, "o");
      yield* StringBuf.insert(firstStringBuf, 0, "o");
      yield* StringBuf.insert(firstStringBuf, 0, "f");
      expect(firstStringBuf.toString()).toBe("foo");
      const secondStringBuf = yield* StringBuf.from("bar");
      yield* StringBuf.insertStr(secondStringBuf, 0, "foo");
      yield* StringBuf.insertStr(secondStringBuf, 6, Str.fromString("!"));
      expect(secondStringBuf.toString()).toBe("foobar!");
      const thirdStringBuf = yield* StringBuf.from("é");
      expect(Exit.hasDies(yield* Effect.exit(StringBuf.insertStr(thirdStringBuf, 1, "x")))).toBe(
        true,
      );
      expect(thirdStringBuf.toString()).toBe("é");
    }),
  );

  it.effect("remove, truncate and clear", () =>
    Effect.gen(function* () {
      const firstStringBuf = yield* StringBuf.from("abç");
      expect(StringBuf.remove(firstStringBuf, 0)).toEqual(Option.some("a"));
      expect(StringBuf.remove(firstStringBuf, 1)).toEqual(Option.some("ç"));
      expect(StringBuf.remove(firstStringBuf, 1)).toEqual(Option.none());
      expect(StringBuf.remove(firstStringBuf, 0)).toEqual(Option.some("b"));
      const secondStringBuf = yield* StringBuf.from("héllo");
      expect(StringBuf.truncate(secondStringBuf, 2)).toBe(false);
      expect(secondStringBuf.toString()).toBe("héllo");
      expect(StringBuf.truncate(secondStringBuf, 3)).toBe(true);
      expect(secondStringBuf.toString()).toBe("hé");
      expect(StringBuf.truncate(secondStringBuf, 100)).toBe(true);
      StringBuf.clear(secondStringBuf);
      expect(StringBuf.isEmpty(secondStringBuf)).toBe(true);
      expect(StringBuf.capacity(secondStringBuf)).toBeGreaterThan(0);
    }),
  );

  it.effect("retain", () =>
    Effect.gen(function* () {
      const firstStringBuf = yield* StringBuf.from("f_o_ob_ar");
      StringBuf.retain(firstStringBuf, (character) => character !== "_");
      expect(firstStringBuf.toString()).toBe("foobar");
      const secondStringBuf = yield* StringBuf.from("a🦀b🦀c");
      StringBuf.retain(secondStringBuf, (character) => character === "🦀");
      expect(secondStringBuf.toString()).toBe("🦀🦀");
    }),
  );

  it.effect("drain and replaceRange", () =>
    Effect.gen(function* () {
      const firstStringBuf = yield* StringBuf.from("α is alpha, β is beta");
      const beta = Option.getOrElse(StringBuf.find(firstStringBuf, "β"), () => -1);
      const drained = yield* Effect.fromOption(StringBuf.drain(firstStringBuf, 0, beta));
      expect(drained.toString()).toBe("α is alpha, ");
      expect(firstStringBuf.toString()).toBe("β is beta");
      expect(StringBuf.drain(firstStringBuf, 1)).toEqual(Option.none());
      const rest = yield* Effect.fromOption(StringBuf.drain(firstStringBuf, 0));
      expect(rest.toString()).toBe("β is beta");
      expect(StringBuf.isEmpty(firstStringBuf)).toBe(true);

      const secondStringBuf = yield* StringBuf.from("α is alpha, β is beta");
      const at = Option.getOrElse(StringBuf.find(secondStringBuf, "β"), () => -1);
      yield* StringBuf.replaceRange(secondStringBuf, 0, at, "Α is capital alpha; ");
      expect(secondStringBuf.toString()).toBe("Α is capital alpha; β is beta");
      expect(
        Exit.hasDies(yield* Effect.exit(StringBuf.replaceRange(secondStringBuf, 1, 2, "x"))),
      ).toBe(true);
    }),
  );

  it.effect("splitOff", () =>
    Effect.gen(function* () {
      const stringBuf = yield* StringBuf.from("Hello, World!");
      const world = yield* StringBuf.splitOff(stringBuf, 7);
      expect(stringBuf.toString()).toBe("Hello, ");
      expect(world.toString()).toBe("World!");
      expect(world.allocator).toBe(stringBuf.allocator);
    }),
  );

  it.effect("extend and fromIterable", () =>
    Effect.gen(function* () {
      const iterable = yield* StringBuf.fromIterable(["a", Str.fromString("bc"), "🦀"]);
      expect(iterable.toString()).toBe("abc🦀");
      yield* StringBuf.extend(iterable, "dé");
      expect(iterable.toString()).toBe("abc🦀dé");
    }),
  );

  it.effect("fromUtf8 and fromUtf8Lossy", () =>
    Effect.gen(function* () {
      const utf8 = yield* StringBuf.fromUtf8(new Uint8Array([0xf0, 0x9f, 0x92, 0x96]));
      expect(utf8.toString()).toBe("💖");
      const error = yield* Effect.flip(StringBuf.fromUtf8(new Uint8Array([0, 159, 146, 150])));
      expect(error._tag).toBe("Utf8Error");
      const lossy = yield* StringBuf.fromUtf8Lossy(new Uint8Array([0x61, 0xff, 0x62]));
      expect(lossy.toString()).toBe("a�b");
    }),
  );

  it.effect("read-only queries", () =>
    Effect.gen(function* () {
      const stringBuf = yield* StringBuf.from("Löwe 老虎 Léopard");
      expect(StringBuf.find(stringBuf, "é")).toEqual(Option.some(14));
      expect(StringBuf.rfind(stringBuf, "L")).toEqual(Option.some(13));
      expect(StringBuf.contains(stringBuf, "老虎")).toBe(true);
      expect(StringBuf.startsWith(stringBuf, (character) => character === "L")).toBe(true);
      expect(StringBuf.endsWith(stringBuf, "pard")).toBe(true);
      expect(StringBuf.isCharBoundary(stringBuf, 2)).toBe(false);
      expect(Option.map(StringBuf.get(stringBuf, 6, 12), (str) => str.toString())).toEqual(
        Option.some("老虎"),
      );
      expect(StringBuf.get(stringBuf, 6, 8)).toEqual(Option.none());
      expect([...StringBuf.chars(yield* StringBuf.from("hé"))]).toEqual(["h", "é"]);
      expect([...StringBuf.charIndices(yield* StringBuf.from("hé!"))]).toEqual([
        [0, "h"],
        [1, "é"],
        [3, "!"],
      ]);
      expect(StringBuf.equals(stringBuf, "Löwe 老虎 Léopard")).toBe(true);
      expect(StringBuf.equals(stringBuf, Str.fromString("Löwe"))).toBe(false);
      expect(StringBuf.equals(stringBuf, yield* StringBuf.from("Löwe 老虎 Léopard"))).toBe(true);
    }),
  );

  it.effect("toStr and get return snapshots unaffected by later mutation", () =>
    Effect.gen(function* () {
      const stringBuf = yield* StringBuf.from("hello");
      const snapshot = StringBuf.toStr(stringBuf);
      const slice = yield* Effect.fromOption(StringBuf.get(stringBuf, 1, 3));
      StringBuf.makeAsciiUppercase(stringBuf);
      yield* StringBuf.pushStr(stringBuf, " WORLD, AND MORE TEXT TO FORCE A REALLOCATION");
      expect(snapshot.toString()).toBe("hello");
      expect(slice.toString()).toBe("el");
      expect(Str.split(StringBuf.toStr(stringBuf), " ")[0].toString()).toBe("HELLO");
      StringBuf.makeAsciiLowercase(stringBuf);
      expect(StringBuf.startsWith(stringBuf, "hello world")).toBe(true);
    }),
  );

  it.effect("iterating sees in-place changes", () =>
    Effect.gen(function* () {
      const stringBuf = yield* StringBuf.from("abc");
      const iter = StringBuf.chars(stringBuf);
      expect(iter.next().value).toBe("a");
      StringBuf.truncate(stringBuf, 2);
      expect([...iter]).toEqual(["b"]);
    }),
  );

  it.effect("pushStr of its own bytes is safe", () =>
    Effect.gen(function* () {
      const stringBuf = yield* StringBuf.from("ab");
      yield* StringBuf.pushStr(stringBuf, Str.fromUtf8Unsafe(StringBuf.asBytes(stringBuf)));
      yield* StringBuf.pushStr(stringBuf, Str.fromUtf8Unsafe(StringBuf.asBytes(stringBuf)));
      expect(stringBuf.toString()).toBe("abababab");
    }),
  );

  layer(Allocator.layerArena(64))("in an arena of 64 bytes", (arena) => {
    arena.effect("uses the current allocator and fails cleanly when it is exhausted", () =>
      Effect.gen(function* () {
        const stringBuf = yield* StringBuf.from("abc");
        expect(stringBuf.allocator.name).toBe("arena");
        const exit = yield* Effect.exit(StringBuf.pushStr(stringBuf, "x".repeat(100)));
        expect(Exit.isFailure(exit) && !Exit.hasDies(exit)).toBe(true);
        expect(stringBuf.toString()).toBe("abc");
        const extended = yield* Effect.exit(StringBuf.extend(stringBuf, ["d", "x".repeat(100)]));
        expect(Exit.isFailure(extended)).toBe(true);
        expect(stringBuf.toString()).toBe("abc");
      }),
    );
  });

  it.effect("makeScoped and free return memory to the allocator", () =>
    Effect.gen(function* () {
      const tracked = Allocator.tracked(Allocator.heap);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const scoped = yield* StringBuf.makeScoped();
          yield* StringBuf.pushStr(scoped, "hello, world");
          expect(tracked.stats().liveBlocks).toBe(1);
        }),
      ).pipe(Allocator.withAllocator(tracked));
      expect(tracked.stats()).toMatchObject({ liveBlocks: 0, liveBytes: 0 });
    }),
  );
});
