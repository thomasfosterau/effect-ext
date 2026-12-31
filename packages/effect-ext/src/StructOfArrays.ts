/**
 * A growable struct-of-arrays container backed by `ArrayBuffer` memory.
 *
 * Where a `Vec` of structs stores each record contiguously
 * (`x y z x y z …`), a `StructOfArrays` stores each field in its own column
 * (`x x … y y … z z …`). Columns of primitive fields can be viewed directly
 * as typed arrays, which makes per-field loops cache-friendly and easy to
 * hand to WebGL, WebGPU, WASM or workers.
 *
 * All columns live in a single block from the current
 * {@link Allocator.Allocator}, ordered by decreasing alignment so no padding
 * is needed between them.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const program = Effect.gen(function* () {
 *   const particles = yield* StructOfArrays.make({ x: Layout.f32, y: Layout.f32, id: Layout.u32 })
 *   yield* StructOfArrays.push(particles, { x: 1, y: 2, id: 0 })
 *   yield* StructOfArrays.push(particles, { x: 3, y: 4, id: 1 })
 *   const xs: Float32Array = StructOfArrays.column(particles, "x") // [1, 3]
 * })
 * ```
 *
 * @since 0.1.0
 */
import * as Panic from "./Panic.ts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { format } from "effect/Formatter";
import { dual } from "effect/Function";
import { NodeInspectSymbol } from "effect/Inspectable";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { pipeArguments, type Pipeable } from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import * as Allocator from "./Allocator.ts";
import { indexed } from "./internal/iterator.ts";
import * as Kernel from "./internal/record.ts";
import * as Layout from "./Layout.ts";

/**
 * @since 0.1.0
 * @category type ids
 */
export const TypeId = "~effect-ext/StructOfArrays" as const;

/**
 * @since 0.1.0
 * @category type ids
 */
export type TypeId = typeof TypeId;

/**
 * @since 0.1.0
 * @category models
 */
export interface StructOfArrays<F extends Layout.Fields>
  extends Iterable<Layout.StructType<F>>, Pipeable {
  readonly [TypeId]: TypeId;
  /** The field layouts. */
  readonly fields: F;
  /** The allocator that owns this container's memory. */
  readonly allocator: Allocator.Allocator;
  /** The number of records. */
  readonly length: number;
  /** The number of records that fit without reallocating. */
  readonly capacity: number;
  toJSON(): { readonly _id: "StructOfArrays"; readonly values: Array<Layout.StructType<F>> };
  toString(): string;
}

/**
 * The keys of fields with primitive layouts (those that can be viewed as a
 * typed array column).
 *
 * @since 0.1.0
 * @category type-level
 */
export type PrimitiveKeys<F extends Layout.Fields> = {
  [K in keyof F]: F[K] extends Layout.AnyPrimitive ? K : never;
}[keyof F] &
  string;

/**
 * The value type of any field in `F`.
 *
 * @since 0.1.0
 * @category type-level
 */
export type FieldValue<F extends Layout.Fields> = Layout.Type<F[keyof F & string]>;

const MIN_CAPACITY = 4;

const emptyView = new DataView(new ArrayBuffer(0));

interface Column extends Kernel.Slot {
  readonly size: number;
  /** Byte offset of the column inside the block, for the current capacity. */
  offset: number;
}

/** Columns with the largest alignment first, so no padding is needed between them. */
const ColumnOrder: Order.Order<Column> = Order.flip(
  Order.mapInput(Order.Number, (column: Column) => column.layout.align),
);

/** The start of each column when the block holds `capacity` records. */
const columnOffsets = (columns: ReadonlyArray<Column>, capacity: number): Array<number> => {
  let offset = 0;
  return columns.map((column) => {
    const start = offset;
    offset += column.size * capacity;
    return start;
  });
};

class StructOfArraysImpl<F extends Layout.Fields> implements StructOfArrays<F> {
  readonly [TypeId] = TypeId;
  readonly columns: ReadonlyArray<Column>;
  readonly byKey: Record<string, Column>;
  /** The columns in the fields' key order, which a read record keeps. */
  readonly keyOrder: ReadonlyArray<Column>;
  readonly keys: ReadonlyArray<string>;
  readonly recordSize: number;
  readonly align: number;
  block: Option.Option<Allocator.Block> = Option.none();
  view: DataView = emptyView;
  cap = 0;
  len = 0;
  readonly fields: F;
  readonly allocator: Allocator.Allocator;

