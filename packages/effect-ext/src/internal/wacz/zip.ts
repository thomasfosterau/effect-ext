/**
 * Reads ZIP archives held in memory through their central directory.
 * `effect/encoding/Zip` decodes from the local headers, which cannot be done
 * for the stored entries WACZ writers stream: their sizes are only in the
 * directory. Reading by offset is also what makes one record cheap to reach.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

export interface ZipFile {
  readonly path: string;
  readonly method: "Store" | "Deflate";
  /** The length of the uncompressed file. */
  readonly size: number;
  /** The file as stored, compressed or not. */
  readonly data: Uint8Array;
}

export interface ZipFailure {
  readonly reason: "NotAZip" | "Unsupported" | "MalformedFile";
  readonly path: string;
  readonly message: string;
}

const LOCAL_HEADER = 0x04034b50;
const DIRECTORY_HEADER = 0x02014b50;
const END = 0x06054b50;
const END_64 = 0x06064b50;
const LOCATOR_64 = 0x07064b50;
const END_BYTES = 22;
const DIRECTORY_HEADER_BYTES = 46;
const MAX_COMMENT_BYTES = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;

const fail = (
  reason: ZipFailure["reason"],
  message: string,
  path = "",
): Result.Result<never, ZipFailure> => Result.fail({ reason, path, message });

/** Little-endian fields, as `None` past the end of the bytes. */
const reader = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const within = (at: number, size: number) => at >= 0 && at + size <= bytes.byteLength;
  return {
    within,
    u16: (at: number) => (within(at, 2) ? view.getUint16(at, true) : 0),
    u32: (at: number) => (within(at, 4) ? view.getUint32(at, true) : 0),
    u64: (at: number) => (within(at, 8) ? Number(view.getBigUint64(at, true)) : 0),
  };
};
type Reader = ReturnType<typeof reader>;

interface Directory {
  readonly at: number;
  readonly end: number;
  readonly count: number;
}

/** The end record: the last one whose comment reaches the end of the file. */
const findEnd = (bytes: Uint8Array, read: Reader): Option.Option<number> => {
  const last = bytes.byteLength - END_BYTES;
  return last < 0
    ? Option.none()
    : Array.findFirst(
        Array.range(0, Math.min(last, MAX_COMMENT_BYTES)),
        (comment) => read.u32(last - comment) === END && read.u16(last - comment + 20) === comment,
      ).pipe(Option.map((comment) => last - comment));
};

const directoryOf = (read: Reader, end: number): Result.Result<Directory, ZipFailure> => {
  const small = {
    count: read.u16(end + 10),
    size: read.u32(end + 12),
    at: read.u32(end + 16),
  };
  if (small.count !== U16_MAX && small.size !== U32_MAX && small.at !== U32_MAX) {
    return Result.succeed({ at: small.at, end: small.at + small.size, count: small.count });
  }
  const locator = end - 20;
  // Without a locator the values are what they say, not markers for ZIP64 ones.
  if (read.u32(locator) !== LOCATOR_64) {
    return Result.succeed({ at: small.at, end: small.at + small.size, count: small.count });
  }
  const end64 = read.u64(locator + 8);
  if (read.u32(end64) !== END_64) return fail("NotAZip", "The ZIP64 end record is missing");
  const at = read.u64(end64 + 48);
  return Result.succeed({ at, end: at + read.u64(end64 + 40), count: read.u64(end64 + 32) });
};

/** The ZIP64 values of a directory entry, in the order its 32-bit fields are full. */
const zip64Values = (read: Reader, at: number, length: number): ReadonlyArray<number> => {
  const fields = Array.unfold(at, (field) => {
    if (field + 4 > at + length) return Option.none();
    const size = read.u16(field + 2);
    return Option.some([{ id: read.u16(field), at: field + 4, size }, field + 4 + size] as const);
  });
  return Array.findFirst(fields, ({ id }) => id === 1).pipe(
    Option.map((field) =>
      Array.unfold(field.at, (value) =>
        value + 8 > field.at + field.size
          ? Option.none()
          : Option.some([read.u64(value), value + 8] as const),
      ),
    ),
    Option.getOrElse(() => []),
  );
};

const entryAt = (
  bytes: Uint8Array,
  read: Reader,
  at: number,
): Result.Result<{ readonly file: ZipFile; readonly next: number }, ZipFailure> => {
  if (read.u32(at) !== DIRECTORY_HEADER) {
    return fail("NotAZip", `No directory entry at byte ${at}`);
  }
  const nameLength = read.u16(at + 28);
  const extraLength = read.u16(at + 30);
  const nameAt = at + DIRECTORY_HEADER_BYTES;
  const path = new TextDecoder().decode(bytes.subarray(nameAt, nameAt + nameLength));
  const small = [read.u32(at + 24), read.u32(at + 20), read.u32(at + 42)];
  const large = zip64Values(read, nameAt + nameLength, extraLength);
  const [size = 0, stored = 0, offset = 0] = Array.map(small, (value, index) =>
    value === U32_MAX
      ? Option.getOrElse(
          Array.get(
            large,
            Array.filter(Array.take(small, index), (amount) => amount === U32_MAX).length,
          ),
          () => value,
        )
      : value,
  );
  if ((read.u16(at + 8) & 1) === 1) return fail("Unsupported", "The file is encrypted", path);
  const method = read.u16(at + 10);
  if (method !== 0 && method !== 8) {
    return fail("Unsupported", `Compression method ${method} is not store or deflate`, path);
  }
  const dataAt = offset + 30 + read.u16(offset + 26) + read.u16(offset + 28);
  if (read.u32(offset) !== LOCAL_HEADER || !read.within(dataAt, stored)) {
    return fail("MalformedFile", "The file's data is not where the directory says", path);
  }
  if (method === 0 && size !== stored) {
    return fail("MalformedFile", "The sizes of an uncompressed file differ", path);
  }
  return Result.succeed({
    file: {
      path,
      method: method === 0 ? "Store" : "Deflate",
      size,
      data: bytes.subarray(dataAt, dataAt + stored),
    },
    next: nameAt + nameLength + extraLength + read.u16(at + 32),
  });
};

/** The files of a ZIP archive, directories left out, in the directory's order. */
export const readZip = (bytes: Uint8Array): Result.Result<ReadonlyArray<ZipFile>, ZipFailure> => {
  const read = reader(bytes);
  return Result.gen(function* () {
    const end = yield* Result.fromOption(findEnd(bytes, read), () => ({
      reason: "NotAZip" as const,
      path: "",
      message: "No end of central directory record",
    }));
    const directory = yield* directoryOf(read, end);
    if (directory.end > bytes.byteLength) {
      return yield* fail("NotAZip", "The central directory is cut short");
    }
    const entries = yield* Result.all(
      Array.unfold(Option.some(directory.at), (at) =>
        Option.map(
          Option.filter(at, (offset) => offset < directory.end),
          (offset) => {
            const entry = entryAt(bytes, read, offset);
            const next = Result.map(entry, ({ next: following }) => following);
            return [entry, Result.getSuccess(next)] as const;
          },
        ),
      ),
    );
    if (entries.length !== directory.count) {
      return yield* fail("NotAZip", `${entries.length} files where ${directory.count} are listed`);
    }

    return Array.filter(
      Array.map(entries, ({ file }) => file),
      ({ path }) => !path.endsWith("/"),
    );
  });
};
