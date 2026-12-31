// fallow-ignore-file complexity
/**
 * Just enough FlatBuffers for Arrow's IPC metadata: a reader over tables,
 * vectors, structs and strings, and a writer that lays a tree of them out
 * front to back (each parent before its children, as forward `uoffset`s
 * need), aligning every scalar to its size.
 */

// Reading

/** A table at `pos` in `bytes`. */
export interface Table {
  readonly view: DataView;
  readonly pos: number;
}

/** The root table of a buffer starting at `offset`. */
export const root = (view: DataView, offset: number): Table => ({
  view,
  pos: offset + view.getUint32(offset, true),
});

/** The table position of a slot's field, or `-1` when absent. */
const fieldPos = (target: Table, slot: number): number => {
  const vtable = target.pos - target.view.getInt32(target.pos, true);
  const vtableSize = target.view.getUint16(vtable, true);
  const entry = 4 + 2 * slot;
  if (entry >= vtableSize) return -1;
  const offset = target.view.getUint16(vtable + entry, true);
  return offset === 0 ? -1 : target.pos + offset;
};

/** A scalar field, or its default. */
export const scalar = (
  target: Table,
  slot: number,
  type: "u8" | "i16" | "i32" | "i64" | "bool",
  fallback: number,
): number => {
  const at = fieldPos(target, slot);
  if (at < 0) return fallback;
  if (type === "u8" || type === "bool") return target.view.getUint8(at);
  if (type === "i16") return target.view.getInt16(at, true);
  if (type === "i32") return target.view.getInt32(at, true);
  return Number(target.view.getBigInt64(at, true));
};

const follow = (view: DataView, at: number): number => at + view.getUint32(at, true);

/** A table field, or `undefined`. */
export const table = (target: Table, slot: number): Table | undefined => {
  const at = fieldPos(target, slot);
  return at < 0 ? undefined : { view: target.view, pos: follow(target.view, at) };
};

/** A vector field's element start and length (length 0 when absent). */
export const vector = (
  target: Table,
  slot: number,
): { readonly start: number; readonly length: number } => {
  const at = fieldPos(target, slot);
  if (at < 0) return { start: 0, length: 0 };
  const pos = follow(target.view, at);
  return { start: pos + 4, length: target.view.getUint32(pos, true) };
};

/** Element `i` of a vector of tables. */
export const tableAt = (target: Table, start: number, index: number): Table => ({
  view: target.view,
  pos: follow(target.view, start + 4 * index),
});

/** A string field, or `""`. */
export const string = (target: Table, slot: number): string => {
  const { start, length } = vector(target, slot);
  return new TextDecoder().decode(
    new Uint8Array(target.view.buffer, target.view.byteOffset + start, length),
  );
};

// Writing

/** A scalar slot's type. */
export type Scalar = "u8" | "bool" | "i16" | "i32" | "i64";

/** A value to write. */
export type Node =
  | {
      readonly kind: "table";
      readonly slots: ReadonlyArray<Slot | undefined>;
    }
  | { readonly kind: "tables"; readonly items: ReadonlyArray<Node> }
  | {
      /** Structs of `i64` fields, as Arrow's `FieldNode` and `Buffer`. */
      readonly kind: "structs";
      readonly items: ReadonlyArray<ReadonlyArray<number>>;
    }
  | { readonly kind: "string"; readonly value: string };

/** A table field: a scalar, or another node. */
export type Slot =
  | { readonly kind: "scalar"; readonly type: Scalar; readonly value: number }
  | { readonly kind: "node"; readonly node: Node };

const sizes: Readonly<Record<Scalar, number>> = { u8: 1, bool: 1, i16: 2, i32: 4, i64: 8 };

class Writer {
  bytes = new Uint8Array(256);
  view = new DataView(this.bytes.buffer);
  pos = 0;