  constructor(fields: F, allocator: Allocator.Allocator) {
    this.fields = fields;
    this.allocator = allocator;
    this.keys = Record.keys(fields);
    this.columns = Array.sort(
      this.keys.map((key): Column => ({
        key,
        layout: fields[key],
        size: fields[key].size,
        stride: fields[key].size,
        offset: 0,
      })),
      ColumnOrder,
    );
    this.byKey = Record.fromEntries(this.columns.map((column) => [column.key, column]));
    this.keyOrder = this.keys.map((key) => this.byKey[key]);
    this.recordSize = this.columns.reduce((total, column) => total + column.size, 0);
    this.align = this.columns.reduce((total, column) => Math.max(total, column.layout.align), 1);
  }

  get length(): number {
    return this.len;
  }

  get capacity(): number {
    return this.cap;
  }

  bytes(): Uint8Array {
    return Option.isSome(this.block) ? Allocator.bytes(this.block.value) : new Uint8Array(0);
  }

  resize(capacity: number): Result.Result<void, Allocator.AllocationError> {
    const columns = this.columns;
    const next = columnOffsets(columns, capacity);
    const size = capacity * this.recordSize;
    const moveColumns = (bytes: Uint8Array, order: ReadonlyArray<number>) =>
      order.forEach((index) =>
        bytes.copyWithin(
          next[index],
          columns[index].offset,
          columns[index].offset + this.len * columns[index].size,
        ),
      );
    const ascending = columns.map((_, index) => index);
    const result = Option.match(this.block, {
      onNone: () => this.allocator.allocate(size, this.align),
      onSome: (block) => {
        if (capacity > this.cap) {
          // Grow, then move columns towards the end of the block, last first, so
          // nothing is overwritten before it has been moved.
          return Result.map(this.allocator.reallocate(block, size, this.align), (grown) => {
            moveColumns(Allocator.bytes(grown), ascending.toReversed());
            return grown;
          });
        }
        // Shrink: move columns towards the start, first first, then reallocate.
        moveColumns(Allocator.bytes(block), ascending);
        return this.allocator.reallocate(block, size, this.align);
      },
    });
    if (Result.isFailure(result)) return Result.fail(result.failure);
    columns.forEach((column, index) => {
      column.offset = next[index];
    });
    this.block = Option.some(result.success);
    this.cap = capacity;
    this.view = Allocator.dataView(result.success);
    return Result.void;
  }

  reserve(additional: number): Result.Result<void, Allocator.AllocationError> {
    const required = this.len + additional;
    if (required <= this.cap) return Result.void;
    return this.resize(Math.max(required, this.cap * 2, MIN_CAPACITY));
  }

  pushUnsafe(value: Layout.StructType<F>): void {
    if (this.len >= this.cap) {
      throw new Panic.CapacityError({
        type: "StructOfArrays",
        length: this.cap + 1,
        capacity: this.cap,
      });
    }
    Kernel.write(this.view, this.columns, 0, this.len, value);
    this.len++;
  }

  readField(column: Column, index: number): FieldValue<F> {
    return column.layout.read(this.view, column.offset + index * column.size);
  }

  writeField(column: Column, index: number, value: FieldValue<F>): void {
    column.layout.write(this.view, column.offset + index * column.size, value);
  }

  read(index: number): Layout.StructType<F> {
    return Kernel.read(this.view, this.keyOrder, 0, index);
  }

  write(index: number, value: Layout.StructType<F>): void {
    Kernel.write(this.view, this.columns, 0, index, value);
  }

  move(to: number, from: number): void {
    const bytes = this.bytes();
    this.columns.forEach((column) => {
      const src = column.offset + from * column.size;
      bytes.copyWithin(column.offset + to * column.size, src, src + column.size);
    });
  }

  [Symbol.iterator](): Iterator<Layout.StructType<F>> {
    return indexed(
      () => this.len,
      (index) => this.read(index),
    );
  }

  pipe() {
    return pipeArguments(this, arguments);
  }

  toJSON() {
    return { _id: "StructOfArrays" as const, values: globalThis.Array.from(this) };
  }

  toString() {
    return format(this.toJSON());
  }

  [NodeInspectSymbol]() {
    return this.toJSON();
  }
}

const impl = <F extends Layout.Fields>(self: StructOfArrays<F>): StructOfArraysImpl<F> => {
  if (self instanceof StructOfArraysImpl) return self;
  throw new Panic.InvalidArgumentError({
    operation: "StructOfArrays",
    reason: "expected a StructOfArrays created by this module",
  });
};

