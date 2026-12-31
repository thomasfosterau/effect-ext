import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as fc from "fast-check";
import * as Str from "@thomasfosterau/effect-ext/Str";
import * as Panic from "@thomasfosterau/effect-ext/Panic";

const fromString = Str.fromString;
const reference = new TextDecoder("utf-8", { ignoreBOM: true });
// A view over bytes, so `toString` decodes rather than returning the string a
// `fromString` caches.
const view = (bytes: ReadonlyArray<number>) => Str.fromUtf8Unsafe(new Uint8Array(bytes));
const ascii = (count: number, first = 0x61) =>
  Array.makeBy(count, (index) => (first + index) % 0x80);
const byteOrder = (left: Uint8Array, right: Uint8Array): -1 | 0 | 1 => {
  const firstIndex = Array.findFirstIndex(
    Array.fromIterable(left),
    (xValue, index) => index >= right.length || xValue !== right[index],
  );
  return Option.match(firstIndex, {
    onNone: () => (left.length < right.length ? -1 : 0),
    onSome: (position) =>
      position >= right.length ? 1 : left[position] < right[position] ? -1 : 1,
  });
};
const text = (strs: ReadonlyArray<Str.Str>) => strs.map((part) => part.toString());
const isNumeric = (character: string) => /^\p{N}$/u.test(character);
const indices = (input: Str.Str, pattern: Str.Pattern) =>
  Str.matchIndices(input, pattern).map(([index, str]) => [index, str.toString()]);
const strip = (option: Option.Option<Str.Str>) => Option.map(option, (str) => str.toString());

