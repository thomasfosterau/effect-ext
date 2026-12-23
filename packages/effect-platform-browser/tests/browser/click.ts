import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { userEvent } from "vite-plus/test/browser/context";

/**
 * Runs `effect` in a click's own handler: Safari takes a click for a gesture
 * only while its handler runs.
 */
export const fromClick = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.contextWith((context: Context.Context<R>) =>
    Effect.callback<A, E>((resume) => {
      const onClick = (): void => {
        Effect.runForkWith(context)(effect).addObserver((exit) => resume(exit));
      };
      document.addEventListener("click", onClick, { once: true });
      userEvent.click(document.body).catch((cause: unknown) => resume(Effect.die(cause)));
    }),
  );

/** Clicks the page, as the user would: the activation a guarded API needs. */
export const click = Effect.orDie(
  Effect.tryPromise({ try: () => userEvent.click(document.body), catch: String }),
);
