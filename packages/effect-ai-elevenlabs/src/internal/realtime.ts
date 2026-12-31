/**
 * One Scribe realtime session: audio in and `SegmentUpdate`s out over a scoped
 * WebSocket. ElevenLabs numbers no segments and doesn't say which commit a
 * transcript answers, so `step` tracks both.
 *
 * @module internal/realtime
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { AiError, type TranscriptionModel } from "effect/ai";
import * as Base64 from "effect/encoding/Base64";
import * as Socket from "effect/socket/Socket";
import { annotateCurrentSpan, optionalField } from "@thomasfosterau/effect-ext/AiProvider";
import type { RealtimeHandshake, Service } from "../ElevenLabsClient";
import { concatBytes } from "./audio";
import * as Errors from "./errors";
import * as Wire from "./wire";

/** The settings of one live session, defaults applied. */
export interface SessionOptions {
  readonly model: string;
  readonly languageCode: Option.Option<string>;
  readonly includeTimestamps: boolean;
  readonly commitStrategy: string;
  readonly flushTimeout: Duration.Duration;
}

/** Unsent bytes the WebSocket may hold before the next chunk waits. */
const MAX_BUFFERED_BYTES = 256 * 1024;

/** How often a full WebSocket is asked whether it has drained: it has no event for it. */
const DRAIN_INTERVAL = Duration.millis(20);

/** How long the socket stays quiet, after the closing commit is answered, before the session ends. */
const QUIET_PERIOD = Duration.millis(500);

const makeError = (reason: AiError.AiErrorReason): AiError.AiError =>
  AiError.make({ module: "ElevenLabsTranscriptionModel", method: "transcribeLive", reason });

// ── Audio in ──────────────────────────────────────────────────────────

const PCM_SAMPLE_RATES: ReadonlyArray<number> = [8000, 16000, 22050, 24000, 44100, 48000];

/** The `audio_format` for a neutral format, `None` for one Scribe cannot take. */
const audioFormat = (format: TranscriptionModel.AudioFormat): Option.Option<string> =>
  Match.value(format).pipe(
    Match.when(
      ({ encoding, sampleRate, channels }) =>
        encoding === "pcm16" &&
        (channels === 1 || channels === 2) &&
        Array.contains(PCM_SAMPLE_RATES, sampleRate),
      ({ sampleRate }) => Option.some(`pcm_${sampleRate}`),
    ),
    Match.when({ encoding: "mulaw", sampleRate: 8000, channels: 1 }, () =>
      Option.some("ulaw_8000"),
    ),
    Match.orElse(() => Option.none()),
  );

/**
 * Cuts audio into messages of 100 ms to 1 s, the sizes ElevenLabs asks for,
 * each a whole number of sample frames. A shorter tail is sent as it is.
 */
const chunkAudio =
  (format: TranscriptionModel.AudioFormat) =>
  <E, R>(audio: Stream.Stream<Uint8Array, E, R>): Stream.Stream<Uint8Array, E, R> => {
    const frame = format.channels * (format.encoding === "pcm16" ? 2 : 1);
    const maxBytes = format.sampleRate * frame;
    const minBytes = Math.ceil(format.sampleRate / 10) * frame;
    return audio.pipe(
      Stream.mapAccum(
        () => new Uint8Array(0),
        (carried: Uint8Array, chunk: Uint8Array) => {
          const bytes = concatBytes([carried, chunk]);
          const ready = bytes.length < minBytes ? 0 : bytes.length - (bytes.length % frame);
          const messages = Array.unfold(0, (offset) =>
            offset < ready
              ? Option.some([
                  bytes.subarray(offset, Math.min(offset + maxBytes, ready)),
                  offset + maxBytes,
                ])
              : Option.none(),
          );
          return [bytes.slice(ready), messages];
        },
        {
          onHalt: (carried) => {
            const tail = carried.subarray(0, carried.length - (carried.length % frame));
            return tail.length < frame ? [] : [tail];
          },
        },
      ),
    );
  };

// ── Transcripts out ───────────────────────────────────────────────────

/** Where a session's transcript stands. */
interface State {
  /** The id of the segment being spoken. */
  readonly next: number;
  /** Whether that segment has been reported, and so is owed a final update. */
  readonly open: boolean;
  /** Committed segments whose timestamps are still to come, oldest first. */
  readonly untimed: ReadonlyArray<string>;
  /** Whether the closing commit has been answered. */
  readonly answered: boolean;
}

const initialState: State = { next: 0, open: false, untimed: [], answered: false };

