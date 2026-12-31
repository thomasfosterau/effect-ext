/**
 * The `Allocator` service hands out blocks of `ArrayBuffer` memory.
 *
 * It is a `Context.Reference`, so it never has to be provided: when nothing
 * else is in context, the {@link heap} allocator (one `ArrayBuffer` per
 * block, reclaimed by the garbage collector) is used. Swap in a different
 * allocator, such as an {@link arena}, with {@link layer} or
 * {@link withAllocator}.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

/**
 * A contiguous region of an `ArrayBuffer`.
 *
 * @since 0.1.0
 * @category models
 */
export interface Block {
  readonly buffer: ArrayBuffer;
  readonly byteOffset: number;
  readonly byteLength: number;
}

/**
 * Raised when an allocator cannot satisfy a request.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const error = Effect.runSync(Effect.flip(Allocator.allocate(16, 3)))
 * console.log(error._tag)
 * // → AllocationError
 * console.log(error.message)
 * // → Failed to allocate 16 bytes (align 3): align must be a power of two
 * ```
 *
 * @since 0.1.0
 * @category errors
 */
export class AllocationError extends Schema.TaggedError<
  AllocationError,
  { readonly brand: unique symbol }
>()("AllocationError", {
  size: Schema.Number,
  align: Schema.Number,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Failed to allocate ${this.size} bytes (align ${this.align}): ${this.reason}`;
  }
}

/**
 * An allocator.
 *
 * Allocator methods are synchronous so that data structures can grow without
 * leaving their hot paths; failure is reported through `Result`.
 *
 * - `allocate` returns a block of exactly `size` bytes whose `byteOffset` is a
 *   multiple of `align` (a power of two). Its contents are zeroed.
 * - `reallocate` resizes a block, preserving the first
 *   `min(block.byteLength, size)` bytes and zeroing any new bytes. The old
 *   block must no longer be used afterwards.
 * - `deallocate` releases a block. The block must no longer be used afterwards.
 *
 * @since 0.1.0
 * @category models
 */
export interface Allocator {
  readonly name: string;
  readonly allocate: (size: number, align: number) => Result.Result<Block, AllocationError>;
  readonly reallocate: (
    block: Block,
    size: number,
    align: number,
  ) => Result.Result<Block, AllocationError>;
  readonly deallocate: (block: Block) => void;
}

/**
 * The default alignment used when none is given (the largest alignment of any
 * primitive layout).
 *
 * @since 0.1.0
 * @category constants
 */
export const DEFAULT_ALIGN = 8;

// Arithmetic, not bitwise: `&` / `~` truncate to 32 bits, which breaks at
// 2^31 bytes and beyond. `log2` of a power of two is exact.
const isPowerOfTwo = (count: number) =>
  Number.isSafeInteger(count) && count > 0 && 2 ** Math.round(Math.log2(count)) === count;

/** `count` rounded up to a multiple of `align` (a power of two), exactly for any safe integer. */
const alignOffset = (count: number, align: number) => Math.ceil(count / align) * align;

const validateRequest = (size: number, align: number): Result.Result<void, AllocationError> => {
  if (!Number.isSafeInteger(size) || size < 0) {
    return Result.fail(
      new AllocationError({ size, align, reason: "size must be a non-negative integer" }),
    );
  }
  if (!isPowerOfTwo(align)) {
    return Result.fail(
      new AllocationError({ size, align, reason: "align must be a power of two" }),
    );
  }
  return Result.void;
};

const validateCapacity = (capacity: number): Result.Result<void, AllocationError> =>
  Number.isSafeInteger(capacity) && capacity >= 0
    ? Result.void
    : Result.fail(
        new AllocationError({
          size: capacity,
          align: 1,
          reason: "capacity must be a non-negative integer",
        }),
      );

const tryAllocate = <A>(
  size: number,
  align: number,
  allocate: () => A,
): Result.Result<A, AllocationError> =>
  Result.flatMap(validateRequest(size, align), () =>
    Result.try({
      try: allocate,
      catch: (cause) => new AllocationError({ size, align, reason: String(cause) }),
    }),
  );

const ownsWholeBuffer = (block: Block) =>
  block.byteOffset === 0 && block.byteLength === block.buffer.byteLength;

const copyBlock = (from: Block, to: Block) => {
  const smallest = Math.min(from.byteLength, to.byteLength);
  new Uint8Array(to.buffer, to.byteOffset, smallest).set(
    new Uint8Array(from.buffer, from.byteOffset, smallest),
  );
};

/**
 * The default allocator: every block is its own `ArrayBuffer`, freed by the
 * garbage collector.
 *
 * `reallocate` uses `ArrayBuffer.prototype.transfer`, which can resize in
 * place, and `deallocate` detaches the buffer so that any use after free
 * throws instead of silently reading stale memory.
 *
 * @since 0.1.0
 * @category allocators
 */
export const heap: Allocator = {
  name: "heap",
  allocate: (size, align) =>
    tryAllocate(size, align, () => ({
      buffer: new ArrayBuffer(size),
      byteOffset: 0,
      byteLength: size,
    })),
  reallocate: (block, size, align) =>
    tryAllocate(size, align, () => {
      if (ownsWholeBuffer(block)) {
        return { buffer: block.buffer.transfer(size), byteOffset: 0, byteLength: size };
      }
      const next = { buffer: new ArrayBuffer(size), byteOffset: 0, byteLength: size };
      copyBlock(block, next);
      return next;
    }),
  deallocate(block) {
    if (ownsWholeBuffer(block) && !block.buffer.detached) {
      block.buffer.transfer(0);
    }
  },
};

/**
 * A bump allocator over a single fixed-size `ArrayBuffer`.
 *
 * Allocation is a pointer bump. Only the most recent allocation can be
 * deallocated or resized in place; everything else is reclaimed at once by
 * {@link Arena.reset}.
 *
 * @since 0.1.0
 * @category models
 */
export interface Arena extends Allocator {
  readonly buffer: ArrayBuffer;
  /** The total number of bytes managed by the arena. */
  readonly capacity: number;
  /** The number of bytes currently handed out (including alignment padding). */
  readonly used: number;
  /** Reclaims every block. Blocks handed out before the reset must no longer be used. */
  readonly reset: () => void;
}

/**
 * Creates an {@link Arena} with `capacity` bytes.
 *
 * @example
 * ```ts
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const arena = Allocator.makeArenaUnsafe(64)
 * arena.allocate(10, 1)
 * arena.allocate(4, 8)
 * console.log(arena.used)
 * // → 20
 * arena.reset()
 * console.log(arena.used)
 * // → 0
 * ```
 *
 * @since 0.1.0
 * @category allocators
 */
export const makeArenaUnsafe = (capacity: number): Arena => {
  const validCapacity = validateCapacity(capacity);
  if (Result.isFailure(validCapacity)) throw validCapacity.failure;
  const buffer = new ArrayBuffer(capacity);
  const bytes = new Uint8Array(buffer);
  let top = 0;

  const bump = (size: number, align: number): Result.Result<Block, AllocationError> => {
    const valid = validateRequest(size, align);
    if (Result.isFailure(valid)) return Result.fail(valid.failure);
    const byteOffset = alignOffset(top, align);
    if (byteOffset + size > capacity) {
      return Result.fail(exhausted(size, align));
    }
    top = byteOffset + size;
    bytes.fill(0, byteOffset, top);
    return Result.succeed({ buffer, byteOffset, byteLength: size });
  };

  const exhausted = (size: number, align: number) =>
    new AllocationError({
      size,
      align,
      reason: `arena exhausted (${capacity - top} of ${capacity} bytes free)`,
    });

  const isLast = (block: Block) =>
    block.buffer === buffer && block.byteOffset + block.byteLength === top;

  return {
    name: "arena",
    buffer,
    capacity,
    get used() {
      return top;
    },
    allocate: bump,
    reallocate(block, size, align) {
      const valid = validateRequest(size, align);
      if (Result.isFailure(valid)) return Result.fail(valid.failure);
      if (isLast(block) && block.byteOffset % align === 0) {
        if (block.byteOffset + size > capacity) return Result.fail(exhausted(size, align));
        const end = block.byteOffset + size;
        if (end > top) bytes.fill(0, top, end);
        top = end;
        return Result.succeed({ buffer, byteOffset: block.byteOffset, byteLength: size });
      }
      const next = bump(size, align);
      if (Result.isSuccess(next)) copyBlock(block, next.success);
      return next;
    },
    deallocate(block) {
      if (isLast(block)) top = block.byteOffset;
    },
    reset() {
      top = 0;
    },
  };
};

/**
 * Creates an {@link Arena} with `capacity` bytes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const program = Effect.gen(function* () {
 *   const arena = yield* Allocator.makeArena(64)
 *   const block = yield* Allocator.withAllocator(Allocator.allocate(10), arena)
 *   return [block.byteLength, arena.used, arena.capacity]
 * })
 * console.log(Effect.runSync(program))
 * // → [ 10, 10, 64 ]
 * ```
 *
 * @since 0.1.0
 * @category allocators
 */
export const makeArena = (capacity: number): Effect.Effect<Arena, AllocationError> =>
  Effect.flatMap(Effect.fromResult(validateCapacity(capacity)), () =>
    Effect.try({
      try: () => makeArenaUnsafe(capacity),
      catch: (cause) => new AllocationError({ size: capacity, align: 1, reason: String(cause) }),
    }),
  );

/**
 * Statistics collected by a {@link tracked} allocator.
 *
 * @since 0.1.0
 * @category models
 */
export interface Stats {
  /** Number of blocks currently allocated. */
  readonly liveBlocks: number;
  /** Number of bytes currently allocated. */
  readonly liveBytes: number;
  /** Total number of successful `allocate` calls. */
  readonly allocations: number;
  /** Total number of successful `reallocate` calls. */
  readonly reallocations: number;
  /** Total number of `deallocate` calls that released a live block. */
  readonly deallocations: number;
  /**
   * Number of `deallocate` calls for a block that was not live: a double
   * free, or a block this allocator never handed out. They change no other
   * count and are not passed on to the underlying allocator.
   *
   * @since 0.2.0
   */
  readonly invalidDeallocations: number;
}

/**
 * An allocator that records {@link Stats} about the allocator it wraps.
 *
 * @since 0.1.0
 * @category models
 */
export interface Tracked extends Allocator {
  readonly underlying: Allocator;
  readonly stats: () => Stats;
}

/**
 * Wraps an allocator so that its usage can be inspected — useful for tests
 * and for finding leaks.
 *
 * It tracks each block it hands out by identity. Releasing a block that is
 * not live — a double free, or a block it never handed out — changes no
 * count except {@link Stats.invalidDeallocations}, and is not passed on to
 * the underlying allocator. A release the underlying allocator cannot act on
 * (an arena block other than the most recent one) still counts as released:
 * the caller let go of it, and the arena reclaims it at `reset`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const allocator = Allocator.tracked(Allocator.heap)
 * const program = Effect.gen(function* () {
 *   const block = yield* Allocator.allocate(32)
 *   yield* Allocator.reallocate(block, 48)
 *   yield* Allocator.allocate(8)
 * })
 * Effect.runSync(Allocator.withAllocator(program, allocator))
 * const { liveBlocks, liveBytes, reallocations } = allocator.stats()
 * console.log(liveBlocks, liveBytes, reallocations)
 * // → 2 56 1
 * ```
 *
 * @since 0.1.0
 * @category allocators
 */
export const tracked = (underlying: Allocator): Tracked => {
  // Identity of every block handed out and not yet released:
  // a release counts only for a live block, so a double free cannot drive
  // the counts negative and hide a leak. A `WeakSet` keeps a leaked block
  // collectable.
  const live = new WeakSet<Block>();
  let liveBlocks = 0;
  let liveBytes = 0;
  let allocations = 0;
  let reallocations = 0;
  let deallocations = 0;
  let invalidDeallocations = 0;
  const acquire = (block: Block) => {
    live.add(block);
    liveBlocks++;
    liveBytes += block.byteLength;
  };
  const release = (block: Block) => {
    live.delete(block);
    liveBlocks--;
    liveBytes -= block.byteLength;
  };
  return {
    name: `tracked(${underlying.name})`,
    underlying,
    stats: () => ({
      liveBlocks,
      liveBytes,
      allocations,
      reallocations,
      deallocations,
      invalidDeallocations,
    }),
    allocate(size, align) {
      const result = underlying.allocate(size, align);
      if (Result.isSuccess(result)) {
        allocations++;
        acquire(result.success);
      }
      return result;
    },
    reallocate(block, size, align) {
      const wasLive = live.has(block);
      const result = underlying.reallocate(block, size, align);
      if (Result.isSuccess(result)) {
        reallocations++;
        // The old block is gone (or is the same block, resized): swap it for
        // the new one. A block this allocator never handed out comes back as
        // a live one.
        if (wasLive) release(block);
        acquire(result.success);
      }
      return result;
    },
    deallocate(block) {
      if (!live.has(block)) {
        // A double free could release an unrelated block that now occupies
        // the same bytes (an arena reuses the top), so it stops here.
        invalidDeallocations++;
        return;
      }
      deallocations++;
      release(block);
      underlying.deallocate(block);
    },
  };
};

/**
 * The current allocator. Defaults to {@link heap}.
 *
 * @since 0.1.0
 * @category references
 */
export const Allocator: Context.Reference<Allocator> = Context.Reference<Allocator>(
  "@thomasfosterau/effect-ext/Allocator",
  { defaultValue: () => heap },
);

/**
 * A layer that installs `allocator` as the current allocator.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const arena = Allocator.makeArenaUnsafe(64)
 * const program = Effect.map(Allocator.allocate(8), (block) => block.buffer === arena.buffer)
 * console.log(Effect.runSync(Effect.provide(program, Allocator.layer(arena))))
 * // → true
 * ```
 *
 * @since 0.1.0
 * @category layers
 */
export const layer = (allocator: Allocator): Layer.Layer<never> =>
  Layer.succeed(Allocator, allocator);

/**
 * A layer that installs a fresh {@link Arena} of `capacity` bytes as the
 * current allocator.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const program = Effect.map(Effect.service(Allocator.Allocator), (allocator) => allocator.name)
 * console.log(Effect.runSync(Effect.provide(program, Allocator.layerArena(1024))))
 * // → arena
 * ```
 *
 * @since 0.1.0
 * @category layers
 */
export const layerArena = (capacity: number): Layer.Layer<never, AllocationError> =>
  Layer.effect(Allocator, makeArena(capacity));

/**
 * Runs `self` with `allocator` as the current allocator.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const name = Effect.map(Effect.service(Allocator.Allocator), (allocator) => allocator.name)
 * const tracked = name.pipe(Allocator.withAllocator(Allocator.tracked(Allocator.heap)))
 * console.log(Effect.runSync(name), Effect.runSync(tracked))
 * // → heap tracked(heap)
 * ```
 *
 * @since 0.1.0
 * @category combinators
 */
export const withAllocator: {
  (allocator: Allocator): <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  <A, E, R>(self: Effect.Effect<A, E, R>, allocator: Allocator): Effect.Effect<A, E, R>;
} = dual(2, <A, E, R>(self: Effect.Effect<A, E, R>, allocator: Allocator): Effect.Effect<A, E, R> =>
  Effect.provideService(self, Allocator, allocator),
);

/**
 * Allocates a zeroed block from the current allocator.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const block = Effect.runSync(Allocator.allocate(4))
 * console.log(block.byteLength, Allocator.bytes(block))
 * // → 4 Uint8Array(4) [ 0, 0, 0, 0 ]
 * ```
 *
 * @since 0.1.0
 * @category operations
 */
export const allocate = (
  size: number,
  align: number = DEFAULT_ALIGN,
): Effect.Effect<Block, AllocationError> =>
  Effect.flatMap(Effect.service(Allocator), (allocator) =>
    Effect.fromResult(allocator.allocate(size, align)),
  );

/**
 * Allocates a zeroed block from the current allocator and deallocates it when
 * the surrounding scope closes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const allocator = Allocator.tracked(Allocator.heap)
 * const program = Effect.scoped(
 *   Effect.map(Allocator.allocateScoped(16), () => allocator.stats().liveBlocks),
 * )
 * console.log(Effect.runSync(Allocator.withAllocator(program, allocator)), allocator.stats().liveBlocks)
 * // → 1 0
 * ```
 *
 * @since 0.1.0
 * @category operations
 */
export const allocateScoped = (
  size: number,
  align: number = DEFAULT_ALIGN,
): Effect.Effect<Block, AllocationError, Scope.Scope> =>
  Effect.flatMap(Effect.service(Allocator), (allocator) =>
    Effect.acquireRelease(Effect.fromResult(allocator.allocate(size, align)), (block) =>
      Effect.sync(() => allocator.deallocate(block)),
    ),
  );

/**
 * Resizes a block with the current allocator.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const program = Effect.gen(function* () {
 *   const block = yield* Allocator.allocate(2)
 *   Allocator.bytes(block).set([1, 2])
 *   const grown = yield* Allocator.reallocate(block, 4)
 *   return Allocator.bytes(grown)
 * })
 * console.log(Effect.runSync(program))
 * // → Uint8Array(4) [ 1, 2, 0, 0 ]
 * ```
 *
 * @since 0.1.0
 * @category operations
 */
export const reallocate = (
  block: Block,
  size: number,
  align: number = DEFAULT_ALIGN,
): Effect.Effect<Block, AllocationError> =>
  Effect.flatMap(Effect.service(Allocator), (allocator) =>
    Effect.fromResult(allocator.reallocate(block, size, align)),
  );

/**
 * Returns a block to the current allocator.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const arena = Allocator.makeArenaUnsafe(64)
 * const program = Effect.gen(function* () {
 *   const block = yield* Allocator.allocate(16)
 *   const before = arena.used
 *   yield* Allocator.deallocate(block)
 *   return [before, arena.used]
 * })
 * console.log(Effect.runSync(Allocator.withAllocator(program, arena)))
 * // → [ 16, 0 ]
 * ```
 *
 * @since 0.1.0
 * @category operations
 */
export const deallocate = (block: Block): Effect.Effect<void> =>
  Effect.flatMap(Effect.service(Allocator), (allocator) =>
    Effect.sync(() => allocator.deallocate(block)),
  );

/**
 * Views a block as bytes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const block = Effect.runSync(Allocator.allocate(3))
 * Allocator.bytes(block).fill(7)
 * console.log(Allocator.bytes(block))
 * // → Uint8Array(3) [ 7, 7, 7 ]
 * ```
 *
 * @since 0.1.0
 * @category utils
 */
export const bytes = (block: Block): Uint8Array =>
  new Uint8Array(block.buffer, block.byteOffset, block.byteLength);

/**
 * Views a block through a `DataView`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Allocator from "@thomasfosterau/effect-ext/Allocator"
 *
 * const block = Effect.runSync(Allocator.allocate(4))
 * Allocator.dataView(block).setUint16(0, 0x0102, true)
 * console.log(Allocator.bytes(block))
 * // → Uint8Array(4) [ 2, 1, 0, 0 ]
 * ```
 *
 * @since 0.1.0
 * @category utils
 */
export const dataView = (block: Block): DataView =>
  new DataView(block.buffer, block.byteOffset, block.byteLength);
