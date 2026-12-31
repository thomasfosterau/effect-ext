/**
 * The per-request metric scope and the counting proxy, over a class-instance
 * client whose methods read `this`: the load-bearing risk is the receiver
 * discipline (an unbound call leaves `this` undefined, and a `transaction`
 * that reads its session fails where a plain-object stub would not).
 */
import { describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as HashSet from "effect/HashSet";
import * as Schema from "effect/Schema";
import {
  countingProxy,
  currentRequestMetrics,
  incrementRequestMetric,
  type RequestMetrics,
  withRequestMetrics,
} from "@thomasfosterau/effect-ext/Observability";

/** A client modelled on a database class instance: every method reads `this`. */
class FakeClient {
  readonly session = { open: true };
  select(): ReadonlyArray<string> {
    return this.session.open ? ["row"] : [];
  }
  insert(id: string) {
    return { id, open: this.session.open };
  }
  transaction<A>(callback: (tx: FakeClient) => A): A {
    if (!this.session.open) throw new TypeError("closed session");
    return callback(this);
  }
}

/** The failure the settle-on-failure test injects. */
class Boom extends Schema.TaggedError<Boom, { readonly brand: unique symbol }>()("Boom", {
  message: Schema.String,
}) {}

const QUERY_METHODS = HashSet.make("select", "insert", "transaction");

const settledCount = async <A>(fn: () => Promise<A>): Promise<{ value: A; count: number }> => {
  let count = -1;
  const value = await withRequestMetrics(fn, (metrics) => {
    count = metrics.count;
  });
  return { value, count };
};

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("countingProxy over a class-instance client", () => {
  it("runs a transaction then a select with the real client as this, counting each top-level call", async () => {
    const client = countingProxy(new FakeClient(), QUERY_METHODS);
    const { value, count } = await settledCount(async () => {
      const created = client.transaction((tx) => tx.insert("n1"));
      await tick();
      return { created, rows: client.select() };
    });
    expect(value).toStrictEqual({ created: { id: "n1", open: true }, rows: ["row"] });
    // The inner `tx.insert` runs on the real client handed to the callback, not the proxy.
    expect(count).toBe(2);
  });

  it("takes any iterable of method names: an array, a HashSet or a Set", async () => {
    const counts = await Promise.all(
      [["select"], HashSet.make("select"), new globalThis.Set(["select"])].map(async (names) => {
        const client = countingProxy(new FakeClient(), names);
        const { count } = await settledCount(async () => {
          client.select();
          client.select();
          return client.insert("n1");
        });
        return count;
      }),
    );
    expect(counts).toStrictEqual([2, 2, 2]);
  });

  it("reads the names once, when the proxy is made", async () => {
    const names = ["select"];
    const client = countingProxy(new FakeClient(), names);
    names.push("insert");
    const { count } = await settledCount(async () => client.insert("n1"));
    expect(count).toBe(0);
  });

  it("forwards outside a scope without counting", () => {
    const client = countingProxy(new FakeClient(), QUERY_METHODS);
    expect(client.select()).toStrictEqual(["row"]);
    expect(currentRequestMetrics()).toStrictEqual(Option.none());
  });

  it("passes other properties and non-function members straight through", async () => {
    const real = { marker: "REAL", select: 42, other: () => "other" };
    const client = countingProxy(real, ["select"]);
    const { value, count } = await settledCount(async () => [
      client.marker,
      client.select,
      client.other(),
    ]);
    expect(value).toStrictEqual(["REAL", 42, "other"]);
    expect(count).toBe(0);
  });

  it("does not count a symbol-keyed method", async () => {
    const key = Symbol("select");
    const client = countingProxy({ [key]: () => "ok" }, ["select"]);
    expect((await settledCount(async () => client[key]())).count).toBe(0);
  });
});

describe("withRequestMetrics", () => {
  it("starts every scope at zero and returns the callback's value", async () => {
    expect(await settledCount(async () => incrementRequestMetric(4))).toStrictEqual({
      value: undefined,
      count: 4,
    });
    expect(await settledCount(async () => "the-value")).toStrictEqual({
      value: "the-value",
      count: 0,
    });
  });

  it("reads the live count inside a scope", async () => {
    const { value } = await settledCount(async () => {
      incrementRequestMetric();
      await tick();
      incrementRequestMetric(2);
      return currentRequestMetrics();
    });
    expect(value).toStrictEqual(Option.some({ count: 3 }));
  });

  it("isolates concurrent scopes whose increments interleave", async () => {
    const client = countingProxy(new FakeClient(), QUERY_METHODS);
    const settled: Array<RequestMetrics> = [];
    const request = (queries: number) =>
      withRequestMetrics(
        () =>
          Array.reduce(Array.range(1, queries), Promise.resolve(), (previous) =>
            previous.then(() => {
              client.select();
              return tick();
            }),
          ),
        (metrics) => settled.push(metrics),
      );
    await Promise.all([request(3), request(5)]);
    expect(
      Array.sort(
        Array.map(settled, (metrics) => metrics.count),
        Order.Number,
      ),
    ).toStrictEqual([3, 5]);
  });

  it("gives a nested call its own scope", async () => {
    let inner = -1;
    const { count } = await settledCount(async () => {
      incrementRequestMetric();
      await withRequestMetrics(
        async () => incrementRequestMetric(10),
        (metrics) => {
          inner = metrics.count;
        },
      );
      incrementRequestMetric();
    });
    expect(inner).toBe(10);
    expect(count).toBe(2);
  });

  it("settles on a rejection and on a synchronous throw, passing the failure through", async () => {
    const counts: Array<number> = [];
    await expect(
      withRequestMetrics(
        async () => {
          incrementRequestMetric();
          throw new Boom({ message: "boom" });
        },
        (metrics) => counts.push(metrics.count),
      ),
    ).rejects.toThrow("boom");
    await expect(
      withRequestMetrics(
        () => {
          throw new Boom({ message: "sync boom" });
        },
        (metrics) => counts.push(metrics.count),
      ),
    ).rejects.toThrow("sync boom");
    expect(counts).toStrictEqual([1, 0]);
  });
});
