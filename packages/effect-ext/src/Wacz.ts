/**
 * Web Archive Collection Zipped (WACZ 1.1.1) files: a ZIP of WARC data with
 * an index into it, the list of pages it holds and a manifest of hashes, as
 * the Webrecorder tools and `replayweb.page` read and write.
 *
 * {@link read} checks a file's hashes and gives its pages, its index, and any
 * record by its index entry; {@link write} packs `Warc` records and pages.
 * Both work on a whole file in memory. Signatures (`signedData`) are not
 * checked or written.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Zip from "effect/encoding/Zip";
import { type BytesError, concat, decompress, gzip } from "./internal/wacz/bytes.ts";
import { readZip, type ZipFile } from "./internal/wacz/zip.ts";
import * as Warc from "./Warc.ts";

/**
 * The version of the specification {@link write} follows.
 *
 * @since 0.15.0
 * @category constants
 */
export const WACZ_VERSION = "1.1.1";

/**
 * The media type of a WACZ file.
 *
 * @since 0.15.0
 * @category constants
 */
export const MEDIA_TYPE = "application/wacz";

/**
 * Why a WACZ file could not be read or written, and the file inside it at
 * fault (`""` for the archive as a whole).
 *
 * - `NotAZip`: the bytes are not a ZIP archive, or not a whole one.
 * - `Unsupported`: a file is encrypted, or uses a compression method or hash
 *   this module does not read.
 * - `MissingFile`: a file the specification or the index names is not there.
 * - `MalformedFile`: a file is there, but not in its format.
 * - `HashMismatch`: a file's bytes are not the ones its hash was taken of.
 * - `TooLarge`: a file or record is over `maxFileBytes` uncompressed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Digest from "effect/crypto/Digest"
 * import { Wacz } from "@thomasfosterau/effect-ext"
 *
 * Wacz.read(new Uint8Array()).pipe(
 *   Effect.flip,
 *   Effect.provide(Digest.layerWebCrypto),
 *   Effect.runPromise,
 * ).then((error) => console.log(error.reason)) // "NotAZip"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class WaczError extends Schema.TaggedError<WaczError, { readonly brand: unique symbol }>()(
  "WaczError",
  {
    reason: Schema.Literals([
      "NotAZip",
      "Unsupported",
      "MissingFile",
      "MalformedFile",
      "HashMismatch",
      "TooLarge",
    ]),
    path: Schema.String,
    message: Schema.String,
  },
) {}

/**
 * A page of the archive: a URL to start replaying from, and when it was
 * captured.
 *
 * @since 0.15.0
 * @category schemas
 */
export const Page = Schema.Struct({
  url: Schema.String,
  ts: Schema.DateTimeUtcFromString,
  title: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.String),
  /** The page's text, for searching. */
  text: Schema.optionalKey(Schema.String),
  /** The bytes of the page and everything it loaded. */
  size: Schema.optionalKey(Schema.Finite),
});

/**
 * @since 0.15.0
 * @category models
 */
export type Page = typeof Page.Type;

/**
 * A file the manifest lists, with its hash (`sha256:…`) and size.
 *
 * @since 0.15.0
 * @category schemas
 */
export const Resource = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  path: Schema.String,
  hash: Schema.String,
  bytes: Schema.Finite,
});

/**
 * @since 0.15.0
 * @category models
 */
export type Resource = typeof Resource.Type;

/**
 * The manifest, `datapackage.json`. Dates are kept as written.
 *
 * @since 0.15.0
 * @category schemas
 */
export const DataPackage = Schema.Struct({
  profile: Schema.String,
  wacz_version: Schema.String,
  resources: Schema.Array(Resource),
  title: Schema.optionalKey(Schema.String),
  /** Markdown. */
  description: Schema.optionalKey(Schema.String),
  created: Schema.optionalKey(Schema.String),
  modified: Schema.optionalKey(Schema.String),
  software: Schema.optionalKey(Schema.String),
  mainPageUrl: Schema.optionalKey(Schema.String),
  mainPageDate: Schema.optionalKey(Schema.String),
});

/**
 * @since 0.15.0
 * @category models
 */
export type DataPackage = typeof DataPackage.Type;

/**
 * One line of the index: where a capture of a URL is, and what it was.
 *
 * @since 0.15.0
 * @category models
 */