const isStructLayout = <F extends Layout.Fields>(
  input: F | Layout.Struct<F>,
): input is Layout.Struct<F> => Layout.isStruct(input);

const fieldsOf = <F extends Layout.Fields>(input: F | Layout.Struct<F>): F =>
  isStructLayout(input) ? input.fields : input;

const isIndex = (self: StructOfArraysImpl<any>, index: number) =>
  Number.isSafeInteger(index) && index >= 0 && index < self.len;

/** A typed array over `length` slots of a primitive column, from slot `start`. */
const primitiveView = (
  structOfArraysImpl: StructOfArraysImpl<any>,
  key: string,
  start: number,
  length: number,
) => {
  const col = structOfArraysImpl.byKey[key];
  const layout = col.layout;
  if (!Layout.isPrimitive(layout)) {
    throw new Panic.InvalidArgumentError({
      operation: "StructOfArrays",
      reason: `field "${key}" is not a primitive layout`,
    });
  }
  return Option.match(structOfArraysImpl.block, {
    onNone: () => new layout.TypedArray(new ArrayBuffer(0), 0, 0),
    onSome: (block) =>
      new layout.TypedArray(block.buffer, block.byteOffset + col.offset + start * col.size, length),
  });
};

const checkIndex = (self: StructOfArraysImpl<any>, index: number) => {
  if (!isIndex(self, index)) {
    throw new Panic.IndexOutOfBoundsError({ type: "StructOfArrays", index, length: self.len });
  }
};

/**
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields))
 * console.log(StructOfArrays.isStructOfArrays(soa), StructOfArrays.isStructOfArrays({}))
 * // → true false
 * ```
 *
 * @since 0.1.0
 * @category guards
 */
export const isStructOfArrays = (input: unknown): input is StructOfArrays<Layout.Fields> =>
  Predicate.hasProperty(input, TypeId);

/**
 * Creates an empty container using the current allocator. Accepts either a
 * record of field layouts or a {@link Layout.Struct} (whose fields are used;
 * its offsets and padding are irrelevant here).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const Point = Layout.struct({ x: Layout.f64, y: Layout.f64 })
 * const soa = Effect.runSync(StructOfArrays.make(Point, { capacity: 8 }))
 * console.log(StructOfArrays.length(soa), StructOfArrays.capacity(soa))
 * // → 0 8
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const make = <F extends Layout.Fields>(
  fields: F | Layout.Struct<F>,
  options?: { readonly capacity?: number },
): Effect.Effect<StructOfArrays<F>, Allocator.AllocationError> =>
  Effect.flatMap(Effect.service(Allocator.Allocator), (allocator) =>
    Effect.suspend(() => {
      const self = new StructOfArraysImpl<F>(fieldsOf(fields), allocator);
      const capacity = options?.capacity ?? 0;
      if (capacity > 0) {
        const result = self.resize(capacity);
        if (Result.isFailure(result)) return Effect.fail(result.failure);
      }
      return Effect.succeed(self);
    }),
  );

/**
 * Like {@link make}, but frees the container when the surrounding scope
 * closes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const program = Effect.scoped(
 *   Effect.gen(function* () {
 *     const soa = yield* StructOfArrays.makeScoped(fields)
 *     yield* StructOfArrays.push(soa, { x: 1.5, id: 7 })
 *     return StructOfArrays.toArray(soa)
 *   })
 * )
 * console.log(Effect.runSync(program))
 * // → [ { x: 1.5, id: 7 } ]
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const makeScoped = <F extends Layout.Fields>(
  fields: F | Layout.Struct<F>,
  options?: { readonly capacity?: number },
): Effect.Effect<StructOfArrays<F>, Allocator.AllocationError, Scope.Scope> =>
  Effect.acquireRelease(make(fields, options), free);

/**
 * Creates a container holding the records of an iterable.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.column(soa, "id"))
 * // → Uint32Array(3) [ 0, 1, 2 ]
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const fromIterable = <F extends Layout.Fields>(
  fields: F | Layout.Struct<F>,
  records: Iterable<Layout.StructType<F>>,
): Effect.Effect<StructOfArrays<F>, Allocator.AllocationError> =>
  Effect.tap(
    make(fields, { capacity: globalThis.Array.isArray(records) ? records.length : 0 }),
    (self) => extend(self, records),
  );

/**
 * Releases the container's memory. It is left empty with zero capacity and
 * can still be used afterwards.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * Effect.runSync(StructOfArrays.free(soa))
 * console.log(StructOfArrays.length(soa), StructOfArrays.capacity(soa))
 * // → 0 0
 * ```
 *
 * @since 0.1.0
 * @category destructors
 */
