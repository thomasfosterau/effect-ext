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
const fieldPos = (t: Table, slot: number): number => {
  const vtable = t.pos - t.view.getInt32(t.pos, true);
  const vtableSize = t.view.getUint16(vtable, true);
  const entry = 4 + 2 * slot;
  if (entry >= vtableSize) return -1;
  const offset = t.view.getUint16(vtable + entry, true);
  return offset === 0 ? -1 : t.pos + offset;
};

/** A scalar field, or its default. */
export const scalar = (
  t: Table,
  slot: number,
  type: "u8" | "i16" | "i32" | "i64" | "bool",
  fallback: number,
): number => {
  const at = fieldPos(t, slot);
  if (at < 0) return fallback;
  if (type === "u8" || type === "bool") return t.view.getUint8(at);
  if (type === "i16") return t.view.getInt16(at, true);
  if (type === "i32") return t.view.getInt32(at, true);
  return Number(t.view.getBigInt64(at, true));
};

const follow = (view: DataView, at: number): number => at + view.getUint32(at, true);

/** A table field, or `undefined`. */
export const table = (t: Table, slot: number): Table | undefined => {
  const at = fieldPos(t, slot);
  return at < 0 ? undefined : { view: t.view, pos: follow(t.view, at) };
};

/** A vector field's element start and length (length 0 when absent). */
export const vector = (
  t: Table,
  slot: number,
): { readonly start: number; readonly length: number } => {
  const at = fieldPos(t, slot);
  if (at < 0) return { start: 0, length: 0 };
  const pos = follow(t.view, at);
  return { start: pos + 4, length: t.view.getUint32(pos, true) };
};

/** Element `i` of a vector of tables. */
export const tableAt = (t: Table, start: number, i: number): Table => ({
  view: t.view,
  pos: follow(t.view, start + 4 * i),
});

/** A string field, or `""`. */
export const string = (t: Table, slot: number): string => {
  const { start, length } = vector(t, slot);
  return new TextDecoder().decode(new Uint8Array(t.view.buffer, t.view.byteOffset + start, length));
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

  reserve(n: number): void {
    if (this.pos + n <= this.bytes.length) return;
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.pos + n));
    next.set(this.bytes);
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }

  align(n: number, remainder = 0): void {
    while (this.pos % n !== remainder) {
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
  node(n: Node): number {
    if (n.kind === "string") {
      const utf8 = new TextEncoder().encode(n.value);
      this.align(4);
      const at = this.pos;
      this.reserve(4 + utf8.length + 1);
      this.view.setUint32(at, utf8.length, true);
      this.bytes.set(utf8, at + 4);
      this.pos += 4 + utf8.length + 1;
      return at;
    }
    if (n.kind === "structs") {
      this.align(8, 4);
      const at = this.pos;
      const width = n.items[0]?.length ?? 0;
      this.reserve(4 + n.items.length * width * 8);
      this.view.setUint32(at, n.items.length, true);
      this.pos += 4;
      for (const item of n.items) {
        for (const value of item) {
          this.put("i64", this.pos, value);
          this.pos += 8;
        }
      }
      return at;
    }
    if (n.kind === "tables") {
      this.align(4);
      const at = this.pos;
      this.reserve(4 + 4 * n.items.length);
      this.view.setUint32(at, n.items.length, true);
      this.pos += 4 + 4 * n.items.length;
      n.items.forEach((item, i) => this.patch(at + 4 + 4 * i, this.node(item)));
      return at;
    }
    return this.table(n.slots);
  }

  patch(at: number, target: number): void {
    this.view.setUint32(at, target - at, true);
  }

  table(slots: ReadonlyArray<Slot | undefined>): number {
    // Inline fields widest first, each aligned to its size after the soffset.
    const order = slots
      .map((slot, i) => ({ slot, i }))
      .filter((e): e is { slot: Slot; i: number } => e.slot !== undefined)
      .sort((a, b) => width(b.slot) - width(a.slot));
    const offsets = Array.from({ length: slots.length }, () => 0);
    let size = 4;
    for (const { slot, i } of order) {
      const w = width(slot);
      size = Math.ceil(size / w) * w;
      offsets[i] = size;
      size += w;
    }
    // The vtable, then the table 8-aligned just after it.
    this.align(2);
    const vtable = this.pos;
    const vtableSize = 4 + 2 * slots.length;
    this.reserve(vtableSize + 8 + size);
    this.view.setUint16(vtable, vtableSize, true);
    this.view.setUint16(vtable + 2, size, true);
    offsets.forEach((o, i) => this.view.setUint16(vtable + 4 + 2 * i, o, true));
    this.pos += vtableSize;
    this.align(8);
    const at = this.pos;
    this.reserve(size);
    this.view.setInt32(at, at - vtable, true);
    this.pos += size;
    const pending: Array<readonly [number, Node]> = [];
    for (const { slot, i } of order) {
      if (slot.kind === "scalar") this.put(slot.type, at + offsets[i], slot.value);
      else pending.push([at + offsets[i], slot.node]);
    }
    for (const [field, child] of pending) this.patch(field, this.node(child));
    return at;
  }
}

const width = (slot: Slot): number => (slot.kind === "scalar" ? sizes[slot.type] : 4);

/** A buffer holding `root`, its root offset first, padded to 8 bytes. */
export const write = (rootNode: Node): Uint8Array => {
  const w = new Writer();
  w.reserve(4);
  w.pos = 4;
  w.patch(0, w.node(rootNode));
  w.align(8);
  return w.bytes.slice(0, w.pos);
};