export interface IndexEntry {
  /** The URL as the index sorts it: `com,example)/about`. */
  readonly key: string;
  /** When it was captured, in UTC: `20261201100110`, with milliseconds in some files. */
  readonly timestamp: string;
  readonly url: string;
  /** The WARC file, in `archive/`. */
  readonly filename: string;
  readonly offset: number;
  /** The length as stored: compressed, in a `.warc.gz`. */
  readonly length: number;
  readonly mime: Option.Option<string>;
  readonly status: Option.Option<number>;
  readonly digest: Option.Option<string>;
}

/**
 * An open WACZ file.
 *
 * @since 0.15.0
 * @category models
 */
export interface Wacz {
  readonly dataPackage: DataPackage;
  /**
   * `pages/pages.jsonl`, the pages a reader is shown first. Empty without the
   * file, which `py-wacz` leaves out when it finds no pages.
   */
  readonly pages: ReadonlyArray<Page>;
  /** Every other list in `pages/`, such as the pages a crawl found on its way. */
  readonly extraPages: ReadonlyArray<Page>;
  readonly index: ReadonlyArray<IndexEntry>;
  /** The path of every file in the archive. */
  readonly paths: ReadonlyArray<string>;
  /** A file's bytes, uncompressed from the ZIP (but not from its own gzip). */
  readonly file: (path: string) => Effect.Effect<Uint8Array, WaczError>;
  /** The record an index entry points to. */
  readonly record: (entry: IndexEntry) => Effect.Effect<Warc.WarcRecord, WaczError>;
}

const DATA_PACKAGE = "datapackage.json";
const DATA_PACKAGE_DIGEST = "datapackage-digest.json";
const PAGES = "pages/pages.jsonl";
const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;

const fail = (reason: WaczError["reason"], path: string, message: string) =>
  Effect.fail(new WaczError({ reason, path, message }));

const inFile =
  (path: string) =>
  ({ message, reason }: BytesError): WaczError =>
    new WaczError({ reason, path, message });

const malformed =
  (path: string) =>
  ({ message }: { readonly message: string }): WaczError =>
    new WaczError({ reason: "MalformedFile", path, message });

const encodeText = (text: string): Uint8Array => new TextEncoder().encode(text);

const decodeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

const linesOf = (bytes: Uint8Array): ReadonlyArray<string> =>
  Array.filter(Array.map(String.split(decodeText(bytes), "\n"), String.trim), String.isNonEmpty);

// ---------------------------------------------------------------------------
// Hashes
// ---------------------------------------------------------------------------

const ALGORITHMS = { sha256: Digest.sha256, md5: Digest.md5 };

const isAlgorithm = (name: string): name is keyof typeof ALGORITHMS =>
  Object.hasOwn(ALGORITHMS, name);

const sha256 = (bytes: Uint8Array): Effect.Effect<string, never, Digest.Digest> =>
  Digest.Digest.use((digest) =>
    Effect.map(digest.digestHex(Digest.sha256, bytes), (hex) => `sha256:${hex}`),
  );

const checkHash = (
  path: string,
  bytes: Uint8Array,
  expected: string,
): Effect.Effect<void, WaczError, Digest.Digest> =>
  Effect.gen(function* () {
    const algorithm = expected.slice(0, Math.max(0, expected.indexOf(":")));
    if (!isAlgorithm(algorithm)) {
      return yield* fail("Unsupported", path, `Cannot check a hash like ${expected}`);
    }
    const digest = yield* Digest.Digest;
    const hex = yield* digest.digestHex(ALGORITHMS[algorithm], bytes);

    return `${algorithm}:${hex}` === String.toLowerCase(expected)
      ? undefined
      : yield* fail("HashMismatch", path, `The hash is ${algorithm}:${hex}, not ${expected}`);
  });

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** `py-wacz` spells `mainPageUrl` as `mainPageURL`. */
const WrittenPackage = Schema.Struct({
  ...DataPackage.fields,
  mainPageURL: Schema.optionalKey(Schema.String),
});
const decodeDataPackage = Schema.decodeEffect(Schema.fromJsonString(WrittenPackage));

const decodePackageDigest = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ path: Schema.String, hash: Schema.String })),
);

/** A list's first line may describe it instead of naming a page. */
const PageLine = Schema.fromJsonString(
  Schema.Union([Page, Schema.Struct({ format: Schema.String })]),
);
const decodePageLine = Schema.decodeEffect(PageLine);