export const free = <F extends Layout.Fields>(self: StructOfArrays<F>): Effect.Effect<void> =>
  Effect.sync(() => {
    const structOfArraysImpl = impl(self);
    if (Option.isSome(structOfArraysImpl.block)) {
      structOfArraysImpl.allocator.deallocate(structOfArraysImpl.block.value);
      structOfArraysImpl.block = Option.none();
      structOfArraysImpl.view = emptyView;
    }
    structOfArraysImpl.columns.forEach((column) => {
      column.offset = 0;
    });
    structOfArraysImpl.cap = 0;
    structOfArraysImpl.len = 0;
  });

/**
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.length(soa))
 * // → 3
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const length = <F extends Layout.Fields>(self: StructOfArrays<F>): number => impl(self).len;

/**
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields))
 * console.log(StructOfArrays.capacity(soa))
 * Effect.runSync(StructOfArrays.push(soa, { x: 1, id: 0 }))
 * console.log(StructOfArrays.capacity(soa))
 * // → 0
 * // → 4
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const capacity = <F extends Layout.Fields>(self: StructOfArrays<F>): number =>
  impl(self).cap;

/**
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields))
 * console.log(StructOfArrays.isEmpty(soa))
 * Effect.runSync(StructOfArrays.push(soa, { x: 1, id: 0 }))
 * console.log(StructOfArrays.isEmpty(soa))
 * // → true
 * // → false
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const isEmpty = <F extends Layout.Fields>(self: StructOfArrays<F>): boolean =>
  impl(self).len === 0;

/**
 * Reads the record at `index` into a plain object.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.get(soa, 1))
 * // → { _id: 'Option', _tag: 'Some', value: { x: 2.5, id: 1 } }
 * console.log(StructOfArrays.get(soa, 3))
 * // → { _id: 'Option', _tag: 'None' }
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const get: {
  (
    index: number,
  ): <F extends Layout.Fields>(self: StructOfArrays<F>) => Option.Option<Layout.StructType<F>>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    index: number,
  ): Option.Option<Layout.StructType<F>>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, index: number) => {
  const structOfArraysImpl = impl(self);
  return isIndex(structOfArraysImpl, index)
    ? Option.some(structOfArraysImpl.read(index))
    : Option.none();
});

/**
 * Reads the record at `index`, throwing a `Panic.IndexOutOfBoundsError` if it
 * is out of bounds.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.getUnsafe(soa, 2))
 * // → { x: 4, id: 2 }
 * ```
 *
 * @since 0.1.0
 * @category unsafe
 */
export const getUnsafe: {
  (index: number): <F extends Layout.Fields>(self: StructOfArrays<F>) => Layout.StructType<F>;
  <F extends Layout.Fields>(self: StructOfArrays<F>, index: number): Layout.StructType<F>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, index: number) => {
  const structOfArraysImpl = impl(self);
  checkIndex(structOfArraysImpl, index);
  return structOfArraysImpl.read(index);
});

/**
 * Overwrites the record at `index`. Returns `false` (and does nothing) if
 * `index` is out of bounds.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.set(soa, 0, { x: 9, id: 9 }), StructOfArrays.set(soa, 3, { x: 9, id: 9 }))
 * console.log(StructOfArrays.getUnsafe(soa, 0))
 * // → true false
 * // → { x: 9, id: 9 }
 * ```
 *
 * @since 0.1.0
 * @category setters
 */
export const set: {
  <F extends Layout.Fields>(
    index: number,
    value: Layout.StructType<F>,
  ): (self: StructOfArrays<F>) => boolean;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    index: number,
    value: Layout.StructType<F>,
  ): boolean;
} = dual(
  3,
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    index: number,
    value: Layout.StructType<F>,
  ) => {
    const structOfArraysImpl = impl(self);
    if (!isIndex(structOfArraysImpl, index)) return false;
    structOfArraysImpl.write(index, value);
    return true;
  },
);