describe("Str", () => {
  describe("construction and conversion", () => {
    it("round-trips JavaScript strings", () => {
      ["", "hello", "héllo wörld", "日本語", "🦀 crab", "a\u0000b"].forEach((target) => {
        expect(fromString(target).toString()).toBe(target);
      });
    });

    it("decodes views of every length around the short-ASCII threshold as TextDecoder does", () => {
      Array.range(0, 20).forEach((count) => {
        const bytes = ascii(count);
        expect(view(bytes).toString()).toBe(reference.decode(new Uint8Array(bytes)));
        // A non-ASCII character at each position falls back to the decoder.
        Array.range(0, count).forEach((at) => {
          const mixed = [...bytes.slice(0, at), 0xc3, 0xa9, ...bytes.slice(at)];
          expect(view(mixed).toString()).toBe(reference.decode(new Uint8Array(mixed)));
        });
      });
    });

    it("decodes the ASCII boundary, NUL, a BOM and invalid bytes as TextDecoder does", () => {
      const cases: ReadonlyArray<ReadonlyArray<number>> = [
        [],
        [0x00],
        [0x7f],
        [0x80],
        [0x61, 0x7f, 0x62],
        [0x61, 0x80, 0x62],
        [0xc2, 0x80],
        [0xef, 0xbb, 0xbf, 0x61], // a BOM is kept
        [0xed, 0xa0, 0x80], // an encoded lone surrogate
        [0xf0, 0x9f, 0xa6, 0x80],
        [0xff, ...ascii(11)],
        [...ascii(11), 0xff],
        [...ascii(12), 0xff],
      ];
      cases.forEach((bytes) => {
        expect(view(bytes).toString()).toBe(reference.decode(new Uint8Array(bytes)));
      });
      expect(view([0x00, 0x7f]).toString()).toBe("\u0000\u007f");
    });

    it("decodes any bytes as TextDecoder does", () => {
      fc.assert(
        fc.property(fc.uint8Array({ maxLength: 24 }), (bytes) => {
          expect(Str.fromUtf8Unsafe(bytes).toString()).toBe(reference.decode(bytes));
        }),
      );
    });

    it("converts to a primitive as its text, whatever the hint", () => {
      const str = view(ascii(3, 0x31)); // "123"
      expect(String(str)).toBe("123");
      expect(+str).toBe(123);
      expect(Str.fromString("a") < Str.fromString("b")).toBe(true);
    });

    it("validates bytes like str::from_utf8", () => {
      const ok = Str.fromUtf8(new Uint8Array([0x68, 0xc3, 0xa9]));
      expect(Result.isSuccess(ok) && ok.success.toString()).toBe("hé");
      const cases: Array<[Array<number>, number]> = [
        [[0x61, 0x80], 1], // lone continuation byte
        [[0xc0, 0xaf], 0], // overlong
        [[0xe0, 0x80, 0xaf], 0], // overlong
        [[0xed, 0xa0, 0x80], 0], // surrogate
        [[0xf4, 0x90, 0x80, 0x80], 0], // > U+10FFFF
        [[0x61, 0xe6, 0x97], 1], // truncated
        [[0xff], 0],
        [[0x61, 0xf0, 0x9f, 0xa6], 1], // truncated 4-byte sequence
        [[0xe6, 0x41], 0], // lead byte followed by ASCII
      ];
      cases.forEach(([bytes, validUpTo]) => {
        const result = Str.fromUtf8(new Uint8Array(bytes));
        expect(Result.isFailure(result) && result.failure.validUpTo).toBe(validUpTo);
      });
      expect(Str.fromUtf8Lossy(new Uint8Array([0x61, 0xff])).toString()).toBe("a�");
    });

    it("Utf8Error reports where the invalid sequence starts", () => {
      const result = Str.fromUtf8(new Uint8Array([0x61, 0xff]));
      expect(Result.isFailure(result) && result.failure.message).toBe(
        "Invalid UTF-8 sequence at byte 1",
      );
    });

    it("validation agrees with a fatal TextDecoder", () => {
      // Deterministic pseudo-random bytes, biased towards UTF-8 lead and
      // continuation bytes so that multi-byte sequences are well covered.
      const fatal = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      const isValidUtf8 = (bytes: Uint8Array) =>
        Result.isSuccess(Result.try(() => fatal.decode(bytes)));
      let seed = 0x2545f491;
      const next = () => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return seed >>> 16;
      };
      const pool = [
        0x00, 0x41, 0x7f, 0x80, 0x9f, 0xa0, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xed, 0xef, 0xf0, 0xf4,
        0xf5, 0xff,
      ];
      globalThis.Array.from({ length: 5000 }, () =>
        Uint8Array.from({ length: next() % 8 }, () =>
          next() % 3 === 0 ? next() & 0xff : pool[next() % pool.length],
        ),
      ).forEach((bytes) => {
        const result = Str.fromUtf8(bytes);
        expect(Result.isSuccess(result)).toBe(isValidUtf8(bytes));
        const validUpTo = Result.isFailure(result) ? result.failure.validUpTo : bytes.byteLength;
        expect(isValidUtf8(bytes.subarray(0, validUpTo))).toBe(true);
      });
    });

    it.effect("fromUtf8 copies its input", () =>
      Effect.gen(function* () {
        const bytes = new Uint8Array([0x61, 0x62]);
        const str = yield* Effect.fromResult(Str.fromUtf8(bytes));
        bytes[0] = 0x7a;
        expect(str.toString()).toBe("ab");
      }),
    );
  });

  describe("lengths and iteration", () => {
    it("len counts bytes; charCount counts characters", () => {
      const str = fromString("héllo 🦀");
      expect(Str.len(str)).toBe(11);
      expect(Str.charCount(str)).toBe(7);
      expect(Str.isEmpty(Str.empty)).toBe(true);
      expect(Str.isAscii(fromString("hello"))).toBe(true);
      expect(Str.isAscii(str)).toBe(false);
    });

    it("chars, charIndices and bytes", () => {
      expect([...Str.chars(fromString("héllo 🦀"))]).toEqual(["h", "é", "l", "l", "o", " ", "🦀"]);
      expect([...Str.charIndices(fromString("y̆es"))]).toEqual([
        [0, "y"],
        [1, "̆"],
        [3, "e"],
        [4, "s"],
      ]);
      expect([...Str.bytes(fromString("bör"))]).toEqual([0x62, 0xc3, 0xb6, 0x72]);
      expect([...fromString("hé")]).toEqual(["h", "é"]);
    });

    it("char boundaries", () => {
      const str = fromString("Löwe 老虎 Léopard");
      expect(Str.isCharBoundary(str, 0)).toBe(true);
      expect(Str.isCharBoundary(str, 6)).toBe(true);
      expect(Str.isCharBoundary(str, Str.len(str))).toBe(true);
      expect(Str.isCharBoundary(str, 2)).toBe(false);
      expect(Str.isCharBoundary(str, 8)).toBe(false);
      const hearts = fromString("❤️🧡💛💚💙💜");
      expect(Str.floorCharBoundary(hearts, 13)).toBe(10);
      expect(Str.ceilCharBoundary(hearts, 13)).toBe(14);
      expect(Str.floorCharBoundary(hearts, 100)).toBe(Str.len(hearts));
    });
  });

  describe("slicing", () => {
    it("get only accepts ranges on character boundaries", () => {
      const str = fromString("🗻∈🌏");
      expect(Option.map(Str.get(str, 0, 4), (item) => item.toString())).toEqual(Option.some("🗻"));
      expect(Str.get(str, 1)).toEqual(Option.none());
      expect(Option.map(Str.get(str, 0, 7), (item) => item.toString())).toEqual(Option.some("🗻∈"));
      expect(Str.get(str, 0, 42)).toEqual(Option.none());
      expect(str.pipe(Str.getUnsafe(4, 7)).toString()).toBe("∈");
      expect(() => Str.getUnsafe(str, 1)).toThrow(Panic.InvalidArgumentError);
    });

    it("slices share memory", () => {
      const str = fromString("héllo");
      expect(Str.asBytes(Str.getUnsafe(str, 1)).buffer).toBe(Str.asBytes(str).buffer);
    });

    it("splitAt", () => {
      const str = fromString("Per Martin-Löf");
      expect(Option.map(Str.splitAt(str, 3), text)).toEqual(Option.some(["Per", " Martin-Löf"]));
      expect(Str.splitAt(str, 13)).toEqual(Option.none());
      expect(() => Str.splitAtUnsafe(str, 13)).toThrow(Panic.CharBoundaryError);
    });
  });

  describe("searching", () => {
    const str = fromString("Löwe 老虎 Léopard Gepardi");

    it("find and rfind with strings and predicates", () => {
      expect(Str.find(str, "L")).toEqual(Option.some(0));
      expect(Str.find(str, "é")).toEqual(Option.some(14));
      expect(Str.find(str, "pard")).toEqual(Option.some(17));
      expect(Str.find(str, (character) => /^\s$/u.test(character))).toEqual(Option.some(5));
      expect(Str.find(str, (character) => /^\p{Ll}$/u.test(character))).toEqual(Option.some(1));
      expect(Str.find(str, "X")).toEqual(Option.none());
      expect(Str.rfind(str, "L")).toEqual(Option.some(13));
      expect(Str.rfind(str, "pard")).toEqual(Option.some(24));
      expect(Str.rfind(str, (character) => /^\s$/u.test(character))).toEqual(Option.some(21));
    });

    it("contains, startsWith and endsWith", () => {
      expect(Str.contains(str, "老虎")).toBe(true);
      expect(Str.contains(str, fromString("tiger"))).toBe(false);
      expect(Str.startsWith(str, "Löwe")).toBe(true);
      expect(Str.startsWith(str, (character) => character === "L")).toBe(true);
      expect(Str.endsWith(str, "ardi")).toBe(true);
      expect(Str.endsWith(str, (character) => character === "x")).toBe(false);
      expect(Str.startsWith(str, "")).toBe(true);
    });

    it("matches and matchIndices", () => {
      expect(text(Str.matches(fromString("abcXXXabcYYYabc"), "abc"))).toEqual([
        "abc",
        "abc",
        "abc",
      ]);
      expect(text(Str.matches(fromString("1abc2abc3"), isNumeric))).toEqual(["1", "2", "3"]);
      expect(indices(fromString("abcXXXabcYYYabc"), "abc")).toEqual([
        [0, "abc"],
        [6, "abc"],
        [12, "abc"],
      ]);
      expect(indices(fromString("1abcabc2"), "abc")).toEqual([
        [1, "abc"],
        [4, "abc"],
      ]);
      expect(indices(fromString("ababa"), "aba")).toEqual([[0, "aba"]]);
    });
  });

  describe("splitting", () => {
    it("split", () => {
      expect(text(Str.split(fromString("Mary had a little lamb"), " "))).toEqual([
        "Mary",
        "had",
        "a",
        "little",
        "lamb",
      ]);
      expect(text(Str.split(fromString(""), "X"))).toEqual([""]);
      expect(text(Str.split(fromString("lionXXtigerXleopard"), "X"))).toEqual([
        "lion",
        "",
        "tiger",
        "leopard",
      ]);
      expect(
        text(
          Str.split(
            fromString("abc1defXghi"),
            (character) => character === "1" || character === "X",
          ),
        ),
      ).toEqual(["abc", "def", "ghi"]);
      expect(text(Str.split(fromString("abc"), ""))).toEqual(["", "a", "b", "c", ""]);
      expect(text(Str.split(fromString("hé🦀"), ""))).toEqual(["", "h", "é", "🦀", ""]);
    });

    it("rsplit", () => {
      expect(text(Str.rsplit(fromString("Mary had a little lamb"), " "))).toEqual([
        "lamb",
        "little",
        "a",
        "had",
        "Mary",
      ]);
      expect(text(Str.rsplit(fromString("lionXXtigerXleopard"), "X"))).toEqual([
        "leopard",
        "tiger",
        "",
        "lion",
      ]);
      expect(text(Str.rsplit(fromString("abc"), ""))).toEqual(["", "c", "b", "a", ""]);
    });

    it("splitn and rsplitn", () => {
      expect(text(Str.splitn(fromString("Mary had a little lambda"), 3, " "))).toEqual([
        "Mary",
        "had",
        "a little lambda",
      ]);
      expect(text(Str.splitn(fromString("lionXXtigerXleopard"), 3, "X"))).toEqual([
        "lion",
        "",
        "tigerXleopard",
      ]);
      expect(text(Str.splitn(fromString("abcXdef"), 1, "X"))).toEqual(["abcXdef"]);
      expect(text(Str.splitn(fromString(""), 1, "X"))).toEqual([""]);
      expect(text(Str.splitn(fromString("a,b"), 0, ","))).toEqual([]);
      expect(text(Str.rsplitn(fromString("Mary had a little lamb"), 3, " "))).toEqual([
        "lamb",
        "little",
        "Mary had a",
      ]);
      expect(text(Str.rsplitn(fromString("lionXXtigerXleopard"), 3, "X"))).toEqual([
        "leopard",
        "tiger",
        "lionX",
      ]);
    });

    it("splitTerminator and splitInclusive", () => {
      expect(text(Str.splitTerminator(fromString("A.B."), "."))).toEqual(["A", "B"]);
      expect(text(Str.splitTerminator(fromString("A..B.."), "."))).toEqual(["A", "", "B", ""]);
      expect(text(Str.splitTerminator(fromString(""), "."))).toEqual([]);
      expect(
        text(
          Str.splitInclusive(
            fromString("Mary had a little lamb\nlittle lamb\nlittle lamb.\n"),
            "\n",
          ),
        ),
      ).toEqual(["Mary had a little lamb\n", "little lamb\n", "little lamb.\n"]);
      expect(text(Str.splitInclusive(fromString("a\n\nb"), "\n"))).toEqual(["a\n", "\n", "b"]);
      expect(text(Str.splitInclusive(fromString(""), "\n"))).toEqual([]);
    });

    it("splitOnce and rsplitOnce", () => {
      expect(Option.map(Str.splitOnce(fromString("cfg=foo=bar"), "="), text)).toEqual(
        Option.some(["cfg", "foo=bar"]),
      );
      expect(Option.map(Str.rsplitOnce(fromString("cfg=foo=bar"), "="), text)).toEqual(
        Option.some(["cfg=foo", "bar"]),
      );
      expect(Str.splitOnce(fromString("cfg"), "=")).toEqual(Option.none());
    });

    it("splitWhitespace and splitAsciiWhitespace", () => {
      const str = fromString(" Mary   had\ta little  \n\t lamb");
      expect(text(Str.splitWhitespace(str))).toEqual(["Mary", "had", "a", "little", "lamb"]);
      expect(text(Str.splitAsciiWhitespace(str))).toEqual(["Mary", "had", "a little", "lamb"]);
      expect(text(Str.splitWhitespace(fromString("   ")))).toEqual([]);
      expect(text(Str.splitWhitespace(fromString("")))).toEqual([]);
    });

    it("lines", () => {
      expect(text(Str.lines(fromString("foo\r\nbar\n\nbaz\r")))).toEqual([
        "foo",
        "bar",
        "",
        "baz\r",
      ]);
      expect(text(Str.lines(fromString("foo\nbar\n\r\nbaz\n")))).toEqual(["foo", "bar", "", "baz"]);
      expect(text(Str.lines(fromString("")))).toEqual([]);
      expect(text(Str.lines(fromString("\n")))).toEqual([""]);
    });
  });

  describe("trimming", () => {
    it("trim, trimStart and trimEnd use Unicode whitespace", () => {
      const str = fromString("　 Hello\tworld\t\n");
      expect(Str.trim(str).toString()).toBe("Hello\tworld");
      expect(Str.trimStart(str).toString()).toBe("Hello\tworld\t\n");
      expect(Str.trimEnd(str).toString()).toBe("　 Hello\tworld");
      expect(Str.trim(fromString(" \t ")).toString()).toBe("");
    });

    it("trimAscii only trims ASCII whitespace", () => {
      expect(Str.trimAscii(fromString("　 hi \n")).toString()).toBe("　 hi");
      expect(Str.trimAsciiStart(fromString("  hi  ")).toString()).toBe("hi  ");
      expect(Str.trimAsciiEnd(fromString("  hi  ")).toString()).toBe("  hi");
      // Like Rust, vertical tab is not ASCII whitespace.
      expect(Str.trimAscii(fromString("\u000bhi")).toString()).toBe("\u000bhi");
    });

    it("trimMatches, trimStartMatches and trimEndMatches", () => {
      expect(Str.trimMatches(fromString("11foo1bar11"), "1").toString()).toBe("foo1bar");
      expect(Str.trimMatches(fromString("123foo1bar123"), isNumeric).toString()).toBe("foo1bar");
      expect(
        Str.trimMatches(
          fromString("1foo1barXX"),
          (character) => character === "1" || character === "X",
        ).toString(),
      ).toBe("foo1bar");
      expect(Str.trimStartMatches(fromString("11foo1bar11"), "1").toString()).toBe("foo1bar11");
      expect(Str.trimStartMatches(fromString("123foo1bar123"), isNumeric).toString()).toBe(
        "foo1bar123",
      );
      expect(Str.trimEndMatches(fromString("11foo1bar11"), "1").toString()).toBe("11foo1bar");
      expect(Str.trimEndMatches(fromString("123foo1bar123"), isNumeric).toString()).toBe(
        "123foo1bar",
      );
      expect(Str.trimMatches(fromString("ababab"), "ab").toString()).toBe("");
      expect(Str.trimMatches(fromString("abc"), "").toString()).toBe("abc");
    });

    it("stripPrefix and stripSuffix", () => {
      expect(strip(Str.stripPrefix(fromString("foo:bar"), "foo:"))).toEqual(Option.some("bar"));
      expect(strip(Str.stripPrefix(fromString("foo:bar"), "bar"))).toEqual(Option.none());
      expect(strip(Str.stripPrefix(fromString("foofoo"), "foo"))).toEqual(Option.some("foo"));
      expect(strip(Str.stripPrefix(fromString("é!"), (character) => character === "é"))).toEqual(
        Option.some("!"),
      );
      expect(strip(Str.stripSuffix(fromString("bar:foo"), ":foo"))).toEqual(Option.some("bar"));
      expect(strip(Str.stripSuffix(fromString("bar:foo"), "bar"))).toEqual(Option.none());
      expect(strip(Str.stripSuffix(fromString("foofoo"), "foo"))).toEqual(Option.some("foo"));
    });
  });

  describe("transforming", () => {
    it("replace and replacen", () => {
      expect(Str.replace(fromString("this is old"), "old", "new").toString()).toBe("this is new");
      expect(Str.replace(fromString("this is old"), " ", "").toString()).toBe("thisisold");
      expect(Str.replace(fromString("abc"), "", "-").toString()).toBe("-a-b-c-");
      expect(Str.replacen(fromString("foo foo 123 foo"), "foo", "new", 2).toString()).toBe(
        "new new 123 foo",
      );
      expect(Str.replacen(fromString("foo foo 123 foo"), isNumeric, "new", 1).toString()).toBe(
        "foo foo new23 foo",
      );
    });

    it("repeat", () => {
      expect(Str.repeat(fromString("abc"), 4).toString()).toBe("abcabcabcabc");
      expect(Str.repeat(fromString("abc"), 0).toString()).toBe("");
      expect(() => Str.repeat(fromString("abc"), -1)).toThrow(Panic.InvalidArgumentError);
    });

    it("case conversion", () => {
      expect(Str.toUppercase(fromString("tschüß")).toString()).toBe("TSCHÜSS");
      expect(Str.toLowercase(fromString("ὈΔΥΣΣΕΎΣ")).toString()).toBe("ὀδυσσεύς");
      expect(Str.toAsciiUppercase(fromString("Grüße, Jürgen ❤")).toString()).toBe(
        "GRüßE, JüRGEN ❤",
      );
      expect(Str.toAsciiLowercase(fromString("GRÜßE")).toString()).toBe("grÜße");
      expect(Str.eqIgnoreAsciiCase(fromString("Ferris"), "FERRIS")).toBe(true);
      expect(Str.eqIgnoreAsciiCase(fromString("Ferrös"), "FERRöS")).toBe(true);
      expect(Str.eqIgnoreAsciiCase(fromString("Ferrös"), "FERRÖS")).toBe(false);
    });

    it("concat and join", () => {
      expect(Str.concat(fromString("ab"), "ç").toString()).toBe("abç");
      expect(Str.join([fromString("a"), "b", fromString("c")], ", ").toString()).toBe("a, b, c");
      expect(Str.join([]).toString()).toBe("");
    });
  });

  describe("instances", () => {
    it("equality and hashing", () => {
      expect(Equal.equals(fromString("abc"), fromString("abc"))).toBe(true);
      expect(Equal.equals(fromString("abc"), fromString("abd"))).toBe(false);
      expect(Hash.hash(fromString("abc"))).toBe(Hash.hash(fromString("abc")));
      const set = HashSet.make(fromString("a"), fromString("b"), fromString("a"));
      expect(HashSet.size(set)).toBe(2);
      expect(HashSet.has(set, fromString("b"))).toBe(true);
    });

    it("orders by code point", () => {
      // In UTF-16, U+FF61 sorts after U+1F600 (a surrogate pair starting 0xD83D).
      const sorted = Array.sort(
        [fromString("\u{ff61}"), fromString("\u{1f600}"), fromString("a")],
        Str.Order,
      );
      expect(text(sorted)).toEqual(["a", "\u{ff61}", "\u{1f600}"]);
      expect(Str.Order(fromString("ab"), fromString("abc"))).toBe(-1);
      expect(Str.Order(fromString("abd"), fromString("abc"))).toBe(1);
      expect(Str.Order(fromString("abc"), fromString("abc"))).toBe(0);
      expect(Str.Equivalence(fromString("x"), fromString("x"))).toBe(true);
    });

    it("orders prefixes, unsigned bytes and the ASCII boundary", () => {
      expect(Str.Order(fromString(""), fromString(""))).toBe(0);
      expect(Str.Order(fromString(""), fromString("a"))).toBe(-1);
      expect(Str.Order(fromString("a"), fromString(""))).toBe(1);
      expect(Str.Order(fromString("abcdefghijkl"), fromString("abcdefghijklm"))).toBe(-1);
      expect(Str.Order(fromString("abcdefghijklm"), fromString("abcdefghijkl"))).toBe(1);
      expect(Str.Order(fromString("\u007f"), fromString("\u0080"))).toBe(-1);
      expect(Str.Order(fromString("\u0080"), fromString("\u007f"))).toBe(1);
      expect(Str.Order(view([0xff]), view([0x01]))).toBe(1);
      expect(Str.Order(view([0x01, 0xff]), view([0x01, 0x00]))).toBe(1);
    });

    it("compares bytes like a byte-by-byte reference", () => {
      const bytes = fc.uint8Array({ maxLength: 20 });
      const pair = fc.oneof(
        fc.tuple(bytes, bytes),
        bytes.map((byte) => [byte, byte.slice()] as const),
        fc.tuple(bytes, fc.uint8Array({ maxLength: 4 })).map(([left, tail]) => {
          const right = new Uint8Array(left.length + tail.length);
          right.set(left);
          right.set(tail, left.length);
          return [left, right] as const;
        }),
      );
      fc.assert(
        fc.property(pair, ([firstBytes, secondBytes]) => {
          const firstUtf8 = Str.fromUtf8Unsafe(firstBytes);
          const secondUtf8 = Str.fromUtf8Unsafe(secondBytes);
          const expected = byteOrder(firstBytes, secondBytes);
          expect(Str.Order(firstUtf8, secondUtf8)).toBe(expected);
          expect(Str.Order(secondUtf8, firstUtf8)).toBe(byteOrder(secondBytes, firstBytes));
          expect(Str.Equivalence(firstUtf8, secondUtf8)).toBe(expected === 0);
          expect(Equal.equals(firstUtf8, secondUtf8)).toBe(expected === 0);
        }),
      );
    });

    it("tells apart strings that differ only in their last byte or their length", () => {
      const shared = new Uint8Array(ascii(13));
      const same = Str.fromUtf8Unsafe(shared);
      expect(Str.Equivalence(same, Str.fromUtf8Unsafe(shared))).toBe(true);
      expect(Str.Equivalence(view(ascii(13)), view([...ascii(12), 0x00]))).toBe(false);
      expect(Str.Equivalence(view(ascii(12)), view(ascii(13)))).toBe(false);
      expect(Str.Equivalence(view([]), view([]))).toBe(true);
    });

    it("is inspectable", () => {
      expect(fromString("hi").toJSON()).toEqual({ _id: "Str", value: "hi" });
    });
  });
});