const readPages = (
  path: string,
  bytes: Uint8Array,
): Effect.Effect<ReadonlyArray<Page>, WaczError> =>
  Effect.forEach(linesOf(bytes), (line) => decodePageLine(line), { concurrency: 1 }).pipe(
    Effect.mapError(malformed(path)),
    Effect.map(Array.filter((line): line is Page => "url" in line)),
  );

/** A whole number, which `cdxj-indexer` writes as a string. */
const Count = Schema.Union([
  Schema.Int,
  Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(Schema.decodeTo(Schema.FiniteFromString)),
]).check(Schema.isGreaterThanOrEqualTo(0));

const decodeIndexFields = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      url: Schema.String,
      filename: Schema.String,
      offset: Count,
      length: Count,
      mime: Schema.optionalKey(Schema.String),
      // `-` where a record has none.
      status: Schema.optionalKey(Schema.Union([Count, Schema.String])),
      digest: Schema.optionalKey(Schema.String),
    }),
  ),
);

const readIndexLine = (path: string, line: string): Effect.Effect<IndexEntry, WaczError> =>
  Effect.gen(function* () {
    const [, key = "", timestamp = "", json = ""] = yield* Effect.fromOption(
      Option.fromNullOr(/^(\S+) (\d+) (\{.*\})$/.exec(line)),
    ).pipe(Effect.mapError(() => malformed(path)({ message: `Not an index line: ${line}` })));
    const fields = yield* Effect.mapError(decodeIndexFields(json), malformed(path));

    return {
      key,
      timestamp,
      url: fields.url,
      filename: fields.filename,
      offset: fields.offset,
      length: fields.length,
      mime: Option.fromUndefinedOr(fields.mime),
      status: Option.filter(Option.fromUndefinedOr(fields.status), Predicate.isNumber),
      digest: Option.fromUndefinedOr(fields.digest),
    };
  });

const readIndexLines = (path: string, bytes: Uint8Array) =>
  Effect.forEach(linesOf(bytes), (line) => readIndexLine(path, line), { concurrency: 1 });

const decodeBlock = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      filename: Schema.optionalKey(Schema.String),
      offset: Schema.optionalKey(Count),
      length: Schema.optionalKey(Count),
    }),
  ),
);

/** `bytes[offset, offset + length)`, or a failure where they do not reach. */
const slice = (
  path: string,
  bytes: Uint8Array,
  offset: number,
  length: number,
): Effect.Effect<Uint8Array, WaczError> =>
  offset + length <= bytes.byteLength
    ? Effect.succeed(bytes.subarray(offset, offset + length))
    : fail("MalformedFile", path, `The index points past the end, to byte ${offset + length}`);

/**
 * Options for {@link read}.
 *
 * @since 0.15.0
 * @category models
 */
export interface ReadOptions {
  /**
   * The most bytes any one file, index block or record may uncompress to:
   * 256 MiB by default.
   */
  readonly maxFileBytes?: number;
}

/**
 * Opens a WACZ file. It reads the manifest, the pages and the index, and
 * checks every file the manifest lists against its size and hash, and the
 * manifest against `datapackage-digest.json` when that is present. Records
 * are read when asked for.
 *
 * Fields the specification does not name are dropped. An index is any
 * `.cdx` or `.cdxj` file, a compressed one with its `.idx`, or a lone
 * `.cdx.gz`.
 *
 * @example
 * ```ts
 * import * as DateTime from "effect/DateTime"
 * import * as Effect from "effect/Effect"
 * import * as Digest from "effect/crypto/Digest"
 * import { Wacz, Warc } from "@thomasfosterau/effect-ext"
 *
 * const program = Effect.gen(function* () {
 *   const record = yield* Warc.makeRecord({
 *     type: "resource",
 *     fields: [["WARC-Target-URI", "https://example.com/"]],
 *     contentType: "text/plain",
 *     block: "hello",
 *   })
 *   const bytes = yield* Wacz.write({
 *     records: [record],
 *     pages: [{ url: "https://example.com/", ts: yield* DateTime.now }],
 *   })
 *   const wacz = yield* Wacz.read(bytes)
 *   const [entry] = Wacz.lookup(wacz, "https://example.com/")
 *   return entry && new TextDecoder().decode((yield* wacz.record(entry)).block)
 * })
 * Effect.runPromise(Effect.provide(program, Digest.layerWebCrypto)).then(console.log) // "hello"
 * ```
 *
 * @since 0.15.0
 * @category reading
 */