  reserve(count: number): void {
    if (this.pos + count <= this.bytes.length) return;
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.pos + count));
    next.set(this.bytes);
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }

  align(count: number, remainder = 0): void {
    while (this.pos % count !== remainder) {
      this.reserve(1);
      this.pos++;
    }
  }

  put(type: Scalar, at: number, value: number): void {
    if (type === "u8" || type === "bool") this.view.setUint8(at, value);
    else if (type === "i16") this.view.setInt16(at, value, true);
    else if (type === "i32") this.view.setInt32(at, value, true);
    else this.view.setBigInt64(at, BigInt(value), true);
  }

  /** Writes a node and its children, returning where it starts. */
  node(node: Node): number {
    if (node.kind === "string") {
      const utf8 = new TextEncoder().encode(node.value);
      this.align(4);
      const at = this.pos;
      this.reserve(4 + utf8.length + 1);
      this.view.setUint32(at, utf8.length, true);
      this.bytes.set(utf8, at + 4);
      this.pos += 4 + utf8.length + 1;
      return at;
    }
    if (node.kind === "structs") {
      this.align(8, 4);
      const at = this.pos;
      const width = node.items[0]?.length ?? 0;
      this.reserve(4 + node.items.length * width * 8);
      this.view.setUint32(at, node.items.length, true);
      this.pos += 4;
      for (const item of node.items) {
        for (const value of item) {
          this.put("i64", this.pos, value);
          this.pos += 8;
        }
      }
      return at;
    }
    if (node.kind === "tables") {
      this.align(4);
      const at = this.pos;
      this.reserve(4 + 4 * node.items.length);
      this.view.setUint32(at, node.items.length, true);
      this.pos += 4 + 4 * node.items.length;
      node.items.forEach((item, index) => this.patch(at + 4 + 4 * index, this.node(item)));
      return at;
    }
    return this.table(node.slots);
  }

  patch(at: number, target: number): void {
    this.view.setUint32(at, target - at, true);
  }

  table(slots: ReadonlyArray<Slot | undefined>): number {
    // Inline fields widest first, each aligned to its size after the soffset.
    const order = slots
      .map((slot, index) => ({ slot, i: index }))
      .filter((entry): entry is { slot: Slot; i: number } => entry.slot !== undefined)
      .sort((left, right) => width(right.slot) - width(left.slot));
    const offsets = Array.from({ length: slots.length }, () => 0);
    let size = 4;
    for (const { slot, i: index } of order) {
      const widthValue = width(slot);
      size = Math.ceil(size / widthValue) * widthValue;
      offsets[index] = size;
      size += widthValue;
    }
    // The vtable, then the table 8-aligned just after it.
    this.align(2);
    const vtable = this.pos;
    const vtableSize = 4 + 2 * slots.length;
    this.reserve(vtableSize + 8 + size);
    this.view.setUint16(vtable, vtableSize, true);
    this.view.setUint16(vtable + 2, size, true);
    offsets.forEach((offset, index) => this.view.setUint16(vtable + 4 + 2 * index, offset, true));
    this.pos += vtableSize;
    this.align(8);
    const at = this.pos;
    this.reserve(size);
    this.view.setInt32(at, at - vtable, true);
    this.pos += size;
    const pending: Array<readonly [number, Node]> = [];
    for (const { slot, i: index } of order) {
      if (slot.kind === "scalar") this.put(slot.type, at + offsets[index], slot.value);
      else pending.push([at + offsets[index], slot.node]);
    }
    for (const [field, child] of pending) this.patch(field, this.node(child));
    return at;
  }
}

const width = (slot: Slot): number => (slot.kind === "scalar" ? sizes[slot.type] : 4);

/** A buffer holding `root`, its root offset first, padded to 8 bytes. */
export const write = (rootNode: Node): Uint8Array => {
  const writer = new Writer();
  writer.reserve(4);
  writer.pos = 4;
  writer.patch(0, writer.node(rootNode));
  writer.align(8);
  return writer.bytes.slice(0, writer.pos);
};
