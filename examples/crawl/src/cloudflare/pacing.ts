/**
 * Global per-origin pacing: one Durable Object per origin holds that
 * origin's next free slot, and every Worker isolate reserves its requests
 * there. A Durable Object runs one call at a time, so `reserve` is atomic
 * without a lock.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { Pacing } from "@thomasfosterau/effect-ext/Crawl";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { OriginPacerNamespace, OriginPacerStub, SyncKv } from "./bindings.ts";

const NEXT = "next";

/**
 * One origin's schedule over its Durable Object's storage: the logic of
 * `OriginPacer`, kept apart from the class so it runs (and is tested)
 * outside the Workers runtime.
 */
export const originSchedule = (kv: SyncKv): OriginPacerStub => {
  const next = () => {
    const stored = kv.get(NEXT);
    return Predicate.isNumber(stored) ? stored : 0;
  };
  return {
    reserve: (intervalMillis, nowMillis) => {
      const start = Math.max(nowMillis, next());
      kv.put(NEXT, start + Math.max(0, intervalMillis));
      return Promise.resolve(start);
    },
    defer: (notBeforeMillis) => {
      kv.put(NEXT, Math.max(next(), notBeforeMillis));
      return Promise.resolve();
    },
    nextSlot: () => Promise.resolve(next()),
  };
};

/** An origin's pacer could not be reached. */
class PacerUnavailable extends Schema.TaggedError<
  PacerUnavailable,
  { readonly brand: unique symbol }
>()("PacerUnavailable", { origin: Schema.String, method: Schema.String, message: Schema.String }) {}

/**
 * A call to an origin's pacer, retried briefly. The `PacingStore` port has
 * no error channel, so a pacer that stays unreachable is a defect: the
 * queue message is retried later rather than fetched unpaced.
 */
const call = <A>(origin: string, method: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new PacerUnavailable({ origin, method, message: String(cause) }),
  }).pipe(Effect.retry({ schedule: Schedule.exponential("100 millis"), times: 3 }), Effect.orDie);

/** `Pacing.PacingStore` over the `OriginPacer` namespace. */
export const pacingStore = (namespace: OriginPacerNamespace): Pacing.PacingStore["Service"] =>
  Pacing.PacingStore.of({
    reserve: (origin, intervalMillis, nowMillis) =>
      call(origin, "reserve", () => namespace.getByName(origin).reserve(intervalMillis, nowMillis)),
    defer: (origin, notBeforeMillis) =>
      call(origin, "defer", () => namespace.getByName(origin).defer(notBeforeMillis)),
  });

/** {@link pacingStore} as a layer. */
export const layer = (namespace: OriginPacerNamespace): Layer.Layer<Pacing.PacingStore> =>
  Layer.succeed(Pacing.PacingStore, pacingStore(namespace));

/** The `OriginPacer` namespace, for asking an origin's next slot before taking it. */
export class OriginPacers extends Context.Service<OriginPacers, OriginPacerNamespace>()(
  "examples/crawl/OriginPacers",
) {}

/**
 * How long until `origin` has a free slot, if that is longer than
 * `patienceMillis`. A queue consumer asks before fetching, and hands the
 * task back to the queue rather than hold an isolate idle through a long
 * wait (a `Crawl-delay`, or a pause after a `429`).
 */
export const waitBeyond = (
  origin: string,
  nowMillis: number,
  patienceMillis: number,
): Effect.Effect<Option.Option<number>, never, OriginPacers> =>
  Effect.gen(function* () {
    const namespace = yield* OriginPacers;
    const next = yield* call(origin, "nextSlot", () => namespace.getByName(origin).nextSlot());

    return Option.liftPredicate(next - nowMillis, (wait) => wait > patienceMillis);
  });
