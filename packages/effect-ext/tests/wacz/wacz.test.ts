/**
 * WACZ: what `write` packs reads back, archives laid out as the Webrecorder
 * tools lay them out read too, and a damaged or hostile one fails with a
 * reason.
 */
import { describe, expect, layer } from "@effect/vitest";
import * as fc from "fast-check";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Digest from "effect/crypto/Digest";
import * as Wacz from "@thomasfosterau/effect-ext/Wacz";
import * as Warc from "@thomasfosterau/effect-ext/Warc";
import { type BytesError, decompress, gzip } from "../../src/internal/wacz/bytes.ts";
import { readZip } from "../../src/internal/wacz/zip.ts";
import { join, makeZip, type FixtureFile, type FixtureOptions } from "./zip-fixture.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const captured = DateTime.makeUnsafe("2026-12-01T10:01:10.250Z");

const http = (type: string, url: string, block: string, date = captured) =>
  Warc.makeRecord({
    type,
    date,
    fields: [["WARC-Target-URI", url]],
    contentType: "application/http",
    block,
  });

const OK = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n";

const records = Effect.all(
  [
    Warc.warcinfo({ fields: [["software", "test"]] }),
    http("response", "https://www.Example.com:8443/B?q=1", `${OK}b`),
    http("request", "https://www.Example.com:8443/B?q=1", "GET /B?q=1 HTTP/1.1\r\n\r\n"),
    http("response", "https://example.com/a", `${OK}first`),
    http("revisit", "https://example.com/a", OK, DateTime.add(captured, { days: 1 })),
    http("response", "https://example.com/gone", "HTTP/1.1 404 Not Found\r\n\r\n"),
    http("response", "dns:example.com", OK),
    http("response", "https://example.com/broken", "not HTTP"),
    Warc.makeRecord({
      type: "resource",
      date: captured,
      fields: [
        ["WARC-Target-URI", "<http://example.com/r.txt>"],
        ["WARC-Payload-Digest", "sha1:ABC"],
      ],
      contentType: "text/plain",
      block: "resource",
    }),
  ],
  { concurrency: 1 },
);

const page: Wacz.Page = { url: "https://example.com/a", ts: captured, title: "A" };

const sha256 = (data: Uint8Array) =>
  Digest.Digest.use((digest) =>
    Effect.map(digest.digestHex(Digest.sha256, data), (hex) => `sha256:${hex}`),
  );

const fixtureFile = (path: string, content: string | Uint8Array): FixtureFile => ({
  path,
  content: Predicate.isString(content) ? bytes(content) : content,
});

const PAGE = '{"url":"https://example.com/a","ts":"2026-12-01T10:01:10Z","seed":true}\n';

/** An archive with one page and one record, whose files and manifest a test may change. */
const archive = (
  options: FixtureOptions & {
    readonly index?: (member: Uint8Array) => Effect.Effect<ReadonlyArray<FixtureFile>, BytesError>;
    readonly change?: (file: FixtureFile) => ReadonlyArray<FixtureFile>;
    readonly manifest?: (json: string) => string;
  } = {},
) =>
  Effect.gen(function* () {
    const member = yield* gzip(
      Warc.encode(yield* http("response", "https://example.com/a", `${OK}first`)),
    );
    const files = [
      fixtureFile("archive/data.warc.gz", member),
      fixtureFile("pages/pages.jsonl", PAGE),
      ...(options.index === undefined
        ? [fixtureFile("indexes/index.cdxj", indexLine(0, member.length))]
        : yield* options.index(member)),
    ];
    const resources = yield* Effect.forEach(
      files,
      ({ content, path }) =>
        Effect.map(
          sha256(content),
          (hash) => `{"path":"${path}","hash":"${hash}","bytes":${content.length}}`,
        ),
      { concurrency: 1 },
    );

    const manifest = `{"profile":"data-package","wacz_version":"1.1.1","resources":[${resources.join(",")}]}`;
    const changed = (options.manifest ?? ((json: string) => json))(manifest);
    return makeZip(
      [
        ...files,
        fixtureFile("datapackage.json", changed),
        fixtureFile(
          "datapackage-digest.json",
          `{"path":"datapackage.json","hash":"${yield* sha256(bytes(manifest))}"}`,
        ),
      ].flatMap(options.change ?? ((file) => [file])),
      options,
    );
  });

/** A line as `cdxj-indexer` writes one: the numbers as strings, `-` for no status. */
const indexLine = (offset: number, length: number, status = "200") =>
  `com,example)/a 20261201100110 {"url": "https://example.com/a", "mime": "text/html", "status": "${status}", "digest": "sha1:X", "length": "${length}", "offset": "${offset}", "filename": "data.warc.gz"}\n`;

