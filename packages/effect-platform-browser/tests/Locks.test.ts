/**
 * Unit tests for `Browser`'s `Locks` (the Web Locks adapter), driven
 * through `BrowserTesting`'s in-memory lock manager — so they pin both the
 * adapter's scope/interruption contract and the manager's request
 * algorithm (FIFO, shared/exclusive, `ifAvailable`, `steal`, `signal`).
 */

import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { Locks } from "@thomasfosterau/effect-platform-browser";
import { TestLocks } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { domError } from "./helpers.ts";

/**
 * Polls the origin's snapshot until `done` holds: the sync point for "the
 * forked fiber's request has reached the manager".
 */
const until = (locks: Locks.Locks["Service"], done: (snapshot: Locks.LockSnapshot) => boolean) =>
  locks.query.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("1 millis") }),
    Effect.timeout("1 second"),
  );

describe("Locks.acquire", () => {
  it.effect("holds the lock for the scope's lifetime", () =>
    Effect.gen(function* () {
      const locks = Locks.make(TestLocks.makeLockManager());
      const result = yield* Effect.gen(function* () {
        const during = yield* Effect.scoped(
          Effect.gen(function* () {
            const held = yield* locks.acquire("doc");
            expect(held).toMatchObject({ name: "doc", mode: "exclusive" });
            return yield* locks.query;
          }),
        );
        const after = yield* locks.query;

        return { during, after };
      });
      expect(result.during.held).toStrictEqual([
        { name: "doc", mode: "exclusive", clientId: Option.some("client-1") },
      ]);
      expect(result.after).toStrictEqual({ held: [], pending: [] });
    }),
  );

  it.live("serialises exclusive holders in request order", () =>
    Effect.gen(function* () {
      const origin = TestLocks.makeLockManager();
      const tabA = Locks.make(origin);
      const tabB = Locks.make(origin.forClient("tab-b"));
      const order = yield* Effect.gen(function* () {
        const log: Array<string> = [];
        const releaseA = yield* Deferred.make<void>();
        const firstFiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              yield* tabA.acquire("x");
              log.push("a:start");
              yield* Deferred.await(releaseA);
              log.push("a:end");
            }),
          ),
        );
        yield* until(tabA, (snapshot) => snapshot.held.length === 1);
        const secondFiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              yield* tabB.acquire("x");
              log.push("b:start");
            }),
          ),
        );
        yield* until(tabA, (snapshot) => snapshot.pending.length === 1);
        const snapshot = yield* tabA.query;
        expect(snapshot.pending).toStrictEqual([
          { name: "x", mode: "exclusive", clientId: Option.some("tab-b") },
        ]);
        log.push("release");
        yield* Deferred.succeed(releaseA, undefined);
        yield* Fiber.join(firstFiber);
        yield* Fiber.join(secondFiber);

        return log;
      });
      expect(order).toStrictEqual(["a:start", "release", "a:end", "b:start"]);
    }),
  );

  it.live("lets shared holders hold together, and queues an exclusive one behind them FIFO", () =>
    Effect.gen(function* () {
      const locks = Locks.make(TestLocks.makeLockManager());
      const snapshot = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* locks.acquire("cache", { mode: "shared" });
          yield* locks.acquire("cache", { mode: "shared" });
          yield* Effect.forkScoped(locks.acquire("cache"));
          yield* until(locks, (state) => state.pending.length === 1);
          // A shared request after a queued exclusive one waits: no starvation.
          yield* Effect.forkScoped(locks.acquire("cache", { mode: "shared" }));
          yield* until(locks, (state) => state.pending.length === 2);
          return yield* locks.query;
        }),
      );
      expect(snapshot.held.map((lock) => lock.mode)).toStrictEqual(["shared", "shared"]);
      expect(snapshot.pending.map((lock) => lock.mode)).toStrictEqual(["exclusive", "shared"]);
    }),
  );

  it.live("withdraws a queued request when the waiting fiber is interrupted", () =>
    Effect.gen(function* () {
      const locks = Locks.make(TestLocks.makeLockManager());
      const after = yield* Effect.gen(function* () {
        const holder = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(locks.acquire("q"), Effect.never)),
        );
        yield* until(locks, (snapshot) => snapshot.held.length === 1);
        const waiter = yield* Effect.forkChild(Effect.scoped(locks.acquire("q")));
        yield* until(locks, (snapshot) => snapshot.pending.length === 1);
        expect((yield* locks.query).pending).toHaveLength(1);
        // Interrupting aborts the request's signal: withdrawn by the time
        // the interrupt returns.
        yield* Fiber.interrupt(waiter);
        const pending = (yield* locks.query).pending;
        // The scope's finalizer waits for the release to be reported.
        yield* Fiber.interrupt(holder);

        return { pending, final: yield* locks.query };
      });
      expect(after.pending).toStrictEqual([]);
      expect(after.final).toStrictEqual({ held: [], pending: [] });
    }),
  );

  it.effect("fails InvalidRequest for a reserved name or a shared steal", () =>
    Effect.gen(function* () {
      const locks = Locks.make(TestLocks.makeLockManager());
      const reserved = yield* Effect.flip(Effect.scoped(locks.acquire("-reserved")));
      expect(reserved).toMatchObject({
        _tag: "LockError",
        reason: "InvalidRequest",
        lock: Option.some("-reserved"),
        message: "lock '-reserved': InvalidRequest",
      });
      const sharedSteal = yield* Effect.flip(
        Effect.scoped(locks.acquire("x", { mode: "shared", steal: true })),
      );
      expect(sharedSteal.reason).toBe("InvalidRequest");
    }),
  );
});

