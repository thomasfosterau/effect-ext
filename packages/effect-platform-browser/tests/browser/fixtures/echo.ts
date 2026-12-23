/** The other page of the windows contract, apart from the test runner so that an iframe can load it. */
import * as WorkerMessaging from "@thomasfosterau/effect-platform-worker-shared/WorkerMessaging";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Windows } from "@thomasfosterau/effect-platform-browser";

/** What the two pages say: a number to double, and its double. */
export const Wire = {
  Ask: Schema.Struct({ ask: Schema.Finite }),
  Answer: Schema.Struct({ answer: Schema.Finite }),
};

/** The other page: takes a port from `peer`, and answers each number with its double. */
export const echo = (peer: Windows.PeerLike, origin: string) =>
  Effect.gen(function* () {
    const port = yield* Windows.accept(peer, { targetOrigin: origin, acceptOrigins: [origin] });
    const page = WorkerMessaging.endpoint(port, { send: Wire.Answer, receive: Wire.Ask });
    yield* Stream.runForEach(page.messages, ({ ask }) => page.send({ answer: ask * 2 }));
  });
