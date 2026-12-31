// fallow-ignore-file complexity
/**
 * Arrow IPC messages for the column types a `DataFrame` holds: the
 * flatbuffer metadata of Arrow's `Schema.fbs` and `Message.fbs` (slots in
 * declaration order, a union taking two), and the body buffers of each
 * column. See https://arrow.apache.org/docs/format/Columnar.html.
 */
import type * as Column from "../../Column.ts";
import * as Bitmap from "./bitmap.ts";
import * as Fb from "./flatbuffer.ts";

/** Malformed or unsupported input; the public decoder turns it into an `ArrowError`. */
export class Malformed extends Error {}

const fail = (reason: string): never => {
  throw new Malformed(reason);
};

// Type and header ids.
const TYPE_INT = 2;
const TYPE_FLOAT = 3;
const TYPE_UTF8 = 5;
const TYPE_BOOL = 6;
const TYPE_LARGE_UTF8 = 20;
const HEADER_SCHEMA = 1;
const HEADER_DICTIONARY = 2;
const HEADER_RECORD_BATCH = 3;
const VERSION_V5 = 4;
const CONTINUATION = 0xffffffff;

const typeNames: Readonly<Record<number, string>> = {
  1: "Null",
  4: "Binary",
  7: "Decimal",
  8: "Date",
  9: "Time",
  10: "Timestamp",
  11: "Interval",
  12: "List",
  13: "Struct",
  14: "Union",
  15: "FixedSizeBinary",
  16: "FixedSizeList",
  17: "Map",
  18: "Duration",
  19: "LargeBinary",
  21: "LargeList",
  22: "RunEndEncoded",
  23: "BinaryView",
  24: "Utf8View",
  25: "ListView",
  26: "LargeListView",
};

// Writing

const scalar = (type: Fb.Scalar, value: number): Fb.Slot => ({ kind: "scalar", type, value });
const node = (value: Fb.Node): Fb.Slot => ({ kind: "node", node: value });
const tableOf = (...slots: ReadonlyArray<Fb.Slot | undefined>): Fb.Node => ({
  kind: "table",
  slots,
});

const intType = (bits: number, signed: boolean): Fb.Node =>
  tableOf(scalar("i32", bits), scalar("bool", signed ? 1 : 0));

/** The bytes of one column's buffers in the body, and its node. */
interface Encoded {
  readonly length: number;
  readonly nulls: number;
  readonly buffers: ReadonlyArray<Uint8Array>;
}

const bytesOf = (arrayBufferView: ArrayBufferView): Uint8Array =>
  new Uint8Array(arrayBufferView.buffer, arrayBufferView.byteOffset, arrayBufferView.byteLength);

const validityOf = (
  validity: Uint8Array | undefined,
  length: number,
): readonly [Uint8Array, number] =>
  validity === undefined
    ? [new Uint8Array(0), 0]
    : [validity.subarray(0, Bitmap.bytes(length)), Bitmap.countNulls(validity, length)];

const packBools = (values: Uint8Array, length: number): Uint8Array => {
  const out = Bitmap.make(length);
  for (let index = 0; index < length; index++) if (values[index] !== 0) Bitmap.set(out, index);
  return out;
};

const utf8 = (strings: ReadonlyArray<string>): Encoded => {
  const encoder = new TextEncoder();
  const parts = strings.map((text) => encoder.encode(text));
  const offsets = new Int32Array(parts.length + 1);
  parts.forEach((part, index) => {
    offsets[index + 1] = offsets[index] + part.length;
  });
  const data = new Uint8Array(offsets[parts.length]);
  parts.forEach((part, index) => data.set(part, offsets[index]));
  return { length: strings.length, nulls: 0, buffers: [new Uint8Array(0), bytesOf(offsets), data] };
};

const encodeColumn = (column: Column.Column, validity: Uint8Array | undefined): Encoded => {
  const [bits, nulls] = validityOf(validity, column.length);
  if (column._tag === "Categorical")
    return { length: column.length, nulls, buffers: [bits, bytesOf(column.codes)] };
  const values =
    column.dtype.name === "bool"
      ? packBools(bytesOf(column.values), column.length)
      : bytesOf(column.values);
  return { length: column.length, nulls, buffers: [bits, values] };
};

const fieldOf = (name: string, column: Column.Column, dictionary: number): Fb.Node => {
  if (column._tag === "Categorical") {
    return tableOf(
      node({ kind: "string", value: name }),
      scalar("bool", 1),
      scalar("u8", TYPE_UTF8),
      node(tableOf()),
      node(tableOf(scalar("i64", dictionary), node(intType(32, true)), scalar("bool", 0))),
      node({ kind: "tables", items: [] }),
    );
  }
  const { kind, size } = column.dtype;
  const [type, spec] =
    kind === "float"
      ? [TYPE_FLOAT, tableOf(scalar("i16", size === 4 ? 1 : 2))]
      : kind === "bool"
        ? [TYPE_BOOL, tableOf()]
        : [TYPE_INT, intType(size * 8, kind === "signed")];
  return tableOf(
    node({ kind: "string", value: name }),
    scalar("bool", 1),
    scalar("u8", type),
    node(spec),
    undefined,
    node({ kind: "tables", items: [] }),
  );
};