/** Whether every segment reported has had its final update. */
const isSettled = (state: State): boolean =>
  !state.open && Array.isReadonlyArrayEmpty(state.untimed);

const segment = (
  id: string,
  text: string,
  final: boolean,
  times: Pick<TranscriptionModel.SegmentUpdate, "start" | "end"> = {},
): TranscriptionModel.SegmentUpdate => ({ _tag: "SegmentUpdate", id, text, final, ...times });

/** The offset, in seconds, that `pick` prefers of those present. */
const boundOf = (
  offsets: ReadonlyArray<Wire.TranscriptWord["start"]>,
  pick: (self: number, that: number) => number,
): Option.Option<Duration.Duration> =>
  Array.match(Array.filter(offsets, Predicate.isNumber), {
    onEmpty: () => Option.none(),
    onNonEmpty: (present) => Option.some(Duration.seconds(Array.reduce(present, present[0], pick))),
  });

/** When the first timed token starts and the last one ends. */
const timesOf = (
  words: ReadonlyArray<Wire.TranscriptWord>,
): Pick<TranscriptionModel.SegmentUpdate, "start" | "end"> => {
  const spoken = Array.filter(words, (word) => word.type !== "spacing");
  const starts = Array.map(spoken, (word) => word.start);
  const ends = Array.map(spoken, (word) => word.end);
  return {
    ...optionalField("start", boundOf(starts, Order.min(Order.Number))),
    ...optionalField("end", boundOf(ends, Order.max(Order.Number))),
  };
};

type Step = readonly [state: State, updates: ReadonlyArray<TranscriptionModel.SegmentUpdate>];

const onPartial = (state: State, text: string): Step =>
  text === "" && !state.open
    ? [state, []]
    : [{ ...state, open: true }, [segment(`${state.next}`, text, false)]];

/**
 * A commit's transcript. An empty one still closes a segment already reported;
 * a session with timestamps leaves the segment open for the message that
 * repeats the transcript with them.
 */
const onCommitted = (state: State, text: string, timestamps: boolean, closing: boolean): Step => {
  const answered = state.answered || closing;
  if (text === "" && !state.open) {
    return [{ ...state, answered }, []];
  }
  const id = `${state.next}`;
  const untimed = timestamps && text !== "";
  return [
    {
      next: state.next + 1,
      open: false,
      untimed: untimed ? Array.append(state.untimed, id) : state.untimed,
      answered,
    },
    [segment(id, text, !untimed)],
  ];
};

/**
 * A committed transcript repeated with its timestamps. One that repeats none is
 * the commit itself, so that no transcript is lost if Scribe sends only this.
 */
const onTimestamps = (
  state: State,
  message: Wire.RealtimeServerMessage,
  closing: boolean,
): Step => {
  const text = message.text ?? "";
  if (String.isEmpty(text)) {
    return [state, []];
  }
  const finish = (id: string) => [segment(id, text, true, timesOf(message.words ?? []))];
  return Array.match(state.untimed, {
    onEmpty: () => [
      {
        ...state,
        next: state.next + 1,
        open: false,
        answered: state.answered || closing,
      },
      finish(`${state.next}`),
    ],
    onNonEmpty: ([id, ...untimed]) => [{ ...state, untimed }, finish(id)],
  });
};

/**
 * Advances the transcript by one server message. `closing` is whether the
 * closing commit has been sent, so that a commit seen from then on may answer it.
 */
const step = (
  state: State,
  message: Wire.RealtimeServerMessage,
  options: { readonly timestamps: boolean; readonly closing: boolean },
): Step =>
  Match.value(message.message_type).pipe(
    Match.when("partial_transcript", () => onPartial(state, message.text ?? "")),
    Match.when("committed_transcript", () =>
      onCommitted(state, message.text ?? "", options.timestamps, options.closing),
    ),
    Match.when("committed_transcript_with_timestamps", () =>
      onTimestamps(state, message, options.closing),
    ),
    Match.orElse((): Step => [state, []]),
  );

// ── Failures ──────────────────────────────────────────────────────────

/** The failures that answer a closing commit which had no audio left to transcribe. */
const isNothingToCommit = Predicate.or(
  (type: string) => type === "commit_throttled",
  (type: string) => type === "insufficient_audio_activity",
);

