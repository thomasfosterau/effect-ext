import * as Effect from "effect/Effect";
import { userEvent } from "vite-plus/test/browser/context";

/** Clicks the page, as the user would: the activation a guarded API needs. */
export const click = Effect.orDie(
  Effect.tryPromise({ try: () => userEvent.click(document.body), catch: String }),
);
