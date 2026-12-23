/**
 * The Media Capabilities API, from a window or any worker: whether the agent
 * can decode or encode a codec at a given size and rate, whether smoothly,
 * and whether efficiently. Ask before choosing what to record or play.
 *
 * {@link MediaCapabilities} is a context reference that defaults, on first
 * read, to the ambient `navigator.mediaCapabilities`, so a page or a worker
 * needs no layer.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ambient, tryPlatform } from "./PlatformAdapter.ts";

/**
 * What the agent says of a configuration: whether it can handle it at all,
 * and if so whether without dropping frames and without draining the
 * battery.
 *
 * @since 0.15.0
 * @category models
 */
export interface Capability {
  readonly supported: boolean;
  readonly smooth: boolean;
  readonly powerEfficient: boolean;
}

/**
 * The slice of `navigator.mediaCapabilities` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface MediaCapabilitiesLike {
  decodingInfo(configuration: MediaDecodingConfiguration): Promise<Capability>;
  encodingInfo(configuration: MediaEncodingConfiguration): Promise<Capability>;
}

/**
 * Why there is no answer.
 *
 * - `Unsupported` — the agent has no Media Capabilities API.
 * - `InvalidRequest` — the configuration is not one: a `contentType` that is
 *   not a single codec, neither audio nor video, a rate of zero.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type MediaCapabilitiesErrorReason = "Unsupported" | "InvalidRequest" | "Failed";

/**
 * A question the agent did not answer.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { make } from "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities"
 *
 * const audio = { contentType: "audio/mp4; codecs=mp4a.40.2" }
 * Effect.runPromise(Effect.flip(make().decodingInfo({ type: "file", audio }))).then((error) =>
 *   console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class MediaCapabilitiesError extends Schema.TaggedError<
  MediaCapabilitiesError,
  { readonly brand: unique symbol }
>()("MediaCapabilitiesError", {
  reason: Schema.Literals(["Unsupported", "InvalidRequest", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * The operations {@link MediaCapabilities} offers.
 *
 * @since 0.15.0
 * @category services
 */
export interface MediaCapabilitiesService {
  /** Whether the agent has the API. */
  readonly supported: boolean;
  /** How well the agent plays a configuration. */
  readonly decodingInfo: (
    configuration: MediaDecodingConfiguration,
  ) => Effect.Effect<Capability, MediaCapabilitiesError>;
  /** How well the agent records or sends a configuration. */
  readonly encodingInfo: (
    configuration: MediaEncodingConfiguration,
  ) => Effect.Effect<Capability, MediaCapabilitiesError>;
}

const failure = (reason: MediaCapabilitiesErrorReason, cause: unknown): MediaCapabilitiesError =>
  new MediaCapabilitiesError({ reason, cause, message: `media capabilities: ${reason}` });

const REJECTIONS = {
  TypeError: "InvalidRequest",
} as const satisfies Record<string, MediaCapabilitiesErrorReason>;

const ask = (query: () => Promise<Capability>): Effect.Effect<Capability, MediaCapabilitiesError> =>
  Effect.map(
    tryPlatform(query, REJECTIONS, "Failed", failure),
    ({ supported, smooth, powerEfficient }) => ({ supported, smooth, powerEfficient }),
  );

/**
 * Builds a {@link MediaCapabilitiesService} over a `mediaCapabilities`;
 * without one, every question fails `Unsupported`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { make } from "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities"
 *
 * const capabilities = make({
 *   decodingInfo: () => Promise.resolve({ supported: true, smooth: true, powerEfficient: false }),
 *   encodingInfo: () => Promise.resolve({ supported: false, smooth: false, powerEfficient: false }),
 * })
 * const audio = { contentType: "audio/mp4; codecs=mp4a.40.2" }
 * Effect.runPromise(capabilities.decodingInfo({ type: "file", audio })).then(console.log)
 * // { supported: true, smooth: true, powerEfficient: false }
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (platform?: MediaCapabilitiesLike): MediaCapabilitiesService =>
  Option.match(Option.fromUndefinedOr(platform), {
    onNone: () => ({
      supported: false,
      decodingInfo: () => Effect.fail(failure("Unsupported", undefined)),
      encodingInfo: () => Effect.fail(failure("Unsupported", undefined)),
    }),
    onSome: (self) => ({
      supported: true,
      decodingInfo: (configuration) => ask(() => self.decodingInfo(configuration)),
      encodingInfo: (configuration) => ask(() => self.encodingInfo(configuration)),
    }),
  });

/**
 * What the current context can decode and encode. Defaults to the ambient
 * `navigator.mediaCapabilities`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { MediaCapabilities } from "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities"
 *
 * const program = MediaCapabilities.use(({ supported }) => Effect.succeed(supported))
 * Effect.runPromise(program).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category references
 */
export const MediaCapabilities: Context.Reference<MediaCapabilitiesService> =
  /*#__PURE__*/ Context.Reference(
    "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities",
    {
      defaultValue: () =>
        make(
          Option.getOrUndefined(
            ambient((global): MediaCapabilitiesLike => global.navigator.mediaCapabilities),
          ),
        ),
    },
  );

/**
 * How well the agent plays `configuration`: a `"file"`, a `"media-source"`
 * or a `"webrtc"` stream, with its `audio`, its `video`, or both.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { decodingInfo } from "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities"
 *
 * const video = {
 *   contentType: "video/webm; codecs=av01.0.08M.08",
 *   width: 1920,
 *   height: 1080,
 *   bitrate: 4_000_000,
 *   framerate: 30,
 * }
 * const program = decodingInfo({ type: "file", video }).pipe(
 *   Effect.map((info) => (info.smooth ? "av1" : "h264")),
 *   Effect.orElseSucceed(() => "h264"),
 * )
 * Effect.runPromise(program).then(console.log) // "h264" under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const decodingInfo = (
  configuration: MediaDecodingConfiguration,
): Effect.Effect<Capability, MediaCapabilitiesError> =>
  MediaCapabilities.use((self) => self.decodingInfo(configuration));

/**
 * How well the agent encodes `configuration`: to `"record"` with a
 * `MediaRecorder`, or to send over `"webrtc"`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { encodingInfo } from "@thomasfosterau/effect-platform-worker-shared/MediaCapabilities"
 *
 * const audio = { contentType: "audio/webm; codecs=opus" }
 * const program = encodingInfo({ type: "record", audio }).pipe(
 *   Effect.map((info) => info.supported),
 *   Effect.orElseSucceed(() => false),
 * )
 * Effect.runPromise(program).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const encodingInfo = (
  configuration: MediaEncodingConfiguration,
): Effect.Effect<Capability, MediaCapabilitiesError> =>
  MediaCapabilities.use((self) => self.encodingInfo(configuration));
