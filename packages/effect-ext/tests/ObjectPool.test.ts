import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Panic from "@thomasfosterau/effect-ext/Panic";
import * as ObjectPool from "@thomasfosterau/effect-ext/ObjectPool";
import * as Pool from "@thomasfosterau/effect-ext/Pool";
import * as Recyclable from "@thomasfosterau/effect-ext/Recyclable";

class Hit implements Recyclable.Recyclable {
  distance = 0;
  recycled = 0;
  [Recyclable.symbol]() {
    this.distance = 0;
    this.recycled++;
  }
}

describe("ObjectPool", () => {
  it("hands instances out again after a reset, in the order they were taken", () => {
    const pool = ObjectPool.makeUnsafe(() => new Hit());
    const first = [pool.take(), pool.take(), pool.take()];
    pool.reset();
    expect([pool.take(), pool.take()]).toEqual([first[0], first[1]]);
    expect(pool.taken).toBe(2);
    expect(pool.capacity).toBe(3);
    expect(pool.take()).toBe(first[2]);
    expect(pool.take()).not.toBe(first[2]);
    expect(pool.capacity).toBe(4);
  });

  it("recycles an instance when it is taken again, never when it is first made", () => {
    const pool = ObjectPool.makeUnsafe(() => new Hit());
    const hit = pool.take();
    hit.distance = 3;
    expect(hit.recycled).toBe(0);
    pool.reset();
    pool.reset();
    expect(hit.distance).toBe(3);
    expect(pool.take()).toBe(hit);
    expect(hit.distance).toBe(0);
    expect(hit.recycled).toBe(1);
  });

  it("prefers the recycle option to the trait, and leaves plain objects alone", () => {
    const custom = ObjectPool.makeUnsafe(() => new Hit(), {
      recycle: (hit) => {
        hit.distance = -1;
      },
    });
    custom.take();
    custom.reset();
    const hit = custom.take();
    expect([hit.distance, hit.recycled]).toEqual([-1, 0]);

    const plain = ObjectPool.makeUnsafe(() => ({ x: 0 }));
    plain.take().x = 7;
    plain.reset();
    expect(plain.take().x).toBe(7);
  });

  it("tells a stale instance from a current one when checked", () => {
    const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }), { checked: true });
    const firstTakeResult = pool.take();
    const secondTakeResult = pool.take();
    pool.reset();
    expect(pool.isCurrent(firstTakeResult)).toBe(false);
    expect(pool.take()).toBe(firstTakeResult);
    expect(pool.isCurrent(firstTakeResult)).toBe(true);
    expect(pool.isCurrent(secondTakeResult)).toBe(false);
    expect(pool.isCurrent({ x: 0 })).toBe(false);
    expect(ObjectPool.checkUnsafe(pool, firstTakeResult)).toBe(firstTakeResult);
    expect(() => ObjectPool.checkUnsafe(pool, secondTakeResult)).toThrow(
      Panic.InvalidArgumentError,
    );
  });

  it("treats every instance as current when unchecked", () => {
    const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }));
    const takeResult = pool.take();
    pool.reset();
    expect(pool.isCurrent(takeResult)).toBe(true);
    expect(ObjectPool.checkUnsafe(pool, takeResult)).toBe(takeResult);
  });

  it.effect("resets when the scope closes, even on failure", () =>
    Effect.gen(function* () {
      const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }));
      const exit = yield* Effect.exit(
        Effect.scoped(
          Effect.gen(function* () {
            yield* ObjectPool.resetOnClose(pool);
            pool.take();
            return yield* Effect.fail("boom");
          }),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect([pool.taken, pool.generation]).toEqual([0, 1]);
    }),
  );

  it.effect("resets after an effect, even when it is interrupted", () =>
    Effect.gen(function* () {
      const pool = ObjectPool.makeUnsafe(() => ({ x: 0 }));
      const fiber = yield* Effect.forkChild(
        Effect.sync(() => pool.take()).pipe(
          Effect.andThen(Effect.never),
          ObjectPool.resetAfter(pool),
        ),
      );
      yield* Effect.yieldNow;
      expect(pool.taken).toBe(1);
      yield* Fiber.interrupt(fiber);
      expect(pool.taken).toBe(0);
    }),
  );

  it.effect("lets go of its instances when a scoped pool's scope closes", () =>
    Effect.gen(function* () {
      const pool = yield* Effect.scoped(
        Effect.gen(function* () {
          const scoped = yield* ObjectPool.makeScoped(() => new Hit());

          scoped.take();
          scoped.take();
          expect(scoped.capacity).toBe(2);
          return scoped;
        }),
      );
      expect([pool.capacity, pool.taken]).toEqual([0, 0]);
      expect(pool.take().recycled).toBe(0);
    }),
  );
});

describe("Pool (deprecated)", () => {
  it("is ObjectPool under its old name", () => {
    expect(Pool.makeUnsafe).toBe(ObjectPool.makeUnsafe);
    const pool: Pool.Pool<{ x: number }> = Pool.makeUnsafe(() => ({ x: 0 }));
    expect(pool.take()).toEqual({ x: 0 });
  });
});