export const read = (
  bytes: Uint8Array,
  options: ReadOptions = {},
): Effect.Effect<Wacz, WaczError, Digest.Digest> =>
  Effect.gen(function* () {
    const limit = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    const files = yield* Effect.mapError(
      Effect.fromResult(readZip(bytes)),
      (failure) => new WaczError(failure),
    );
    const paths = Array.map(files, ({ path }) => path);
    const repeated = Array.findFirst(paths, (path, index) => paths.indexOf(path) !== index);
    if (Option.isSome(repeated)) {
      return yield* fail(
        "MalformedFile",
        repeated.value,
        "The archive holds two files at this path",
      );
    }

    const unpack = ({
      data,
      method,
      path,
      size,
    }: ZipFile): Effect.Effect<Uint8Array, WaczError> => {
      if (method === "Store") return Effect.succeed(data);
      if (size > limit) return fail("TooLarge", path, `${size} bytes, over the limit of ${limit}`);
      return decompress(data, "deflate-raw", size).pipe(
        Effect.mapError(inFile(path)),
        Effect.filterOrFail(
          (unpacked) => unpacked.byteLength === size,
          () => malformed(path)({ message: `Not the ${size} bytes the archive says` }),
        ),
      );
    };
    const file = (path: string): Effect.Effect<Uint8Array, WaczError> =>
      Effect.fromOption(Array.findFirst(files, (candidate) => candidate.path === path)).pipe(
        Effect.mapError(
          () => new WaczError({ reason: "MissingFile", path, message: "Not in the archive" }),
        ),
        Effect.flatMap(unpack),
      );
    const gunzip = (path: string, compressed: Uint8Array) =>
      Effect.mapError(decompress(compressed, "gzip", limit), inFile(path));

    const manifest = yield* file(DATA_PACKAGE);
    if (Array.contains(paths, DATA_PACKAGE_DIGEST)) {
      const { hash } = yield* Effect.mapError(
        decodePackageDigest(decodeText(yield* file(DATA_PACKAGE_DIGEST))),
        malformed(DATA_PACKAGE_DIGEST),
      );
      yield* checkHash(DATA_PACKAGE, manifest, hash);
    }
    const { mainPageURL, ...written } = yield* Effect.mapError(
      decodeDataPackage(decodeText(manifest)),
      malformed(DATA_PACKAGE),
    );
    const dataPackage: DataPackage = {
      ...(Predicate.isNotUndefined(mainPageURL) && { mainPageUrl: mainPageURL }),
      ...written,
    };
    yield* Effect.forEach(
      dataPackage.resources,
      (resource) =>
        Effect.gen(function* () {
          const content = yield* file(resource.path);
          if (content.byteLength !== resource.bytes) {
            return yield* fail(
              "HashMismatch",
              resource.path,
              `${content.byteLength} bytes, not the ${resource.bytes} the manifest lists`,
            );
          }
          return yield* checkHash(resource.path, content, resource.hash);
        }),
      { concurrency: 1, discard: true },
    );

    /** The index lines of the gzip blocks an `.idx` file lists. */
    const readBlocks = (path: string) =>
      Effect.gen(function* () {
        const blocks = yield* Effect.forEach(
          linesOf(yield* file(path)),
          (line) => Effect.mapError(decodeBlock(line.slice(line.indexOf("{"))), malformed(path)),
          { concurrency: 1 },
        );
        // The `!meta` line names the file for the blocks that do not.
        const named = Array.findFirst(blocks, ({ filename }) => Option.fromUndefinedOr(filename));
        const target = `indexes/${Option.getOrElse(named, () => "index.cdx.gz")}`;
        const compressed = yield* file(target);
        return yield* Effect.forEach(
          blocks,
          ({ length, offset }) =>
            Predicate.isNumber(length) && Predicate.isNumber(offset)
              ? slice(target, compressed, offset, length).pipe(
                  Effect.flatMap((block) => gunzip(target, block)),
                  Effect.flatMap((block) => readIndexLines(target, block)),
                )
              : Effect.succeed([]),
          { concurrency: 1 },
        ).pipe(Effect.map(Array.flatten));
      });
    const hasBlocks = Array.some(paths, String.endsWith(".idx"));
    const readIndex = (path: string): Effect.Effect<ReadonlyArray<IndexEntry>, WaczError> =>
      Match.value(path).pipe(
        Match.when(Predicate.or(String.endsWith(".cdx"), String.endsWith(".cdxj")), () =>
          Effect.flatMap(file(path), (content) => readIndexLines(path, content)),
        ),
        Match.when(String.endsWith(".idx"), () => readBlocks(path)),
        Match.when(
          (name) => /\.cdxj?\.gz$/.test(name) && !hasBlocks,
          () =>
            file(path).pipe(
              Effect.flatMap((compressed) => gunzip(path, compressed)),
              Effect.flatMap((content) => readIndexLines(path, content)),
            ),
        ),
        Match.orElse(() => Effect.succeed([])),
      );

    const pages = Array.contains(paths, PAGES)
      ? yield* Effect.flatMap(file(PAGES), (content) => readPages(PAGES, content))
      : [];
    const extraPages = yield* Effect.forEach(
      Array.filter(paths, (path) => /^pages\/.+\.jsonl$/.test(path) && path !== PAGES),
      (path) => Effect.flatMap(file(path), (content) => readPages(path, content)),
      { concurrency: 1 },
    );
    const index = yield* Effect.forEach(
      Array.filter(paths, String.startsWith("indexes/")),
      readIndex,
      {
        concurrency: 1,
      },
    );

    const record = (entry: IndexEntry): Effect.Effect<Warc.WarcRecord, WaczError> =>
      Effect.gen(function* () {
        const path = `archive/${entry.filename}`;
        const stored = yield* slice(path, yield* file(path), entry.offset, entry.length);
        const content = path.endsWith(".gz") ? yield* gunzip(path, stored) : stored;
        const records = yield* Effect.mapError(Warc.parse(content), malformed(path));
        return yield* Effect.fromOption(Array.head(records)).pipe(
          Effect.mapError(() => malformed(path)({ message: `No record at byte ${entry.offset}` })),
        );
      });

    return {
      dataPackage,
      pages,
      extraPages: Array.flatten(extraPages),
      index: Array.flatten(index),
      paths,
      file,
      record,
    };
  });