const at =
  (path: string, change: (file: FixtureFile) => ReadonlyArray<FixtureFile>) =>
  (file: FixtureFile): ReadonlyArray<FixtureFile> =>
    file.path === path ? change(file) : [file];

/** What each archive fails with. */
const BROKEN: ReadonlyArray<
  readonly [name: string, reason: string, path: string, options: Parameters<typeof archive>[0]]
> = [
  ["no manifest", "MissingFile", "datapackage.json", { change: at("datapackage.json", () => []) }],
  [
    "a manifest changed after its digest",
    "HashMismatch",
    "datapackage.json",
    { manifest: (json) => `${json} ` },
  ],
  [
    "a file changed after the manifest, at the same length",
    "HashMismatch",
    "pages/pages.jsonl",
    {
      change: at("pages/pages.jsonl", (file) => [
        { ...file, content: bytes(PAGE.replace("true", "TRUE")) },
      ]),
    },
  ],
  [
    "a file of another length",
    "HashMismatch",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [{ ...file, content: bytes(`${PAGE}\n`) }]) },
  ],
  [
    "a file missing from the archive",
    "MissingFile",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", () => []) },
  ],
  [
    "two files at one path",
    "MalformedFile",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [file, file]) },
  ],
  [
    "an encrypted file",
    "Unsupported",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [{ ...file, flags: 1 }]) },
  ],
  [
    "a compression method other than deflate",
    "Unsupported",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [{ ...file, method: 93 }]) },
  ],
  [
    "a stored file with two sizes",
    "MalformedFile",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [{ ...file, size: 1 }]) },
  ],
  [
    "a deflated file that is not deflate",
    "MalformedFile",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [{ ...file, method: 8 }]) },
  ],
  [
    "a deflated file over the limit",
    "TooLarge",
    "pages/pages.jsonl",
    { change: at("pages/pages.jsonl", (file) => [{ ...file, method: 8, size: 2 ** 31 }]) },
  ],
  [
    "an index line without its JSON",
    "MalformedFile",
    "indexes/index.cdx",
    { index: () => Effect.succeed([fixtureFile("indexes/index.cdx", "com,example)/ 2026\n")]) },
  ],
  [
    "an index block past the end of its file",
    "MalformedFile",
    "indexes/index.cdx.gz",
    {
      index: () =>
        Effect.succeed([
          fixtureFile("indexes/index.idx", 'com,example)/ 2026 {"offset": 0, "length": 9}\n'),
          fixtureFile("indexes/index.cdx.gz", "short"),
        ]),
    },
  ],
];

/** The whole index as one gzip file, with no `.idx`. */
const compressedIndex = (member: Uint8Array) =>
  Effect.map(gzip(bytes(indexLine(0, member.length))), (content) => [
    fixtureFile("indexes/index.cdx.gz", content),
  ]);