const pad8 = (count: number): number => Math.ceil(count / 8) * 8;

/** A record batch's metadata and body. */
const batch = (columns: ReadonlyArray<Encoded>, length: number): readonly [Fb.Node, Uint8Array] => {
  const buffers = columns.flatMap((column) => column.buffers);
  const total = buffers.reduce((sum, buffer) => sum + pad8(buffer.length), 0);
  const body = new Uint8Array(total);
  const spans: Array<ReadonlyArray<number>> = [];
  let at = 0;
  for (const buffer of buffers) {
    body.set(buffer, at);
    spans.push([at, buffer.length]);
    at += pad8(buffer.length);
  }
  return [
    tableOf(
      scalar("i64", length),
      node({ kind: "structs", items: columns.map((column) => [column.length, column.nulls]) }),
      node({ kind: "structs", items: spans }),
    ),
    body,
  ];
};

const envelope = (
  headerType: number,
  header: Fb.Node,
  body: Uint8Array,
): ReadonlyArray<Uint8Array> => {
  const metadata = Fb.write(
    tableOf(
      scalar("i16", VERSION_V5),
      scalar("u8", headerType),
      node(header),
      scalar("i64", body.length),
    ),
  );
  const prefix = new Uint8Array(8);
  const view = new DataView(prefix.buffer);
  view.setUint32(0, CONTINUATION, true);
  view.setInt32(4, metadata.length, true);
  return [prefix, metadata, body];
};