/**
 * Reads a single field of the record at `index`, throwing a
 * `Panic.IndexOutOfBoundsError` if the index is out of bounds.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.getField(soa, 1, "x"))
 * // → 2.5
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const getField: {
  <F extends Layout.Fields, K extends keyof F & string>(
    index: number,
    key: K,
  ): (self: StructOfArrays<F>) => Layout.Type<F[K]>;
  <F extends Layout.Fields, K extends keyof F & string>(
    self: StructOfArrays<F>,
    index: number,
    key: K,
  ): Layout.Type<F[K]>;
} = dual(
  3,
  <F extends Layout.Fields>(self: StructOfArrays<F>, index: number, key: keyof F & string) => {
    const structOfArraysImpl = impl(self);
    checkIndex(structOfArraysImpl, index);
    return structOfArraysImpl.readField(structOfArraysImpl.byKey[key], index);
  },
);

/**
 * Writes a single field of the record at `index`, throwing a
 * `Panic.IndexOutOfBoundsError` if the index is out of bounds.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * StructOfArrays.setField(soa, 1, "id", 42)
 * console.log(StructOfArrays.getUnsafe(soa, 1))
 * // → { x: 2.5, id: 42 }
 * ```
 *
 * @since 0.1.0
 * @category setters
 */
export const setField: {
  <F extends Layout.Fields, K extends keyof F & string>(
    index: number,
    key: K,
    value: Layout.Type<F[K]>,
  ): (self: StructOfArrays<F>) => void;
  <F extends Layout.Fields, K extends keyof F & string>(
    self: StructOfArrays<F>,
    index: number,
    key: K,
    value: Layout.Type<F[K]>,
  ): void;
} = dual(
  4,
  <F extends Layout.Fields, K extends keyof F & string>(
    self: StructOfArrays<F>,
    index: number,
    key: K,
    value: Layout.Type<F[K]>,
  ) => {
    const structOfArraysImpl = impl(self);
    checkIndex(structOfArraysImpl, index);
    structOfArraysImpl.writeField(structOfArraysImpl.byKey[key], index, value);
  },
);

/**
 * Views a primitive column as a typed array of `length` elements (a view, not
 * a copy). Invalidated when the container reallocates.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * const xs: Float32Array = StructOfArrays.column(soa, "x")
 * xs[0] = 0.5
 * console.log(xs, StructOfArrays.getField(soa, 0, "x"))
 * // → Float32Array(3) [ 0.5, 2.5, 4 ] 0.5
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const column: {
  <F extends Layout.Fields, K extends PrimitiveKeys<F>>(
    key: K,
  ): (self: StructOfArrays<F>) => Layout.TypedArrayOf<F[K]>;
  <F extends Layout.Fields, K extends PrimitiveKeys<F>>(
    self: StructOfArrays<F>,
    key: K,
  ): Layout.TypedArrayOf<F[K]>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, key: PrimitiveKeys<F>) => {
  const structOfArraysImpl = impl(self);
  return primitiveView(structOfArraysImpl, key, 0, structOfArraysImpl.len);
});

/**
 * Views the spare capacity of a primitive column, the slots from the length
 * up to the capacity, as a typed array: Rust's `Vec::spare_capacity_mut`,
 * one column at a time. Fill every column's spare view, then
 * {@link setLenUnsafe} to make the written records part of the container. A
 * view, invalidated when the container reallocates; empty when it is full.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { kind: Layout.u8, end: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields, { capacity: 3 }))
 * const kind: Uint8Array = StructOfArrays.spareColumn(soa, "kind")
 * const end: Uint32Array = StructOfArrays.spareColumn(soa, "end")
 * for (let i = 0; i < 3; i++) {
 *   kind[i] = i % 2
 *   end[i] = (i + 1) * 10
 * }
 * StructOfArrays.setLenUnsafe(soa, 3)
 * console.log(StructOfArrays.getUnsafe(soa, 2))
 * // → { kind: 0, end: 30 }
 * ```
 *
 * @since 0.4.0
 * @category getters
 */
export const spareColumn: {
  <F extends Layout.Fields, K extends PrimitiveKeys<F>>(
    key: K,
  ): (self: StructOfArrays<F>) => Layout.TypedArrayOf<F[K]>;
  <F extends Layout.Fields, K extends PrimitiveKeys<F>>(
    self: StructOfArrays<F>,
    key: K,
  ): Layout.TypedArrayOf<F[K]>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, key: PrimitiveKeys<F>) => {
  const structOfArraysImpl = impl(self);
  return primitiveView(
    structOfArraysImpl,
    key,
    structOfArraysImpl.len,
    structOfArraysImpl.cap - structOfArraysImpl.len,
  );
});

/**
 * Iterates over the values of a single field (of any layout).
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { pos: Layout.array(Layout.u8, 2), id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { pos: [1, 2], id: 0 },
 *     { pos: [3, 4], id: 1 },
 *   ])
 * )
 * console.log(Array.from(StructOfArrays.values(soa, "pos")))
 * // → [ [ 1, 2 ], [ 3, 4 ] ]
 * ```
 *
 * @since 0.1.0
 * @category getters
 */
