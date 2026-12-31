/**
 * Builds the ZIP archives `effect/encoding/Zip` does not write: stored files
 * whose sizes are only in the central directory, as Browsertrix and
 * ArchiveWeb.page stream them, ZIP64 fields, and broken ones.
 */
import * as Array from "effect/Array";

export interface FixtureFile {
  readonly path: string;
  readonly content: Uint8Array;
  readonly method?: number;
  readonly flags?: number;
  /** The uncompressed size to claim, for a file that is not stored. */
  readonly size?: number;
}

export interface FixtureOptions {
  /** Puts every size and offset in ZIP64 fields. */
  readonly zip64?: boolean;
  readonly comment?: string;
}

const U32_MAX = 0xffffffff;

const field = (size: number, value: number): ReadonlyArray<number> =>
  Array.makeBy(size, (index) => Math.floor(value / 256 ** index) % 256);

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

export const join = (parts: ReadonlyArray<ArrayLike<number>>): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => Array.fromIterable(globalThis.Array.from(part))));

const localFile = (file: FixtureFile): Uint8Array => {
  const name = encode(file.path);
  return join([
    field(4, 0x04034b50),
    field(2, 20),
    field(2, 8 | (file.flags ?? 0)),
    field(2, file.method ?? 0),
    // Times, CRC and both sizes: zero until the descriptor.
    field(16, 0),
    field(2, name.length),
    field(2, 0),
    name,
    file.content,
    field(4, 0x08074b50),
    field(4, 0),
    field(4, file.content.length),
    field(4, file.size ?? file.content.length),
  ]);
};

const directoryEntry = (file: FixtureFile, offset: number, zip64: boolean): Uint8Array => {
  const name = encode(file.path);
  const values = [file.size ?? file.content.length, file.content.length, offset];
  const [size = 0, stored = 0, at = 0] = zip64 ? [U32_MAX, U32_MAX, U32_MAX] : values;
  // A timestamp field first, which a reader has to step over.
  const extra = zip64
    ? join(
        [field(2, 0x5455), field(2, 1), field(1, 0), field(2, 1), field(2, 24)].concat(
          values.map((value) => field(8, value)),
        ),
      )
    : new Uint8Array();
  return join([
    field(4, 0x02014b50),
    field(4, 20),
    field(2, 8 | (file.flags ?? 0)),
    field(2, file.method ?? 0),
    field(8, 0),
    field(4, stored),
    field(4, size),
    field(2, name.length),
    field(2, extra.length),
    field(10, 0),
    field(4, at),
    name,
    extra,
  ]);
};

export const makeZip = (
  files: ReadonlyArray<FixtureFile>,
  { comment = "", zip64 = false }: FixtureOptions = {},
): Uint8Array => {
  const locals = files.map(localFile);
  const offsets = Array.scan(locals, 0, (at, local) => at + local.length);
  const start = Array.lastNonEmpty(offsets);
  const directory = join(
    files.map((file, index) => directoryEntry(file, offsets[index] ?? 0, zip64)),
  );
  const end64 = zip64
    ? join([
        field(4, 0x06064b50),
        field(8, 44),
        field(12, 0),
        field(8, files.length),
        field(8, files.length),
        field(8, directory.length),
        field(8, start),
        field(4, 0x07064b50),
        field(4, 0),
        field(8, start + directory.length),
        field(4, 1),
      ])
    : new Uint8Array();
  return join([
    ...locals,
    directory,
    end64,
    field(4, 0x06054b50),
    field(4, 0),
    field(2, zip64 ? 0xffff : files.length),
    field(2, zip64 ? 0xffff : files.length),
    field(4, zip64 ? U32_MAX : directory.length),
    field(4, zip64 ? U32_MAX : start),
    field(2, comment.length),
    encode(comment),
  ]);
};