/** The reason for a server failure, `None` for a message that is not one. */
const failureReason = (
  message: Wire.RealtimeServerMessage,
  session: Option.Option<string>,
): Option.Option<AiError.AiErrorReason> =>
  Option.map(Option.fromNullishOr(message.error), (description) => {
    const common = {
      description: description === "" ? message.message_type : description,
      metadata: {
        elevenlabs: {
          // Quota and rate-limit reasons have no description of their own.
          errorMessage: description,
          errorType: message.message_type,
          sessionId: Option.getOrNull(session),
        },
      },
    };
    return Match.value(message.message_type).pipe(
      Match.when(
        "auth_error",
        () => new AiError.AuthenticationError({ kind: "InvalidKey", ...common }),
      ),
      Match.when(
        "unaccepted_terms",
        () => new AiError.AuthenticationError({ kind: "InsufficientPermissions", ...common }),
      ),
      Match.when("quota_exceeded", () => new AiError.QuotaExhaustedError(common)),
      Match.when("rate_limited", () => new AiError.RateLimitError(common)),
      Match.whenOr(
        "input_error",
        "invalid_request",
        "chunk_size_exceeded",
        "commit_throttled",
        "insufficient_audio_activity",
        () => new AiError.InvalidRequestError(common),
      ),
      // `transcriber_error`, `queue_overflow`, `resource_exhausted`,
      // `session_time_limit_exceeded`, `error`: a new session may work.
      Match.orElse(() => new AiError.InternalProviderError(common)),
    );
  });

const connectionError = (handshake: RealtimeHandshake, description: string): AiError.AiError =>
  makeError(
    new AiError.NetworkError({
      reason: "TransportError",
      method: "GET",
      url: handshake.url,
      description,
    }),
  );

/**
 * A socket failure in words. The `cause` is read for its message and dropped:
 * it is an event that holds the WebSocket, and so the API key.
 */
const describeSocketError = ({ reason }: Socket.SocketError): string =>
  "cause" in reason &&
  Predicate.hasProperty(reason.cause, "message") &&
  Predicate.isString(reason.cause.message)
    ? `${reason.message}: ${reason.cause.message}`
    : reason.message;

// ── Session ───────────────────────────────────────────────────────────

const bufferedAmount = (ws: Socket.WebSocketLike): number =>
  Predicate.hasProperty(ws, "bufferedAmount") && Predicate.isNumber(ws.bufferedAmount)
    ? ws.bufferedAmount
    : 0;

/** Waits for the WebSocket to drain, so that a slow connection slows the audio down. */
const awaitDrained = (ws: Socket.WebSocketLike): Effect.Effect<void> =>
  Effect.suspend(() =>
    bufferedAmount(ws) <= MAX_BUFFERED_BYTES
      ? Effect.void
      : Effect.andThen(Effect.sleep(DRAIN_INTERVAL), awaitDrained(ws)),
  );

/** Opens the WebSocket, to be closed with the scope. */
const openWebSocket = (
  makeWebSocket: Socket.WebSocketConstructor["Service"],
  handshake: RealtimeHandshake,
) =>
  Effect.acquireRelease(
    Effect.try({
      // With no key there are no headers to send, so a constructor that can't
      // send any (a browser's) works against a proxy that adds the key.
      try: () =>
        Record.isEmptyReadonlyRecord(handshake.headers)
          ? makeWebSocket(handshake.url)
          : makeWebSocket(handshake.url, { headers: { ...handshake.headers } }),
      catch: (cause) =>
        connectionError(
          handshake,
          Predicate.isError(cause) ? cause.message : "The WebSocket could not be created",
        ),
    }),
    (ws) => Effect.sync(() => ws.close(1000)),
  );

const decodeMessage = Schema.decodeEffect(Schema.fromJsonString(Wire.RealtimeServerMessage));
const encodeChunk = Schema.encodeSync(Schema.fromJsonString(Wire.InputAudioChunk));