export const values: {
  <F extends Layout.Fields, K extends keyof F & string>(
    key: K,
  ): (self: StructOfArrays<F>) => IterableIterator<Layout.Type<F[K]>>;
  <F extends Layout.Fields, K extends keyof F & string>(
    self: StructOfArrays<F>,
    key: K,
  ): IterableIterator<Layout.Type<F[K]>>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, key: keyof F & string) => {
  const structOfArraysImpl = impl(self);
  const col = structOfArraysImpl.byKey[key];
  return indexed(
    () => structOfArraysImpl.len,
    (index) => structOfArraysImpl.readField(col, index),
  );
});

/**
 * Reserves capacity for at least `additional` more records.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * Effect.runSync(StructOfArrays.reserve(soa, 10))
 * console.log(StructOfArrays.capacity(soa) >= 13)
 * // → true
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const reserve: {
  (
    additional: number,
  ): <F extends Layout.Fields>(
    self: StructOfArrays<F>,
  ) => Effect.Effect<void, Allocator.AllocationError>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    additional: number,
  ): Effect.Effect<void, Allocator.AllocationError>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, additional: number) =>
  Effect.suspend(() => Effect.fromResult(impl(self).reserve(additional))),
);

/**
 * Reserves capacity for at least `additional` more records, synchronously:
 * {@link reserve} without the `Effect`. On failure the container is
 * unchanged.
 *
 * Use it before {@link pushUnsafe} or {@link spareColumn} in a loop that
 * cannot run an `Effect` per record.
 *
 * @example
 * ```ts
 * import { Effect, Result } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, y: Layout.f32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields))
 * const reserved = StructOfArrays.reserveResult(soa, 100)
 * console.log(Result.isSuccess(reserved), StructOfArrays.capacity(soa))
 * // → true 100
 *
 * const arena = Allocator.makeArenaUnsafe(16)
 * const small = Effect.runSync(StructOfArrays.make(fields).pipe(Allocator.withAllocator(arena)))
 * console.log(Result.isFailure(StructOfArrays.reserveResult(small, 100)))
 * // → true
 * ```
 *
 * @since 0.4.0
 * @category mutations
 */
export const reserveResult: {
  (
    additional: number,
  ): <F extends Layout.Fields>(
    self: StructOfArrays<F>,
  ) => Result.Result<void, Allocator.AllocationError>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    additional: number,
  ): Result.Result<void, Allocator.AllocationError>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, additional: number) =>
  impl(self).reserve(additional),
);

/**
 * Shrinks the capacity to match the length.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields, { capacity: 10 }))
 * Effect.runSync(StructOfArrays.push(soa, { x: 1, id: 0 }))
 * Effect.runSync(StructOfArrays.shrinkToFit(soa))
 * console.log(StructOfArrays.capacity(soa), StructOfArrays.toArray(soa))
 * // → 1 [ { x: 1, id: 0 } ]
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const shrinkToFit = <F extends Layout.Fields>(
  self: StructOfArrays<F>,
): Effect.Effect<void, Allocator.AllocationError> =>
  Effect.suspend(() => {
    const structOfArraysImpl = impl(self);
    if (
      Option.isNone(structOfArraysImpl.block) ||
      structOfArraysImpl.len === structOfArraysImpl.cap
    )
      return Effect.void;
    if (structOfArraysImpl.len === 0) return free(self);
    return Effect.fromResult(structOfArraysImpl.resize(structOfArraysImpl.len));
  });

/**
 * Appends a record.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields))
 * Effect.runSync(StructOfArrays.push(soa, { x: 1, id: 0 }))
 * Effect.runSync(soa.pipe(StructOfArrays.push({ x: 2, id: 1 })))
 * console.log(StructOfArrays.toArray(soa))
 * // → [ { x: 1, id: 0 }, { x: 2, id: 1 } ]
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const push: {
  <F extends Layout.Fields>(
    value: Layout.StructType<F>,
  ): (self: StructOfArrays<F>) => Effect.Effect<void, Allocator.AllocationError>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    value: Layout.StructType<F>,
  ): Effect.Effect<void, Allocator.AllocationError>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, value: Layout.StructType<F>) =>
  Effect.suspend(() => {
    const structOfArraysImpl = impl(self);
    const result = structOfArraysImpl.reserve(1);
    if (Result.isFailure(result)) return Effect.fail(result.failure);
    structOfArraysImpl.write(structOfArraysImpl.len++, value);
    return Effect.void;
  }),
);

/**
 * Appends a record, synchronously: {@link push} without the `Effect`. Grows
 * the container as `push` does and returns the `AllocationError` if that
 * fails, leaving the container unchanged.
 *
 * @example
 * ```ts
 * import { Effect, Result } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const soa = Effect.runSync(StructOfArrays.make({ id: Layout.u32, score: Layout.f64 }))
 * for (let id = 0; id < 3; id++) {
 *   if (Result.isFailure(StructOfArrays.pushResult(soa, { id, score: id / 2 }))) break
 * }
 * console.log(StructOfArrays.column(soa, "score"))
 * // → Float64Array(3) [ 0, 0.5, 1 ]
 * ```
 *
 * @since 0.4.0
 * @category mutations
 */
