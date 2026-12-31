/**
 * What `Locks` promises, on any lock manager: run under Node against
 * `TestLocks` and in each browser against `navigator.locks`, so the double
 * cannot drift from the platform.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { Locks } from "@thomasfosterau/effect-platform-browser";

let counter = 0;
/** A lock name no other case uses: a browser's locks are shared across the origin. */
const fresh = (label: string): string => `contract-${label}-${String(++counter)}`;

/** Waits until the origin's snapshot satisfies `done`. */
const until = (done: (snapshot: Locks.LockSnapshot) => boolean) =>
  Effect.gen(function* () {
    const locks = yield* Locks.Locks;
    return yield* locks.query.pipe(
      Effect.repeat({ until: done, schedule: Schedule.spaced("1 millis") }),
      Effect.timeout("2 seconds"),
    );
  });

const named =
  (name: string) =>
  ({ name: held }: Locks.LockInfo): boolean =>
    held === name;

/** Registers the `Locks` contract cases for `layer`. */
export const locksContract = (label: string, layer: Layer.Layer<Locks.Locks>): void => {
  describe(`Locks contract (${label})`, () => {
    it.live("holds a lock for its scope, and frees it when the scope closes", () =>
      Effect.gen(function* () {
        const locks = yield* Locks.Locks;
        const name = fresh("scope");
        const during = yield* Effect.scoped(Effect.andThen(locks.acquire(name), locks.query));
        expect(during.held.filter(named(name)).map(({ mode }) => mode)).toStrictEqual([
          "exclusive",
        ]);
        const after = yield* locks.query;
        expect(after.held.filter(named(name))).toStrictEqual([]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("grants exclusive requests one at a time, in request order", () =>
      Effect.gen(function* () {
        const locks = yield* Locks.Locks;
        const name = fresh("fifo");
        const log: Array<string> = [];
        const gate = yield* Deferred.make<void>();
        const hold = (who: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* locks.acquire(name);
              log.push(`${who}:start`);
              yield* Deferred.await(gate);
              log.push(`${who}:end`);
            }),
          );
        const firstFiber = yield* Effect.forkChild(hold("a"));
        yield* until((snapshot) => snapshot.held.some(named(name)));
        const secondFiber = yield* Effect.forkChild(hold("b"));
        yield* until((snapshot) => snapshot.pending.some(named(name)));
        const thirdFiber = yield* Effect.forkChild(hold("c"));
        yield* until((snapshot) => snapshot.pending.filter(named(name)).length === 2);
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.joinAll([firstFiber, secondFiber, thirdFiber]);
        expect(log).toStrictEqual(["a:start", "a:end", "b:start", "b:end", "c:start", "c:end"]);
      }).pipe(Effect.provide(layer)),
    );

    it.live("lets shared holders hold together and queues an exclusive one behind them", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const locks = yield* Locks.Locks;
          const name = fresh("shared");
          yield* locks.acquire(name, { mode: "shared" });
          yield* locks.acquire(name, { mode: "shared" });
          yield* Effect.forkScoped(locks.acquire(name));
          const snapshot = yield* until((now) => now.pending.some(named(name)));
          expect(snapshot.held.filter(named(name)).map(({ mode }) => mode)).toStrictEqual([
            "shared",
            "shared",
          ]);
          expect(snapshot.pending.filter(named(name)).map(({ mode }) => mode)).toStrictEqual([
            "exclusive",
          ]);
        }),
      ).pipe(Effect.provide(layer)),
    );

    it.live("tryAcquire takes a free lock and declines a held one", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const locks = yield* Locks.Locks;
          const name = fresh("try");
          const first = yield* locks.tryAcquire(name);
          expect(Option.isSome(first)).toBe(true);
          const second = yield* Effect.scoped(locks.tryAcquire(name));
          expect(Option.isNone(second)).toBe(true);
        }),
      ).pipe(Effect.provide(layer)),
    );

    it.live("withdraws a queued request when its fiber is interrupted", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const locks = yield* Locks.Locks;
          const name = fresh("withdraw");
          yield* locks.acquire(name);
          const waiting = yield* Effect.forkChild(Effect.scoped(locks.acquire(name)));
          yield* until((snapshot) => snapshot.pending.some(named(name)));
          yield* Fiber.interrupt(waiting);
          expect(Exit.hasInterrupts(yield* Fiber.await(waiting))).toBe(true);
          const after = yield* until((snapshot) => !snapshot.pending.some(named(name)));
          expect(after.held.filter(named(name))).toHaveLength(1);
        }),
      ).pipe(Effect.provide(layer)),
    );

    it.live("refuses a reserved name", () =>
      Effect.gen(function* () {
        const locks = yield* Locks.Locks;
        const error = yield* Effect.flip(Effect.scoped(locks.acquire("-reserved")));
        expect(error.reason).toBe("InvalidRequest");
      }).pipe(Effect.provide(layer)),
    );
  });
};
