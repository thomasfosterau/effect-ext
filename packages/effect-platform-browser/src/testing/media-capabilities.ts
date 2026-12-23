/**
 * Scripted media capabilities for tests of code that uses `MediaCapabilities`
 * (from `@thomasfosterau/effect-platform-worker-shared`): {@link layer}
 * provides the real adapter over the answers a test gives.
 *
 * @since 0.15.0
 */
import * as Layer from "effect/Layer";
import {
  type Capability,
  make as makeMediaCapabilities,
  MediaCapabilities,
  type MediaCapabilitiesService,
} from "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities";

/**
 * How the agent answers: `decoding` and `encoding` take a configuration, and
 * by default handle everything smoothly and efficiently. `supported: false`
 * removes the API.
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly decoding?: (configuration: MediaDecodingConfiguration) => Capability;
  readonly encoding?: (configuration: MediaEncodingConfiguration) => Capability;
}

const everything = (): Capability => ({ supported: true, smooth: true, powerEfficient: true });

/**
 * Builds a `MediaCapabilities` service that gives the scripted answers.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestMediaCapabilities } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const capabilities = TestMediaCapabilities.make()
 * const audio = { contentType: "audio/webm; codecs=opus" }
 * Effect.runPromise(capabilities.encodingInfo({ type: "record", audio })).then(console.log)
 * // { supported: true, smooth: true, powerEfficient: true }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): MediaCapabilitiesService => {
  const { supported = true, decoding = everything, encoding = everything } = options ?? {};
  return makeMediaCapabilities(
    supported
      ? {
          decodingInfo: (configuration) => Promise.resolve(decoding(configuration)),
          encodingInfo: (configuration) => Promise.resolve(encoding(configuration)),
        }
      : undefined,
  );
};

/**
 * Provides `MediaCapabilities` with the scripted answers.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaCapabilities } from "@thomasfosterau/effect-platform-worker-shared"
 * import { TestMediaCapabilities } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const audio = { contentType: "audio/flac" }
 * const jerky = { supported: true, smooth: false, powerEfficient: false }
 * const program = MediaCapabilities.decodingInfo({ type: "file", audio })
 * Effect.runPromise(
 *   Effect.provide(program, TestMediaCapabilities.layer({ decoding: () => jerky })),
 * ).then((info) => console.log(info.smooth)) // false
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<never> =>
  Layer.sync(MediaCapabilities, () => make(options));
