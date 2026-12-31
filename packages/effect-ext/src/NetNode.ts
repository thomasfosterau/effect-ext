/**
 * Node's half of `Net`: a {@link Net.HostResolver} over `node:dns`, so
 * `checkUrlResolved` (and `Crawl`'s `PoliteClient`) judge the addresses a
 * name resolves to on a runtime with a private network behind it. Workers
 * builds never import this module.
 *
 * @since 0.11.0
 */
import { lookup } from "node:dns/promises";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HostResolver, UnsafeUrl } from "./Net.ts";

/**
 * A {@link HostResolver} that asks the system resolver (`dns.lookup`, every
 * address, IPv4 and IPv6), as Node's `fetch` does when it connects. A name
 * that does not resolve fails with an `unresolved` `UnsafeUrl`.
 *
 * The client resolves the name again when it connects; to close that window,
 * give the client a `lookup` that returns the addresses checked here.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { checkUrlResolved } from "@thomasfosterau/effect-ext/Net"
 * import { layerResolver } from "@thomasfosterau/effect-ext/NetNode"
 *
 * const refused = await Effect.runPromise(
 *   Effect.flip(checkUrlResolved("http://localhost.localdomain/")).pipe(Effect.provide(layerResolver)),
 * )
 * refused._tag // "UnsafeUrl"
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layerResolver: Layer.Layer<HostResolver> = Layer.succeed(
  HostResolver,
  HostResolver.of({
    resolve: (hostname) =>
      Effect.tryPromise({
        try: () => lookup(hostname, { all: true, verbatim: true }),
        catch: () =>
          new UnsafeUrl({
            url: hostname,
            reason: "unresolved",
            message: `unresolved host '${hostname}'`,
          }),
      }).pipe(Effect.map(Array.map((answer) => answer.address))),
  }),
);