describe("Locks.tryAcquire / withLockIfAvailable", () => {
  it.effect("takes a free lock and declines a held one without queueing", () =>
    Effect.gen(function* () {
      const origin = TestLocks.makeLockManager();
      const tabA = Locks.make(origin);
      const tabB = Locks.make(origin.forClient("tab-b"));
      const result = yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* tabA.tryAcquire("leader");
          const second = yield* tabB.tryAcquire("leader");
          const shared = yield* tabB.tryAcquire("other", { mode: "shared" });

          return { first, second, shared, snapshot: yield* tabA.query };
        }),
      );
      expect(Option.isSome(result.first)).toBe(true);
      expect(Option.isNone(result.second)).toBe(true);
      expect(Option.map(result.shared, (lock) => lock.mode)).toStrictEqual(Option.some("shared"));
      expect(result.snapshot.pending).toStrictEqual([]);
    }),
  );

  it.effect("runs the effect only when the lock is free", () =>
    Effect.gen(function* () {
      const program = Effect.fn("program")(function* () {
        const free = yield* Effect.succeed("ran").pipe(Locks.withLockIfAvailable("job"));
        const busy = yield* Effect.succeed("ran").pipe(
          Locks.withLockIfAvailable("job"),
          Locks.withLock("job"),
        );

        return { free, busy };
      });
      const result = yield* Effect.provide(program(), TestLocks.layer());
      expect(result).toStrictEqual({ free: Option.some("ran"), busy: Option.none() });
    }),
  );
});

describe("Locks.withLock", () => {
  it.effect("releases the lock when the guarded effect fails", () =>
    Effect.gen(function* () {
      const program = Effect.fn("program")(function* () {
        const failed = yield* Effect.flip(Effect.fail("boom").pipe(Locks.withLock("w")));

        return { failed, snapshot: yield* Locks.query };
      });
      const result = yield* Effect.provide(program(), TestLocks.layer());
      expect(result).toStrictEqual({ failed: "boom", snapshot: { held: [], pending: [] } });
    }),
  );

  it.effect("supports the data-first form", () =>
    Effect.gen(function* () {
      const result = yield* Effect.provide(
        Locks.withLock(Effect.succeed(1), "d", { mode: "shared" }),
        TestLocks.layer(),
      );
      expect(result).toBe(1);
      const maybe = yield* Effect.provide(
        Locks.withLockIfAvailable(Effect.succeed(2), "d"),
        TestLocks.layer(),
      );
      expect(maybe).toStrictEqual(Option.some(2));
    }),
  );

  it.live(
    "interrupts the guarded effect and fails Stolen when another context steals the lock",
    () =>
      Effect.gen(function* () {
        const origin = TestLocks.makeLockManager();
        const thief = Locks.make(origin.forClient("thief"));
        const result = yield* Effect.gen(function* () {
          const interrupted = yield* Deferred.make<void>();
          const victim = yield* Effect.forkChild(
            Effect.never.pipe(
              Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
              Locks.withLock("session"),
              Effect.provide(TestLocks.layer(origin)),
            ),
          );
          yield* until(thief, (snapshot) => snapshot.held.length === 1);
          const holder = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* thief.acquire("session", { steal: true });

              return (yield* thief.query).held;
            }),
          );
          const error = yield* Effect.flip(Fiber.join(victim));
          yield* Deferred.await(interrupted);

          return { holder, error };
        });
        expect(result.holder).toStrictEqual([
          { name: "session", mode: "exclusive", clientId: Option.some("thief") },
        ]);
        expect(result.error).toMatchObject({ _tag: "LockError", reason: "Stolen" });
      }),
  );
});