export const pushResult: {
  <F extends Layout.Fields>(
    value: Layout.StructType<F>,
  ): (self: StructOfArrays<F>) => Result.Result<void, Allocator.AllocationError>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    value: Layout.StructType<F>,
  ): Result.Result<void, Allocator.AllocationError>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, value: Layout.StructType<F>) => {
  const structOfArraysImpl = impl(self);
  if (structOfArraysImpl.len >= structOfArraysImpl.cap) {
    const result = structOfArraysImpl.reserve(1);
    if (Result.isFailure(result)) return result;
  }
  structOfArraysImpl.pushUnsafe(value);
  return Result.void;
});

/**
 * Appends a record into capacity already reserved, never allocating: the
 * fastest append, for a loop that has called {@link reserveResult} (or
 * {@link reserve}) first. A full container is a defect: it throws a
 * `Panic.CapacityError`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { start: Layout.u32, end: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields, { capacity: 2 }))
 * StructOfArrays.pushUnsafe(soa, { start: 0, end: 4 })
 * StructOfArrays.pushUnsafe(soa, { start: 5, end: 9 })
 * console.log(StructOfArrays.column(soa, "end"))
 * // → Uint32Array(2) [ 4, 9 ]
 * ```
 *
 * @since 0.4.0
 * @category unsafe
 */
export const pushUnsafe: {
  <F extends Layout.Fields>(value: Layout.StructType<F>): (self: StructOfArrays<F>) => void;
  <F extends Layout.Fields>(self: StructOfArrays<F>, value: Layout.StructType<F>): void;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, value: Layout.StructType<F>) => {
  impl(self).pushUnsafe(value);
});

/**
 * Sets the number of records, like Rust's `Vec::set_len`. Growing it exposes
 * the records between the old and new length as whatever each column's
 * memory holds, so fill every column first, through {@link spareColumn}
 * ({@link setField} checks the length, so it cannot). Fill and set the length
 * with no reallocation in between, since growing moves only the records
 * within the length. A length that is not an integer in `[0, capacity]` is a
 * defect: it throws a `Panic.CapacityError`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.i32, y: Layout.i32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields, { capacity: 2 }))
 * StructOfArrays.spareColumn(soa, "x").set([1, 3])
 * StructOfArrays.spareColumn(soa, "y").set([2, 4])
 * StructOfArrays.setLenUnsafe(soa, 2)
 * console.log(StructOfArrays.toArray(soa))
 * // → [ { x: 1, y: 2 }, { x: 3, y: 4 } ]
 * ```
 *
 * @since 0.4.0
 * @category unsafe
 */
export const setLenUnsafe: {
  (length: number): <F extends Layout.Fields>(self: StructOfArrays<F>) => void;
  <F extends Layout.Fields>(self: StructOfArrays<F>, length: number): void;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, newLength: number) => {
  const structOfArraysImpl = impl(self);
  if (!Number.isSafeInteger(newLength) || newLength < 0 || newLength > structOfArraysImpl.cap) {
    throw new Panic.CapacityError({
      type: "StructOfArrays",
      length: newLength,
      capacity: structOfArraysImpl.cap,
    });
  }
  structOfArraysImpl.len = newLength;
});

