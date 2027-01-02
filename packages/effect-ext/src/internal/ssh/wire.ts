/**
 * SSH's binary encoding (RFC 4251 section 5) as two-way codecs. Reading never
 * throws: a read past the end marks the reader, and {@link decode} then
 * returns `None`.
 *
 * @internal
 */
import * as Option from "effect/Option";

const utf8 = new TextEncoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Bytes as text, or `None` when they are not UTF-8. */
export const decodeText: (bytes: Uint8Array) => Option.Option<string> = Option.liftThrowable(
  (bytes: Uint8Array) => strictUtf8.decode(bytes),
);

export const encodeText = (text: string): Uint8Array => utf8.encode(text);

export const concat = (parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const noBytes = new Uint8Array(0);

/** A cursor over a message. */
class Reader {
  readonly bytes: Uint8Array;
  offset = 0;
  failed = false;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  fail(): void {
    this.failed = true;
  }

  /** The next `size` bytes, as a view. */
  take(size: number): Uint8Array {
    const end = this.offset + size;
    if (this.failed || end > this.bytes.length) {
      this.fail();
      return noBytes;
    }
    const view = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return view;
  }
}

export interface Codec<A> {
  readonly read: (reader: Reader) => A;
  readonly write: (value: A, out: Array<Uint8Array>) => void;
}

export const uint32At = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] ?? 0) * 0x1000000 +
    (((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0))) >>>
  0;

export const uint32Bytes = (value: number): Uint8Array =>
  Uint8Array.of(value >>> 24, value >>> 16, value >>> 8, value);

const byte: Codec<number> = {
  read: (reader) => reader.take(1)[0] ?? 0,
  write: (value, out) => void out.push(Uint8Array.of(value)),
};

export const boolean: Codec<boolean> = {
  read: (reader) => byte.read(reader) !== 0,
  write: (value, out) => byte.write(value ? 1 : 0, out),
};

export const uint32: Codec<number> = {
  read: (reader) => uint32At(reader.take(4), 0),
  write: (value, out) => void out.push(uint32Bytes(value)),
};

export const string: Codec<Uint8Array> = {
  read: (reader) => reader.take(uint32.read(reader)),
  write: (value, out) => void out.push(uint32Bytes(value.length), value),
};

export const text: Codec<string> = {
  read: (reader) => {
    const decoded = decodeText(string.read(reader));
    if (Option.isNone(decoded)) reader.fail();
    return Option.getOrElse(decoded, () => "");
  },
  write: (value, out) => string.write(encodeText(value), out),
};

export const names: Codec<ReadonlyArray<string>> = {
  read: (reader) => {
    const list = text.read(reader);
    return list === "" ? [] : list.split(",");
  },
  write: (value, out) => text.write(value.join(","), out),
};

/** A fixed number of bytes with no length in front. */
export const fixed = (size: number): Codec<Uint8Array> => ({
  read: (reader) => reader.take(size),
  write: (value, out) => void out.push(value),
});

/** Whatever is left of the message. */
export const rest: Codec<Uint8Array> = {
  read: (reader) => reader.take(reader.bytes.length - reader.offset),
  write: (value, out) => void out.push(value),
};

/** An unsigned big-endian integer as an `mpint`: no leading zeros, and never negative. */
export const mpint = (value: Uint8Array): Uint8Array => {
  const first = value.findIndex((octet) => octet !== 0);
  if (first === -1) return uint32Bytes(0);
  const digits = value.subarray(first);
  const sign = (digits[0] ?? 0) >= 0x80 ? Uint8Array.of(0) : noBytes;
  return concat([uint32Bytes(sign.length + digits.length), sign, digits]);
};

type Fields = { readonly [name: string]: Codec<any> };

type Values<F extends Fields> = {
  readonly [K in keyof F]: F[K] extends Codec<infer A> ? A : never;
};

/** The given fields, in order. */
export const struct = <const F extends Fields>(fields: F): Codec<Values<F>> => {
  const entries = globalThis.Object.entries(fields);
  return {
    read: (reader) =>
      // SAFETY: each of `fields` gives the entry of its own name.
      globalThis.Object.fromEntries(
        entries.map(([name, codec]) => [name, codec.read(reader)]),
      ) as Values<F>,
    write: (value, out) => {
      for (const [name, codec] of entries) codec.write(value[name], out);
    },
  };
};

/** Decodes all of `bytes`: anything missing or left over is `None`. */
export const decode = <A>(codec: Codec<A>, bytes: Uint8Array): Option.Option<A> => {
  const reader = new Reader(bytes);
  const value = codec.read(reader);
  return reader.failed || reader.offset !== bytes.length ? Option.none() : Option.some(value);
};

export const encode = <A>(codec: Codec<A>, value: A): Uint8Array<ArrayBuffer> => {
  const out: Array<Uint8Array> = [];
  codec.write(value, out);
  return concat(out);
};