describe("Locks without a lock manager", () => {
  it.effect("reports unsupported and fails every operation Unsupported", () =>
    Effect.gen(function* () {
      const locks = Locks.make();
      expect(locks.supported).toBe(false);
      const errors = yield* Effect.all(
        [
          Effect.flip(Effect.scoped(locks.acquire("a"))),
          Effect.flip(Effect.scoped(locks.tryAcquire("a"))),
          Effect.flip(locks.query),
        ],
        { concurrency: 1 },
      );
      expect(errors.map((error) => [error.reason, error.lock])).toStrictEqual([
        ["Unsupported", Option.some("a")],
        ["Unsupported", Option.some("a")],
        ["Unsupported", Option.none()],
      ]);
      expect(errors[2]?.message).toBe("lock query failed: Unsupported");
    }),
  );

  it.effect("builds the live layer whether or not the runtime has navigator.locks", () =>
    Effect.gen(function* () {
      // Node 24 ships a native `navigator.locks`; Node 22 has none.
      const native = globalThis.navigator?.locks !== undefined;
      const result = yield* Effect.provide(
        Effect.gen(function* () {
          const locks = yield* Locks.Locks;
          const ran = locks.supported
            ? yield* Effect.succeed("ran").pipe(Locks.withLock("live-layer-test"))
            : "skipped";

          return { supported: locks.supported, ran };
        }),
        Locks.layer,
      );
      // Where the runtime has the API, the adapter runs over the real implementation.
      expect(result).toStrictEqual({ supported: native, ran: native ? "ran" : "skipped" });
    }),
  );
});

const rejecting = (cause: unknown): Locks.LockManagerLike => ({
  request: () => Promise.reject(cause),
  query: () => Promise.reject(cause),
});

describe("Locks rejection mapping", () => {
  it.effect("maps the browser's DOMException names onto reasons", () =>
    Effect.gen(function* () {
      const reasons = yield* Effect.forEach(
        [
          new DOMException("opaque origin", "SecurityError"),
          new DOMException("inactive document", "InvalidStateError"),
          new TypeError("something else"),
        ],
        (cause) =>
          Effect.map(Effect.flip(Locks.make(rejecting(cause)).query), (error) => error.reason),
        { concurrency: 1 },
      );
      expect(reasons).toStrictEqual(["NotAllowed", "InvalidState", "Failed"]);
      const acquireError = yield* Effect.flip(
        Effect.scoped(Locks.make(rejecting("odd")).acquire("x")),
      );
      expect(acquireError).toMatchObject({ reason: "Failed", cause: "odd" });
    }),
  );

  it.effect("fills a sparse snapshot's missing fields", () =>
    Effect.gen(function* () {
      const sparse: Locks.LockManagerLike = {
        request: () => Promise.resolve(),
        query: () => Promise.resolve({ held: [{}] }),
      };
      const snapshot = yield* Locks.make(sparse).query;
      expect(snapshot).toStrictEqual({
        held: [{ name: "", mode: "exclusive", clientId: Option.none() }],
        pending: [],
      });
    }),
  );
});

describe("Locks over a manager that misbehaves", () => {
  it.effect("fills a snapshot with no held locks", () =>
    Effect.gen(function* () {
      const sparse: Locks.LockManagerLike = {
        request: () => Promise.resolve(),
        query: () => Promise.resolve({ pending: [{ name: "q", mode: "shared", clientId: "c" }] }),
      };
      const snapshot = yield* Locks.make(sparse).query;
      expect(snapshot).toStrictEqual({
        held: [],
        pending: [{ name: "q", mode: "shared", clientId: Option.some("c") }],
      });
    }),
  );

  it.effect("dies when a queued request is called back with no lock", () =>
    Effect.gen(function* () {
      const empty: Locks.LockManagerLike = {
        request: (_name, _options, callback) => Promise.resolve(callback(null)),
        query: () => Promise.resolve({}),
      };
      const exit = yield* Effect.exit(Effect.scoped(Locks.make(empty).acquire("x")));
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }),
  );
});