/**
 * Appends every record of an iterable. Capacity for all of them is reserved
 * up front, so either every record is appended or, on allocation failure,
 * none are.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(StructOfArrays.make(fields))
 * Effect.runSync(
 *   StructOfArrays.extend(soa, [
 *     { x: 1, id: 0 },
 *     { x: 2, id: 1 },
 *   ])
 * )
 * console.log(StructOfArrays.column(soa, "x"))
 * // → Float32Array(2) [ 1, 2 ]
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const extend: {
  <F extends Layout.Fields>(
    records: Iterable<Layout.StructType<F>>,
  ): (self: StructOfArrays<F>) => Effect.Effect<void, Allocator.AllocationError>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    records: Iterable<Layout.StructType<F>>,
  ): Effect.Effect<void, Allocator.AllocationError>;
} = dual(
  2,
  <F extends Layout.Fields>(self: StructOfArrays<F>, records: Iterable<Layout.StructType<F>>) =>
    Effect.suspend(() => {
      const structOfArraysImpl = impl(self);
      const items = Array.fromIterable(records);
      const result = structOfArraysImpl.reserve(items.length);
      if (Result.isFailure(result)) return Effect.fail(result.failure);
      items.forEach((value) => structOfArraysImpl.write(structOfArraysImpl.len++, value));
      return Effect.void;
    }),
);

/**
 * Removes and returns the last record.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.pop(soa))
 * console.log(StructOfArrays.length(soa))
 * // → { _id: 'Option', _tag: 'Some', value: { x: 4, id: 2 } }
 * // → 2
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const pop = <F extends Layout.Fields>(
  self: StructOfArrays<F>,
): Option.Option<Layout.StructType<F>> => {
  const structOfArraysImpl = impl(self);
  if (structOfArraysImpl.len === 0) return Option.none();
  return Option.some(structOfArraysImpl.read(--structOfArraysImpl.len));
};

/**
 * Removes and returns the record at `index`, replacing it with the last
 * record. O(1), but does not preserve ordering.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.swapRemove(soa, 0))
 * console.log(StructOfArrays.column(soa, "id"))
 * // → { _id: 'Option', _tag: 'Some', value: { x: 1, id: 0 } }
 * // → Uint32Array(2) [ 2, 1 ]
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const swapRemove: {
  (
    index: number,
  ): <F extends Layout.Fields>(self: StructOfArrays<F>) => Option.Option<Layout.StructType<F>>;
  <F extends Layout.Fields>(
    self: StructOfArrays<F>,
    index: number,
  ): Option.Option<Layout.StructType<F>>;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, index: number) => {
  const structOfArraysImpl = impl(self);
  if (!isIndex(structOfArraysImpl, index)) return Option.none();
  const value = structOfArraysImpl.read(index);
  const last = --structOfArraysImpl.len;
  if (index !== last) structOfArraysImpl.move(index, last);
  return Option.some(value);
});

/**
 * Shortens the container to `length` records. Has no effect if it is already
 * shorter. Capacity is unchanged.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * StructOfArrays.truncate(soa, 1)
 * console.log(StructOfArrays.toArray(soa), StructOfArrays.capacity(soa))
 * // → [ { x: 1, id: 0 } ] 3
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const truncate: {
  (length: number): <F extends Layout.Fields>(self: StructOfArrays<F>) => void;
  <F extends Layout.Fields>(self: StructOfArrays<F>, length: number): void;
} = dual(2, <F extends Layout.Fields>(self: StructOfArrays<F>, newLength: number) => {
  const structOfArraysImpl = impl(self);
  if (newLength < structOfArraysImpl.len)
    structOfArraysImpl.len = Math.max(0, Math.floor(newLength));
});

/**
 * Removes every record. Capacity is unchanged.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * StructOfArrays.clear(soa)
 * console.log(StructOfArrays.isEmpty(soa), StructOfArrays.capacity(soa))
 * // → true 3
 * ```
 *
 * @since 0.1.0
 * @category mutations
 */
export const clear = <F extends Layout.Fields>(self: StructOfArrays<F>): void => {
  impl(self).len = 0;
};

/**
 * Copies the records into an array of plain objects.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Layout from "@thomasfosterau/effect-ext/Layout"
 * import * as StructOfArrays from "@thomasfosterau/effect-ext/StructOfArrays"
 *
 * const fields = { x: Layout.f32, id: Layout.u32 }
 * const soa = Effect.runSync(
 *   StructOfArrays.fromIterable(fields, [
 *     { x: 1, id: 0 },
 *     { x: 2.5, id: 1 },
 *     { x: 4, id: 2 },
 *   ])
 * )
 * console.log(StructOfArrays.toArray(soa))
 * // → [ { x: 1, id: 0 }, { x: 2.5, id: 1 }, { x: 4, id: 2 } ]
 * ```
 *
 * @since 0.1.0
 * @category converters
 */
export const toArray = <F extends Layout.Fields>(
  self: StructOfArrays<F>,
): Array<Layout.StructType<F>> => globalThis.Array.from(self);