describe("Wacz", () => {
  layer(Digest.layerWebCrypto)((it) => {
    it.effect("reads back the manifest, pages and every record it indexed", () =>
      Effect.gen(function* () {
        const packed = yield* Wacz.write({
          records: yield* records,
          pages: [page],
          title: "Archive",
          description: "*All* of it",
          software: "test/1",
          mainPageUrl: page.url,
          mainPageDate: captured,
          created: captured,
        });
        const wacz = yield* Wacz.read(packed);

        expect(wacz.pages).toStrictEqual([page]);
        expect(wacz.dataPackage).toMatchObject({
          profile: "data-package",
          wacz_version: "1.1.1",
          title: "Archive",
          description: "*All* of it",
          software: "test/1",
          created: "2026-12-01T10:01:10.250Z",
          mainPageUrl: page.url,
          mainPageDate: "2026-12-01T10:01:10.250Z",
        });
        // Sorted, without the records that answer no HTTP URL.
        expect(
          wacz.index.map(({ key, mime, status, timestamp }) => [
            key,
            timestamp,
            Option.getOrUndefined(mime),
            Option.getOrUndefined(status),
          ]),
        ).toStrictEqual([
          ["com,example)/a", "20261201100110", "text/html", 200],
          ["com,example)/a", "20261202100110", "warc/revisit", 200],
          ["com,example)/gone", "20261201100110", "application/octet-stream", 404],
          ["com,example)/r.txt", "20261201100110", "text/plain", 200],
          ["com,example,www:8443)/b?q=1", "20261201100110", "text/html", 200],
        ]);
        const found = yield* Effect.forEach(wacz.index, wacz.record, { concurrency: 1 });
        expect(found.map(({ block }) => text(block))).toStrictEqual([
          `${OK}first`,
          OK,
          "HTTP/1.1 404 Not Found\r\n\r\n",
          "resource",
          `${OK}b`,
        ]);
      }),
    );

    it.effect("keeps a record's own payload digest, and takes one of the body otherwise", () =>
      Effect.gen(function* () {
        const wacz = yield* Wacz.read(yield* Wacz.write({ records: yield* records, pages: [] }));
        const digest = (url: string) =>
          Option.flatMap(Array.head(Wacz.lookup(wacz, url)), (entry) => entry.digest);

        expect(digest("http://example.com/r.txt")).toStrictEqual(Option.some("sha1:ABC"));
        expect(digest("https://example.com/a")).toStrictEqual(
          Option.some(yield* sha256(bytes("first"))),
        );
      }),
    );

    it.effect("stores the WARC data, so a record can be read by its range alone", () =>
      Effect.gen(function* () {
        const packed = yield* Wacz.write({ records: yield* records, pages: [] });
        const files = yield* Effect.fromResult(readZip(packed));
        const data = files.find(({ path }) => path === "archive/data.warc.gz");

        expect(data?.method).toBe("Store");
      }),
    );

    it.effect("finds a URL's captures oldest first, by the exact URL", () =>
      Effect.gen(function* () {
        const [later, earlier] = [2, 1].map((day) => DateTime.add(captured, { days: day }));
        const wacz = yield* Wacz.read(
          yield* Wacz.write({
            records: yield* Effect.all(
              [
                http("response", page.url, OK, later),
                http("response", page.url, OK, earlier),
                http("response", `${page.url}/`, OK),
              ],
              { concurrency: 1 },
            ),
            pages: [],
          }),
        );

        expect(Wacz.lookup(wacz, page.url).map(({ timestamp }) => timestamp)).toStrictEqual([
          "20261202100110",
          "20261203100110",
        ]);
      }),
    );

    it.effect("reads files stored with their sizes in the directory only, and ZIP64", () =>
      Effect.forEach(
        [{}, { zip64: true }, { comment: "a comment" }],
        (options) =>
          Effect.gen(function* () {
            const wacz = yield* Wacz.read(yield* archive(options));
            const [entry] = wacz.index;
            const record = yield* wacz.record(yield* Effect.fromNullishOr(entry));

            expect(text(record.block)).toBe(`${OK}first`);
            expect(wacz.pages.map(({ url }) => url)).toStrictEqual([page.url]);
          }),
        { concurrency: 1 },
      ),
    );

    it.effect("reads a compressed index block by block, or whole without an .idx", () =>
      Effect.gen(function* () {
        const blocks = Effect.fn(function* (member: Uint8Array) {
          const [first, second] = yield* Effect.all(
            [
              gzip(bytes(indexLine(0, member.length))),
              gzip(bytes(indexLine(0, member.length, "-"))),
            ],
            { concurrency: 1 },
          );

          return [
            fixtureFile("indexes/index.cdx.gz", join([first, second])),
            fixtureFile(
              "indexes/index.idx",
              '!meta 0 {"format": "cdxj-gzip-1.0", "filename": "index.cdx.gz"}\n' +
                `com,example)/a 20261201100110 {"offset": 0, "length": ${first.length}}\n` +
                `com,example)/a 20261201100110 {"offset": ${first.length}, "length": ${second.length}}\n`,
            ),
          ];
        });
        const inBlocks = yield* Wacz.read(yield* archive({ index: blocks }));
        const whole = yield* Wacz.read(yield* archive({ index: compressedIndex }));

        expect(inBlocks.index.map(({ status }) => status)).toStrictEqual([
          Option.some(200),
          Option.none(),
        ]);
        expect(whole.index).toHaveLength(1);
      }),
    );

    it.effect("reads the other page lists apart, and skips a list's first line", () =>
      Effect.gen(function* () {
        const list = `{"format":"json-pages-1.0","id":"extra","title":"Extra"}\n${PAGE}${PAGE}`;
        const wacz = yield* Wacz.read(
          yield* archive({
            change: at("pages/pages.jsonl", (file) => [
              file,
              fixtureFile("pages/extraPages.jsonl", list),
            ]),
          }),
        );

        expect(wacz.pages).toHaveLength(1);
        expect(wacz.extraPages).toHaveLength(2);
      }),
    );

    it.effect("reads what py-wacz leaves out or spells otherwise", () =>
      Effect.gen(function* () {
        const packed = makeZip([
          fixtureFile(
            "datapackage.json",
            '{"profile":"data-package","wacz_version":"1.1.1","resources":[],"mainPageURL":"https://example.com/"}',
          ),
        ]);
        const wacz = yield* Wacz.read(packed);

        expect(wacz.pages).toStrictEqual([]);
        expect(wacz.dataPackage.mainPageUrl).toBe("https://example.com/");
      }),
    );

    it.effect("names the file at fault in a broken archive", () =>
      Effect.forEach(
        BROKEN,
        ([name, reason, path, options]) =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(Wacz.read(yield* archive(options)));
            expect([error.reason, error.path], name).toStrictEqual([reason, path]);
          }),
        { concurrency: 1 },
      ),
    );

    it.effect("refuses a hash it cannot compute", () =>
      Effect.gen(function* () {
        const packed = makeZip([
          fixtureFile("a", "a"),
          fixtureFile(
            "datapackage.json",
            '{"profile":"data-package","wacz_version":"1.1.1","resources":[{"path":"a","hash":"blake3:00","bytes":1}]}',
          ),
        ]);
        expect((yield* Effect.flip(Wacz.read(packed))).reason).toBe("Unsupported");
      }),
    );

    it.effect("fails for an entry that points outside its file, or at no record", () =>
      Effect.gen(function* () {
        const wacz = yield* Wacz.read(yield* archive());
        const entry = yield* Effect.fromNullishOr(wacz.index[0]);
        const reasonOf = (change: Partial<Wacz.IndexEntry>) =>
          Effect.map(Effect.flip(wacz.record({ ...entry, ...change })), ({ reason }) => reason);

        expect(yield* reasonOf({ offset: 1_000_000 })).toBe("MalformedFile");
        expect(yield* reasonOf({ offset: 1, length: 5 })).toBe("MalformedFile");
        expect(yield* reasonOf({ filename: "other.warc.gz" })).toBe("MissingFile");
      }),
    );

    it.effect("reads an uncompressed WARC, and refuses a range holding no record", () =>
      Effect.gen(function* () {
        const warc = Warc.encode(yield* http("response", page.url, OK));
        const wacz = yield* Wacz.read(
          yield* archive({
            index: () =>
              Effect.succeed([
                fixtureFile("archive/plain.warc", warc),
                fixtureFile(
                  "indexes/index.cdx",
                  indexLine(0, warc.length).replace("data.warc.gz", "plain.warc"),
                ),
              ]),
          }),
        );
        const entry = yield* Effect.fromNullishOr(wacz.index[0]);

        expect(text((yield* wacz.record(entry)).block)).toBe(OK);
        const empty = yield* Effect.flip(wacz.record({ ...entry, length: 0 }));
        expect(empty.message).toContain("No record");
      }),
    );

    it.effect("stops uncompressing a record at the limit", () =>
      Effect.gen(function* () {
        const packed = yield* Wacz.write({
          records: [yield* http("response", page.url, `${OK}${"a".repeat(100_000)}`)],
          pages: [],
        });
        const wacz = yield* Wacz.read(packed, { maxFileBytes: 10_000 });
        const entry = yield* Effect.fromNullishOr(wacz.index[0]);

        expect((yield* Effect.flip(wacz.record(entry))).reason).toBe("TooLarge");
      }),
    );

    it.effect("fails, and never dies, on arbitrary, cut and damaged archives", () =>
      Effect.gen(function* () {
        const whole = yield* archive({ zip64: true });
        const damaged = fc.oneof(
          fc.uint8Array({ maxLength: 200 }),
          fc.nat(whole.length).map((end) => whole.subarray(0, end)),
          fc
            .array(fc.tuple(fc.nat(whole.length - 1), fc.nat(255)), { minLength: 1, maxLength: 4 })
            .map((edits) => {
              const copy = Uint8Array.from(whole);
              edits.forEach(([index, value]) => copy.set([value], index));
              return copy;
            }),
        );
        yield* Effect.forEach(
          fc.sample(damaged, { numRuns: 500, seed: 135 }),
          (input) => Effect.ignore(Wacz.read(input)),
          { concurrency: 1, discard: true },
        );
      }),
    );

    it.effect("uncompresses exactly to a limit, and not a byte over", () =>
      Effect.gen(function* () {
        const packed = yield* gzip(bytes("12345"));
        expect(text(yield* decompress(packed, "gzip", 5))).toBe("12345");
        expect((yield* Effect.flip(decompress(packed, "gzip", 4))).reason).toBe("TooLarge");
      }),
    );
  });
});