/** How a fresh manager answers a request with `options`: granted, or the rejection's name. */
const refusal = (options: Locks.LockManagerRequestOptions) =>
  TestLocks.makeLockManager()
    .request("x", options, () => Promise.resolve())
    .then(
      () => "granted",
      (error: unknown) => (error instanceof DOMException ? error.name : "other"),
    );

describe("TestLocks' manager, called directly", () => {
  it("refuses the option combinations the platform refuses", async () => {
    const signal = new AbortController().signal;
    expect(
      await Promise.all([
        refusal({ steal: true, ifAvailable: true }),
        refusal({ signal, steal: true }),
        refusal({ signal, ifAvailable: true }),
        refusal({}),
      ]),
    ).toStrictEqual(["NotSupportedError", "NotSupportedError", "NotSupportedError", "granted"]);
  });

  it("rejects with an already-aborted signal's reason", async () => {
    const aborter = new AbortController();
    aborter.abort("gone");
    const manager = TestLocks.makeLockManager();
    await expect(
      manager.request("x", { signal: aborter.signal }, () => Promise.resolve()),
    ).rejects.toBe("gone");
  });

  it("rejects with the callback's failure and frees the lock, unless it was stolen", async () => {
    const manager = TestLocks.makeLockManager();
    await expect(
      manager.request("x", {}, () => Promise.reject(domError("DataError"))),
    ).rejects.toMatchObject({
      name: "DataError",
    });
    const failLater = Promise.withResolvers<void>();
    const first = manager.request("y", {}, () => failLater.promise);
    const firstOutcome = first.then(
      () => "resolved",
      (error: unknown) => (error instanceof DOMException ? error.name : "other"),
    );
    await manager.request("y", { steal: true }, () => Promise.resolve());
    failLater.reject(domError("DataError"));
    expect(await firstOutcome).toBe("AbortError");
    expect((await manager.query()).held).toStrictEqual([]);
  });
});

/** A manager whose grants the test hands out by hand, as a browser task would. */
const manual = () => {
  const pending: Array<(lock: { readonly name: string; readonly mode: "exclusive" }) => void> = [];
  const outcomes: Array<Promise<void>> = [];
  const manager: Locks.LockManagerLike = {
    request: (name, _options, callback) =>
      new Promise<void>((resolve) => {
        pending.push((lock) => {
          const held = callback(lock);
          outcomes.push(held);
          void Promise.resolve(held).then(() => resolve());
        });
      }),
    query: () => Promise.resolve({}),
  };
  const grantNext = () => pending.shift()?.({ name: "x", mode: "exclusive" });
  return { manager, grantNext, outcomes };
};

describe("Locks grant races", () => {
  it.live("releases at once a lock granted after the acquiring fiber was interrupted", () =>
    Effect.gen(function* () {
      const { manager, grantNext, outcomes } = manual();
      const locks = Locks.make(manager);
      const result = yield* Effect.scoped(
        Effect.gen(function* () {
          // The acquire times out inside a scope that stays open.
          const timedOut = yield* Effect.timeoutOption(locks.acquire("x"), "1 millis");

          // The browser's grant task runs only now.
          grantNext();
          return { timedOut, held: outcomes[0] };
        }),
      );
      expect(Option.isNone(result.timedOut)).toBe(true);
      // An already-settled promise, not a pending one: the lock was handed straight back.
      expect(result.held).toBeDefined();
      const settled = yield* Effect.tryPromise({
        try: () => Promise.race([result.held, Promise.resolve("pending")]),
        catch: () => "rejected" as const,
      });
      expect(settled).toBeUndefined();
    }),
  );

  it.live("waits, on closing, for a cancelled request to settle", () =>
    Effect.gen(function* () {
      const { manager, grantNext } = manual();
      const locks = Locks.make(manager);
      const log: Array<string> = [];
      yield* Effect.gen(function* () {
        const closing = yield* Effect.forkChild(
          Effect.scoped(Effect.timeoutOption(locks.acquire("x"), "1 millis")).pipe(
            Effect.andThen(Effect.sync(() => log.push("scope closed"))),
          ),
        );
        yield* Effect.sleep("10 millis");
        log.push("granted");
        grantNext();
        yield* Fiber.join(closing);
      });
      expect(log).toStrictEqual(["granted", "scope closed"]);
    }),
  );
});
