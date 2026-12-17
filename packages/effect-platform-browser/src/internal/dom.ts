/**
 * The promise plumbing the platform's promise-shaped APIs need, beside the
 * shared adapter kernel (`PlatformAdapter` in worker-shared) re-exported for
 * the adapters here.
 */
import * as Effect from "effect/Effect";

export { reasonOf, watch } from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";

/**
 * Waits for `promise` to settle, either way, never failing: for a promise
 * whose outcome was already reported elsewhere (a lock request whose
 * rejection is a steal), or whose rejection is a documented no-op (releasing
 * a released wake lock).
 */
export const settled = <A>(promise: () => PromiseLike<A>): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    promise().then(
      () => resume(Effect.void),
      () => resume(Effect.void),
    );
  });

/**
 * A pending promise and the function that settles it: what a browser API
 * that holds a resource "for as long as the returned promise is pending"
 * (Web Locks) is handed. `Promise.withResolvers` without its ES2024 floor.
 */
export interface PendingPromise {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

/** Makes a {@link PendingPromise}. */
export const pendingPromise = (): PendingPromise => {
  // The executor runs synchronously, so `settlers` holds the one settle
  // function by the time anyone can call `resolve`.
  const settlers: Array<() => void> = [];
  const promise = new Promise<void>((settle) => {
    settlers.push(settle);
  });
  return { promise, resolve: () => settlers.forEach((settle) => settle()) };
};