/**
 * The index entries of a URL, compared exactly, oldest first.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Digest from "effect/crypto/Digest"
 * import { Wacz } from "@thomasfosterau/effect-ext"
 *
 * const program = Effect.gen(function* () {
 *   const wacz = yield* Wacz.read(yield* Wacz.write({ records: [], pages: [] }))
 *   return Wacz.lookup(wacz, "https://example.com/").length
 * })
 * Effect.runPromise(Effect.provide(program, Digest.layerWebCrypto)).then(console.log) // 0
 * ```
 *
 * @since 0.15.0
 * @category reading
 */
export const lookup = (wacz: Pick<Wacz, "index">, url: string): ReadonlyArray<IndexEntry> =>
  Array.sort(
    Array.filter(wacz.index, (entry) => entry.url === url),
    Order.mapInput(Order.String, (entry: IndexEntry) => entry.timestamp),
  );

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * A URL as an index sorts it (SURT): lower case, without its scheme, the
 * host's labels reversed. `None` for a URL that is not HTTP.
 */
const surt = (url: string): Option.Option<string> =>
  Option.map(
    Option.filter(
      Option.liftThrowable((text: string) => new URL(text))(url),
      ({ protocol }) => protocol === "http:" || protocol === "https:",
    ),
    ({ hostname, pathname, port, search }) => {
      const labels = hostname.startsWith("[")
        ? [hostname]
        : Array.reverse(String.split(hostname, "."));
      return String.toLowerCase(
        `${Array.join(labels, ",")}${port === "" ? "" : `:${port}`})${pathname}${search}`,
      );
    },
  );

interface Payload {
  readonly status: number;
  readonly mime: string;
  readonly bytes: Uint8Array;
}

const mediaTypeOf = (contentType: Option.Option<string>): string =>
  Option.match(contentType, {
    onNone: () => "application/octet-stream",
    onSome: (value) => String.trim(value.split(";", 1)[0] ?? ""),
  });