/** Builds `transcribeLive` over the client's realtime handshake. */
export const transcribeLiveWith =
  (
    client: Service,
    makeWebSocket: Socket.WebSocketConstructor["Service"],
    options: SessionOptions,
  ) =>
  <E, R>({
    audio,
    format,
    language,
  }: TranscriptionModel.TranscribeLiveOptions<E, R>): Stream.Stream<
    TranscriptionModel.SegmentUpdate,
    AiError.AiError | E,
    R
  > =>
    Stream.callback<TranscriptionModel.SegmentUpdate, AiError.AiError | E, R>(
      Effect.fnUntraced(function* (output) {
        const inputFormat = yield* Effect.fromOption(audioFormat(format)).pipe(
          Effect.mapError(() =>
            makeError(
              new AiError.InvalidUserInputError({
                description: `Scribe live transcription takes mono or stereo pcm16 at ${PCM_SAMPLE_RATES.join(", ")} Hz, or 8000 Hz mono mulaw`,
              }),
            ),
          ),
        );
        yield* annotateCurrentSpan({
          provider: { name: "elevenlabs" },
          operation: { name: "speech_to_text" },
          request: { model: options.model },
        });
        const handshake = yield* client.speechToTextRealtime({
          model_id: options.model,
          audio_format: inputFormat,
          commit_strategy: options.commitStrategy,
          include_timestamps: options.includeTimestamps,
          ...optionalField(
            "num_channels",
            Option.liftPredicate(format.channels, (channels) => channels > 1),
          ),
          ...optionalField(
            "language_code",
            Option.orElse(Option.fromUndefinedOr(language), () => options.languageCode),
          ),
        });
        const failConnection = (error: Socket.SocketError) =>
          connectionError(handshake, describeSocketError(error));

        const ws = yield* openWebSocket(makeWebSocket, handshake);
        const socket = yield* Socket.fromWebSocket(Effect.succeed(ws), { disableReconnects: true });
        const writer = yield* socket.writer;
        const { pull } = yield* Effect.mapError(socket.reader, failConnection);

        const send = (chunk: Uint8Array, isCommit: boolean) =>
          awaitDrained(ws).pipe(
            Effect.andThen(
              writer.write(
                encodeChunk(
                  Wire.InputAudioChunk.make({
                    audio_base_64: Base64.encode(chunk),
                    isCommit,
                    sample_rate: format.sampleRate,
                  }),
                ),
              ),
            ),
            Effect.mapError(failConnection),
          );

        const session = yield* Ref.make(Option.none<string>());
        const transcript = yield* Ref.make(initialState);
        const sent = yield* Ref.make(false);
        const closing = yield* Ref.make(false);

        // Commits what the server has not committed itself, then gives the
        // last transcripts `flushTimeout` to arrive. A server that has settled
        // every segment by then had nothing to say to the commit.
        const flush = Effect.gen(function* () {
          yield* Ref.set(closing, true);
          yield* send(new Uint8Array(0), true);
          yield* Effect.sleep(options.flushTimeout);
          const state = yield* Ref.get(transcript);

          return state.next > 0 && isSettled(state)
            ? yield* Queue.end(output)
            : yield* connectionError(
                handshake,
                `Transcripts were still due ${Duration.format(options.flushTimeout)} after the audio ended`,
              );
        });

        yield* chunkAudio(format)(audio).pipe(
          Stream.runForEach((chunk) => Effect.andThen(Ref.set(sent, true), send(chunk, false))),
          Effect.andThen(Ref.get(sent)),
          Effect.flatMap((hasAudio) => (hasAudio ? flush : Queue.end(output))),
          Effect.catchCause((cause) => Queue.failCause(output, cause)),
          Effect.forkScoped,
        );

        const receive = Effect.fnUntraced(function* (frame: Uint8Array | string) {
          const message = yield* Effect.mapError(
            decodeMessage(Predicate.isString(frame) ? frame : new TextDecoder().decode(frame)),
            Errors.mapSchemaError("transcribeLive"),
          );
          const sessionId = Option.fromNullishOr(message.session_id);
          if (Option.isSome(sessionId)) {
            yield* Ref.set(session, sessionId);
            yield* annotateCurrentSpan({ response: { id: sessionId.value } });
          }
          const isClosing = yield* Ref.get(closing);
          const failure = failureReason(message, yield* Ref.get(session));
          if (Option.isNone(failure)) {
            const updates = yield* Ref.modify(transcript, (state) => {
              const [next, reported] = step(state, message, {
                timestamps: options.includeTimestamps,
                closing: isClosing,
              });
              return [reported, next];
            });
            return yield* Queue.offerAll(output, updates);
          }

          return isClosing && isNothingToCommit(message.message_type)
            ? yield* Ref.update(transcript, (state) => ({ ...state, answered: true }))
            : yield* makeError(failure.value);
        });

        // A commit seen after the closing one was sent may have been the
        // server's own, already on its way, so the session ends only once the
        // socket has also gone quiet or the server has closed it.
        const readNext = Effect.gen(function* () {
          const state = yield* Ref.get(transcript);
          const frames = yield* state.answered && isSettled(state)
            ? pull.pipe(Effect.timeoutOption(QUIET_PERIOD), Effect.orElseSucceed(Option.none))
            : Effect.asSome(Effect.mapError(pull, failConnection));
          yield* Effect.forEach(Option.getOrElse(frames, Array.empty), receive, {
            concurrency: 1,
            discard: true,
          });

          return Option.isSome(frames);
        });
        yield* Effect.repeat(readNext, { while: (hasMore) => hasMore });
        yield* Queue.end(output);
      }),
    );