/** An Arrow IPC stream of one record batch, with a dictionary per categorical column. */
export const encode = (
  columns: ReadonlyArray<readonly [string, Column.Column, Uint8Array | undefined]>,
  length: number,
): Uint8Array => {
  const ids = new Map<string, number>();
  columns.forEach(([name, column]) => {
    if (column._tag === "Categorical") ids.set(name, ids.size);
  });
  const schema = tableOf(
    scalar("i16", 0),
    node({
      kind: "tables",
      items: columns.map(([name, column]) => fieldOf(name, column, ids.get(name) ?? 0)),
    }),
  );
  const parts: Array<Uint8Array> = [...envelope(HEADER_SCHEMA, schema, new Uint8Array(0))];
  columns.forEach(([name, column]) => {
    if (column._tag !== "Categorical") return;
    const values = utf8(column.categories);
    const [data, body] = batch([values], column.categories.length);
    parts.push(
      ...envelope(
        HEADER_DICTIONARY,
        tableOf(scalar("i64", ids.get(name) ?? 0), node(data), scalar("bool", 0)),
        body,
      ),
    );
  });
  const [data, body] = batch(
    columns.map(([, column, validity]) => encodeColumn(column, validity)),
    length,
  );
  parts.push(...envelope(HEADER_RECORD_BATCH, data, body));
  const end = new Uint8Array(8);
  new DataView(end.buffer).setUint32(0, CONTINUATION, true);
  parts.push(end);
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

// Reading

/** A column as the schema declares it. */
export type FieldType =
  | { readonly kind: "int"; readonly bits: number; readonly signed: boolean }
  | { readonly kind: "float"; readonly bits: 32 | 64 }
  | { readonly kind: "bool" }
  | { readonly kind: "utf8"; readonly large: boolean };

/** A schema field. */
export interface Field {
  readonly name: string;
  readonly type: FieldType;
  /** For a dictionary-encoded field: its id and index type. */
  readonly dictionary: { readonly id: number; readonly index: FieldType } | undefined;
}

/** A decoded column's storage, before it becomes a `Column`. */
export type Data =
  | {
      readonly kind: "numbers";
      readonly type: FieldType;
      readonly values: ArrayLike<number>;
      readonly validity: Uint8Array | undefined;
    }
  | { readonly kind: "strings"; readonly values: ReadonlyArray<string | undefined> };

const fieldType = (typeId: number, spec: Fb.Table | undefined, name: string): FieldType => {
  if (typeId === TYPE_INT && spec !== undefined) {
    return {
      kind: "int",
      bits: Fb.scalar(spec, 0, "i32", 0),
      signed: Fb.scalar(spec, 1, "bool", 0) === 1,
    };
  }
  if (typeId === TYPE_FLOAT && spec !== undefined) {
    const precision = Fb.scalar(spec, 0, "i16", 0);
    if (precision === 0) return fail(`${name}: half-precision floats are not supported`);
    return { kind: "float", bits: precision === 1 ? 32 : 64 };
  }
  if (typeId === TYPE_BOOL) return { kind: "bool" };
  if (typeId === TYPE_UTF8 || typeId === TYPE_LARGE_UTF8) {
    return { kind: "utf8", large: typeId === TYPE_LARGE_UTF8 };
  }
  return fail(`${name}: Arrow ${typeNames[typeId] ?? `type ${typeId}`} columns are not supported`);
};

const readField = (table: Fb.Table): Field => {
  const name = Fb.string(table, 0);
  const { length: children } = Fb.vector(table, 5);
  if (children > 0) fail(`${name}: nested columns are not supported`);
  const type = fieldType(Fb.scalar(table, 2, "u8", 0), Fb.table(table, 3), name);
  const encoding = Fb.table(table, 4);
  if (encoding === undefined) return { name, type, dictionary: undefined };
  const index = Fb.table(encoding, 1);
  return {
    name,
    type,
    dictionary: {
      id: Fb.scalar(encoding, 0, "i64", 0),
      index:
        index === undefined
          ? { kind: "int", bits: 32, signed: true }
          : fieldType(TYPE_INT, index, name),
    },
  };
};

/** The next buffer of a body each call, copied to its own aligned memory. */
type Body = () => Uint8Array;

const bodyOf = (
  bytes: Uint8Array,
  start: number,
  spans: ReadonlyArray<readonly [number, number]>,
): Body => {
  let next = 0;
  return () => {
    const span = spans[next++];
    if (span === undefined) return fail("a record batch has too few buffers");
    const [offset, length] = span;
    const from = start + offset;
    if (from + length > bytes.length) return fail("a buffer runs past the end of the input");
    // A copy, not `slice`: a Node `Buffer`'s `slice` is a view into a shared pool.
    return new Uint8Array(bytes.subarray(from, from + length));
  };
};

const numbers = (
  type: FieldType,
  raw: Uint8Array,
  length: number,
  name: string,
): ArrayLike<number> => {
  const buffer = raw.buffer;
  const need = (bytes: number) => {
    if (raw.length < bytes) fail(`${name}: the values buffer is too short`);
  };
  if (type.kind === "bool") {
    need(Bitmap.bytes(length));
    return Uint8Array.from({ length }, (_, index) => (Bitmap.get(raw, index) ? 1 : 0));
  }
  if (type.kind === "float") {
    need(length * (type.bits / 8));
    return type.bits === 32
      ? new Float32Array(buffer, 0, length)
      : new Float64Array(buffer, 0, length);
  }
  if (type.kind !== "int") return fail(`${name}: not a number column`);
  need(length * (type.bits / 8));
  if (type.bits === 8)
    return type.signed ? new Int8Array(buffer, 0, length) : new Uint8Array(buffer, 0, length);
  if (type.bits === 16)
    return type.signed ? new Int16Array(buffer, 0, length) : new Uint16Array(buffer, 0, length);
  if (type.bits === 32)
    return type.signed ? new Int32Array(buffer, 0, length) : new Uint32Array(buffer, 0, length);
  if (type.bits !== 64) return fail(`${name}: ${type.bits}-bit integers are not supported`);
  const big = type.signed
    ? new BigInt64Array(buffer, 0, length)
    : new BigUint64Array(buffer, 0, length);
  return Float64Array.from(big, (index) => {
    if (index > 9007199254740992n || index < -9007199254740992n) {
      fail(`${name}: the 64-bit integer ${index} is beyond 2^53, so not exact as a float`);
    }
    return Number(index);
  });
};

const strings = (
  large: boolean,
  validity: Uint8Array | undefined,
  offsetsRaw: Uint8Array,
  data: Uint8Array,
  length: number,
  name: string,
): Array<string | undefined> => {
  if (offsetsRaw.length < (length + 1) * (large ? 8 : 4))
    fail(`${name}: the offsets buffer is too short`);
  const offsets = large
    ? Float64Array.from(new BigInt64Array(offsetsRaw.buffer, 0, length + 1), Number)
    : new Int32Array(offsetsRaw.buffer, 0, length + 1);
  const decoder = new TextDecoder();
  return Array.from({ length }, (_, index) => {
    if (validity !== undefined && !Bitmap.get(validity, index)) return undefined;
    const from = offsets[index] ?? 0;
    const to = offsets[index + 1] ?? 0;
    if (from > to || to > data.length) fail(`${name}: a string runs past its data`);
    return decoder.decode(data.subarray(from, to));
  });
};

const readColumn = (
  field: Field,
  type: FieldType,
  body: Body,
  nodes: Fb.Table,
  nodeStart: number,
  index: number,
): Data => {
  const length = Number(nodes.view.getBigInt64(nodeStart + 16 * index, true));
  const nullCount = Number(nodes.view.getBigInt64(nodeStart + 16 * index + 8, true));
  const bits = body();
  const validity = nullCount > 0 && bits.byteLength > 0 ? bits : undefined;
  if (nullCount > 0 && validity === undefined)
    fail(`${field.name}: nulls without a validity buffer`);
  if (type.kind === "utf8") {
    const offsets = body();
    return {
      kind: "strings",
      values: strings(type.large, validity, offsets, body(), length, field.name),
    };
  }
  return {
    kind: "numbers",
    type,
    values: numbers(type, body(), length, field.name),
    validity,
  };
};

/** A decoded stream: the schema, each dictionary's values, and each batch's columns. */
export interface Decoded {
  readonly fields: ReadonlyArray<Field>;
  readonly dictionaries: ReadonlyMap<number, ReadonlyArray<string | undefined>>;
  readonly batches: ReadonlyArray<ReadonlyArray<Data>>;
}

const recordBatch = (
  bytes: Uint8Array,
  table: Fb.Table,
  bodyStart: number,
  types: ReadonlyArray<readonly [Field, FieldType]>,
): ReadonlyArray<Data> => {
  if (Fb.table(table, 3) !== undefined) fail("compressed record batches are not supported");
  const nodes = Fb.vector(table, 1);
  const buffers = Fb.vector(table, 2);
  if (nodes.length < types.length) fail("a record batch has fewer columns than its schema");
  const spans = Array.from({ length: buffers.length }, (_, index) => {
    const at = buffers.start + 16 * index;
    return [
      Number(table.view.getBigInt64(at, true)),
      Number(table.view.getBigInt64(at + 8, true)),
    ] as const;
  });
  const body = bodyOf(bytes, bodyStart, spans);
  return types.map(([field, type], index) =>
    readColumn(field, type, body, table, nodes.start, index),
  );
};

/** Every message of an Arrow IPC stream or file. */
export const decode = (bytes: Uint8Array): Decoded => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = new TextDecoder().decode(bytes.subarray(0, 6));
  let pos = magic === "ARROW1" ? 8 : 0;
  const end =
    magic === "ARROW1" && bytes.length >= 18
      ? bytes.length - 10 - view.getInt32(bytes.length - 10, true)
      : bytes.length;
  let fields: ReadonlyArray<Field> | undefined;
  const dictionaries = new Map<number, Array<string | undefined>>();
  const batches: Array<ReadonlyArray<Data>> = [];
  while (pos + 4 <= end) {
    let size = view.getInt32(pos, true);
    let meta = pos + 4;
    if (view.getUint32(pos, true) === CONTINUATION) {
      if (pos + 8 > end) break;
      size = view.getInt32(pos + 4, true);
      meta = pos + 8;
    }
    if (size === 0) break;
    if (size < 0 || meta + size > end) fail("a message runs past the end of the input");
    const message = Fb.root(view, meta);
    const headerType = Fb.scalar(message, 1, "u8", 0);
    const header = Fb.table(message, 2);
    const bodyLength = Fb.scalar(message, 3, "i64", 0);
    const bodyStart = meta + size;
    if (header === undefined) fail("a message has no header");
    else if (headerType === HEADER_SCHEMA) {
      if (Fb.scalar(header, 0, "i16", 0) !== 0) fail("big-endian data is not supported");
      const list = Fb.vector(header, 1);
      fields = Array.from({ length: list.length }, (_, index) =>
        readField(Fb.tableAt(header, list.start, index)),
      );
    } else if (headerType === HEADER_DICTIONARY) {
      const field = fields?.find(
        (candidate) => candidate.dictionary?.id === Fb.scalar(header, 0, "i64", 0),
      );
      const data = Fb.table(header, 1);
      if (field === undefined || data === undefined) fail("a dictionary belongs to no field");
      else {
        const [values] = recordBatch(bytes, data, bodyStart, [[field, field.type]]);
        if (values?.kind !== "strings")
          fail(`${field.name}: only dictionaries of strings are supported`);
        else {
          const id = field.dictionary?.id ?? 0;
          const before = Fb.scalar(header, 2, "bool", 0) === 1 ? (dictionaries.get(id) ?? []) : [];
          dictionaries.set(id, [...before, ...values.values]);
        }
      }
    } else if (headerType === HEADER_RECORD_BATCH) {
      if (fields === undefined) fail("a record batch comes before the schema");
      else
        batches.push(
          recordBatch(
            bytes,
            header,
            bodyStart,
            fields.map((field) => [field, field.dictionary?.index ?? field.type] as const),
          ),
        );
    }
    pos = bodyStart + bodyLength;
  }
  if (fields === undefined) fail("the input has no schema");
  return { fields: fields ?? [], dictionaries, batches };
};