/** What a record answers its URL with, for the records that do. */
const payloadOf = (record: Warc.WarcRecord): Option.Option<Payload> => {
  const type = Option.getOrElse(Warc.field(record, "WARC-Type"), () => "");
  if (type === "resource") {
    return Option.some({
      status: 200,
      mime: mediaTypeOf(Warc.field(record, "Content-Type")),
      bytes: record.block,
    });
  }
  if (type !== "response" && type !== "revisit") return Option.none();
  const text = new TextDecoder("latin1").decode(record.block);
  const headEnd = text.indexOf("\r\n\r\n");
  const head = headEnd < 0 ? text : text.slice(0, headEnd);
  return Option.map(
    Option.fromNullOr(/^HTTP\/\d(?:\.\d)? (\d{3})/.exec(head)),
    ([, status = ""]) => ({
      status: Number(status),
      mime:
        type === "revisit"
          ? "warc/revisit"
          : mediaTypeOf(Option.fromUndefinedOr(/^content-type:(.*)$/im.exec(head)?.[1])),
      bytes: headEnd < 0 ? new Uint8Array() : record.block.subarray(headEnd + 4),
    }),
  );
};

const encodeIndexFields = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      url: Schema.String,
      digest: Schema.String,
      mime: Schema.String,
      offset: Schema.Finite,
      length: Schema.Finite,
      status: Schema.Finite,
      filename: Schema.String,
    }),
  ),
);

const WARC_FILE = "data.warc.gz";

/** A record's index line, for one that answers an HTTP URL at a known time. */
const indexLine = (
  record: Warc.WarcRecord,
  offset: number,
  length: number,
): Effect.Effect<Option.Option<string>, WaczError, Digest.Digest> => {
  const target = Option.map(Warc.field(record, "WARC-Target-URI"), (uri) =>
    // WARC 1.0 writers put some URIs in angle brackets.
    uri.replace(/^<(.*)>$/, "$1"),
  );
  return Option.all({
    url: target,
    key: Option.flatMap(target, surt),
    date: Option.filter(Warc.field(record, "WARC-Date"), (date) => /^\d{4}-\d\d-\d\dT/.test(date)),
    payload: payloadOf(record),
  }).pipe(
    Option.match({
      onNone: () => Effect.succeedNone,
      onSome: ({ date, key, payload, url }) =>
        Effect.gen(function* () {
          const digest = yield* Option.match(Warc.field(record, "WARC-Payload-Digest"), {
            onNone: () => sha256(payload.bytes),
            onSome: Effect.succeed,
          });
          const json = yield* encodeIndexFields({
            url,
            digest,
            mime: payload.mime,
            offset,
            length,
            status: payload.status,
            filename: WARC_FILE,
          });

          return Option.some(`${key} ${date.replaceAll(/\D/g, "").slice(0, 14)} ${json}\n`);
        }).pipe(Effect.mapError(malformed("indexes/index.cdx"))),
    }),
  );
};

/**
 * What {@link write} packs.
 *
 * @since 0.15.0
 * @category models
 */
export interface WriteOptions {
  readonly records: Iterable<Warc.WarcRecord>;
  /** The pages to list. A replay needs at least one to start from. */
  readonly pages: Iterable<Page>;
  readonly title?: string;
  /** Markdown. */
  readonly description?: string;
  /** What made the archive: `my-crawler/1.0`. */
  readonly software?: string;
  readonly mainPageUrl?: string;
  readonly mainPageDate?: DateTime.DateTime;
  /** Defaults to now. */
  readonly created?: DateTime.DateTime;
}

const encodePage = Schema.encodeEffect(Schema.fromJsonString(Page));
const encodeHeader = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ format: Schema.String, id: Schema.String, title: Schema.String }),
  ),
);
const encodeDataPackage = Schema.encodeEffect(Schema.fromJsonString(DataPackage));
const encodePackageDigest = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ path: Schema.String, hash: Schema.String })),
);

/**
 * Packs records and pages as a WACZ file: the records as
 * `archive/data.warc.gz`, one gzip member each so any can be read alone, a
 * sorted `indexes/index.cdx`, `pages/pages.jsonl`, and the manifest with its
 * hashes.
 *
 * The index covers each `response`, `revisit` and `resource` record with an
 * `http` or `https` `WARC-Target-URI` and a `WARC-Date`; every record is
 * kept, indexed or not. A response to a `POST` is indexed by its URL alone.
 *
 * @example
 * ```ts
 * import * as DateTime from "effect/DateTime"
 * import * as Effect from "effect/Effect"
 * import * as Digest from "effect/crypto/Digest"
 * import { Wacz } from "@thomasfosterau/effect-ext"
 *
 * const program = Effect.gen(function* () {
 *   const bytes = yield* Wacz.write({
 *     records: [],
 *     pages: [{ url: "https://example.com/", ts: yield* DateTime.now, title: "Example" }],
 *     title: "My archive",
 *   })
 *   return (yield* Wacz.read(bytes)).dataPackage.resources.map(({ path }) => path)
 * })
 * Effect.runPromise(Effect.provide(program, Digest.layerWebCrypto)).then(console.log)
 * // [ "archive/data.warc.gz", "indexes/index.cdx", "pages/pages.jsonl" ]
 * ```
 *
 * @since 0.15.0
 * @category writing
 */
export const write = (
  options: WriteOptions,
): Effect.Effect<Uint8Array<ArrayBuffer>, WaczError, Digest.Digest> =>
  Effect.gen(function* () {
    const created = DateTime.toUtc(options.created ?? (yield* DateTime.now));
    const records = Array.fromIterable(options.records);
    const members = yield* Effect.forEach(records, (record) => gzip(Warc.encode(record)), {
      concurrency: 4,
    }).pipe(Effect.mapError(inFile(`archive/${WARC_FILE}`)));
    const offsets = Array.scan(members, 0, (at, member) => at + member.byteLength);
    const lines = yield* Effect.forEach(
      Array.zip(Array.zip(records, members), offsets),
      ([[record, member], offset]) => indexLine(record, offset, member.byteLength),
      { concurrency: 4 },
    );
    const header = encodeHeader({ format: "json-pages-1.0", id: "pages", title: "Pages" });
    const pages = yield* Effect.all(
      [header, ...Array.map(Array.fromIterable(options.pages), (page) => encodePage(page))],
      { concurrency: 1 },
    ).pipe(Effect.mapError(malformed(PAGES)));

    const contents = [
      { path: `archive/${WARC_FILE}`, method: "Store" as const, bytes: concat(members) },
      {
        path: "indexes/index.cdx",
        method: "Deflate" as const,
        bytes: encodeText(Array.join(Array.sort(Array.getSomes(lines), Order.String), "")),
      },
      {
        path: PAGES,
        method: "Deflate" as const,
        bytes: encodeText(
          Array.join(
            Array.map(pages, (line) => `${line}\n`),
            "",
          ),
        ),
      },
    ];
    const resources = yield* Effect.forEach(
      contents,
      ({ bytes, path }) =>
        Effect.map(sha256(bytes), (hash) => ({
          name: path.slice(path.indexOf("/") + 1),
          path,
          hash,
          bytes: bytes.byteLength,
        })),
      { concurrency: 1 },
    );
    const { description, mainPageDate, mainPageUrl, software, title } = options;
    const manifest = encodeText(
      yield* encodeDataPackage({
        profile: "data-package",
        wacz_version: WACZ_VERSION,
        resources,
        created: DateTime.formatIso(created),
        ...(Predicate.isNotUndefined(title) && { title }),
        ...(Predicate.isNotUndefined(description) && { description }),
        ...(Predicate.isNotUndefined(software) && { software }),
        ...(Predicate.isNotUndefined(mainPageUrl) && { mainPageUrl }),
        ...(Predicate.isNotUndefined(mainPageDate) && {
          mainPageDate: DateTime.formatIso(DateTime.toUtc(mainPageDate)),
        }),
      }).pipe(Effect.mapError(malformed(DATA_PACKAGE))),
    );
    const digest = yield* encodePackageDigest({
      path: DATA_PACKAGE,
      hash: yield* sha256(manifest),
    }).pipe(Effect.mapError(malformed(DATA_PACKAGE_DIGEST)));

    const mtime = DateTime.toDateUtc(created);
    return yield* Stream.fromIterable([
      ...Array.map(contents, ({ bytes, method, path }) => Zip.file(path, bytes, { method, mtime })),
      Zip.file(DATA_PACKAGE, manifest, { mtime }),
      Zip.file(DATA_PACKAGE_DIGEST, digest, { mtime }),
    ]).pipe(
      Stream.pipeThroughChannel(Zip.encode()),
      Stream.runCollect,
      Effect.map(concat),
      Effect.mapError(malformed("")),
    );
  });
