import { assert, describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AiError, TranscriptionModel } from "effect/ai";
import * as Base64 from "effect/encoding/Base64";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";
import * as ElevenLabsClient from "../src/ElevenLabsClient";
import * as ElevenLabsTranscriptionModel from "../src/ElevenLabsTranscriptionModel";
import { expectFailureInstanceOf } from "./helpers/effect";
import { type FakeSocket, makeServer, type OnChunk, type ServerMessage } from "./helpers/websocket";

/** Replies to the closing commit and closes, saying nothing before it. */
const onCommit =
  (...messages: ReadonlyArray<ServerMessage>): OnChunk =>
  (chunk, socket) => {
    if (chunk.isCommit) {
      socket.reply(...messages);
      socket.serverClose();
    }
  };

const partial = (text: string): ServerMessage => ({ message_type: "partial_transcript", text });
const committed = (text: string): ServerMessage => ({ message_type: "committed_transcript", text });
const timed = (text: string, words: ReadonlyArray<Schema.Json>): ServerMessage => ({
  message_type: "committed_transcript_with_timestamps",
  text,
  words,
});

// ── Running a session ─────────────────────────────────────────────────

const pcm16: TranscriptionModel.AudioFormat = { encoding: "pcm16", sampleRate: 16000, channels: 1 };

/** `ms` of 16 kHz mono pcm16. */
const silence = (ms: number): Uint8Array => new Uint8Array(ms * 32);

const transcribe = (
  server: { readonly layer: Layer.Layer<Socket.WebSocketConstructor> },
  options: {
    readonly audio?: Stream.Stream<Uint8Array>;
    readonly format?: TranscriptionModel.AudioFormat;
    readonly language?: string;
    readonly settings?: ElevenLabsTranscriptionModel.RealtimeSettings;
    readonly client?: ElevenLabsClient.Options;
  } = {},
) =>
  TranscriptionModel.transcribeLive({
    audio: options.audio ?? Stream.make(silence(200)),
    format: options.format ?? pcm16,
    language: options.language,
  }).pipe(
    Stream.provide(
      ElevenLabsTranscriptionModel.layerRealtime(options.settings).pipe(
        Layer.provide([
          ElevenLabsClient.layer(options.client ?? { apiKey: Redacted.make("test-key") }).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
          server.layer,
        ]),
      ),
    ),
  );

const failure = (stream: Stream.Stream<unknown, AiError.AiError>) =>
  Effect.map(
    expectFailureInstanceOf(Stream.runDrain(stream), AiError.AiError),
    (error) => error.reason,
  );

const first = (sockets: ReadonlyArray<FakeSocket>): FakeSocket => {
  const socket = sockets[0];
  assert(socket !== undefined, "expected a WebSocket");
  return socket;
};

describe("ElevenLabsTranscriptionModel.layerRealtime", () => {
  it.effect("replays partial, committed and timestamped transcripts as segment updates", () =>
    Effect.gen(function* () {
      const server = makeServer((chunk, socket) => {
        if (!chunk.isCommit) {
          socket.reply(
            { message_type: "session_started", session_id: "s1", config: {} },
            partial(""),
            partial("hello"),
            partial("hello wor"),
            committed("hello world"),
            // The next phrase starts before the first one's timestamps arrive.
            partial("good"),
            timed("hello world", [
              { text: "hello", start: 0.5, end: 0.8, type: "word" },
              { text: " ", start: 0.8, end: 9, type: "spacing" },
              { text: "world", start: 0.9, end: 1.25, type: "word" },
            ]),
            { message_type: "a_later_addition", text: "ignored" },
          );
        } else {
          socket.reply(committed("goodbye"), timed("goodbye", []));
          socket.serverClose();
        }
      });

      const updates = yield* Stream.runCollect(
        transcribe(server, { settings: { includeTimestamps: true } }),
      );

      expect(updates).toStrictEqual([
        { _tag: "SegmentUpdate", id: "0", text: "hello", final: false },
        { _tag: "SegmentUpdate", id: "0", text: "hello wor", final: false },
        { _tag: "SegmentUpdate", id: "0", text: "hello world", final: false },
        { _tag: "SegmentUpdate", id: "1", text: "good", final: false },
        {
          _tag: "SegmentUpdate",
          id: "0",
          text: "hello world",
          final: true,
          start: Duration.millis(500),
          end: Duration.millis(1250),
        },
        { _tag: "SegmentUpdate", id: "1", text: "goodbye", final: false },
        { _tag: "SegmentUpdate", id: "1", text: "goodbye", final: true },
      ]);
    }),
  );

  it.effect("sends the key in the handshake headers and never in the URL", () =>
    Effect.gen(function* () {
      const server = makeServer(onCommit(committed("hi")));

      const updates = yield* Stream.runCollect(
        transcribe(server, { language: "fr", settings: { languageCode: "en" } }),
      );

      expect(updates).toStrictEqual([{ _tag: "SegmentUpdate", id: "0", text: "hi", final: true }]);
      const { url, options } = first(server.sockets);
      expect(url).not.toContain("test-key");
      const parsed = new URL(url);
      expect(`${parsed.origin}${parsed.pathname}`).toBe(
        "wss://api.elevenlabs.io/v1/speech-to-text/realtime",
      );
      expect(Record.fromEntries(parsed.searchParams)).toStrictEqual({
        model_id: "scribe_v3_live",
        audio_format: "pcm_16000",
        commit_strategy: "vad",
        include_timestamps: "false",
        language_code: "fr",
      });
      expect(options).toStrictEqual(Option.some({ headers: { "xi-api-key": "test-key" } }));
    }),
  );

  it.effect("follows apiUrl, and passes no options when there are no headers to send", () =>
    Effect.gen(function* () {
      const server = makeServer(onCommit(committed("hi")));

      yield* Stream.runDrain(
        transcribe(server, { client: { apiUrl: "http://localhost:8787/elevenlabs" } }),
      );

      const { url, options } = first(server.sockets);
      expect(url).toMatch(/^ws:\/\/localhost:8787\/elevenlabs\/v1\/speech-to-text\/realtime\?/);
      expect(options).toStrictEqual(Option.none());
    }),
  );

  it.effect("sends audio in frame-aligned messages of 100 ms to 1 s, then an empty commit", () =>
    Effect.gen(function* () {
      const server = makeServer(onCommit(committed("")));
      const audio = Uint8Array.from({ length: 32 * 2310 + 1 }, (_, index) => index % 251);

      yield* Stream.runDrain(
        transcribe(server, {
          // 10 ms, split inside a sample, then the rest at once, ending inside one.
          audio: Stream.make(audio.subarray(0, 321), audio.subarray(321)),
        }),
      );

      const { sent } = first(server.sockets);
      expect(sent.map((chunk) => chunk.isCommit)).toStrictEqual([false, false, false, true]);
      expect(sent.map((chunk) => chunk.sample_rate)).toStrictEqual([16000, 16000, 16000, 16000]);
      const bytes = sent
        .map((chunk) => Base64.decode(chunk.audio_base_64))
        .map((result) => globalThis.Array.from(Result.getOrElse(result, () => Uint8Array.of())));
      expect(bytes.map((chunk) => chunk.length)).toStrictEqual([32000, 32000, 9920, 0]);
      expect(bytes.flat()).toStrictEqual(globalThis.Array.from(audio.subarray(0, 32 * 2310)));
    }),
  );

  it.effect("sends 8 kHz mulaw as ulaw_8000, one byte a sample", () =>
    Effect.gen(function* () {
      const server = makeServer(onCommit(committed("hi")));
      yield* Stream.runDrain(
        transcribe(server, {
          format: { encoding: "mulaw", sampleRate: 8000, channels: 1 },
          audio: Stream.make(new Uint8Array(8001)),
        }),
      );
      const { sent, url } = first(server.sockets);
      expect(new URL(url).searchParams.get("audio_format")).toBe("ulaw_8000");
      expect(sent.map((chunk) => chunk.audio_base_64.length)).toStrictEqual([10668, 4, 0]);
    }),
  );

  it.effect("finishes a segment that only the timestamped message reports", () =>
    Effect.gen(function* () {
      const server = makeServer(
        onCommit(timed("hi", [{ text: "hi", start: 1, end: 2, type: "word" }])),
      );
      const updates = yield* Stream.runCollect(
        transcribe(server, { settings: { includeTimestamps: true } }),
      );
      expect(updates).toStrictEqual([
        {
          _tag: "SegmentUpdate",
          id: "0",
          text: "hi",
          final: true,
          start: Duration.seconds(1),
          end: Duration.seconds(2),
        },
      ]);
    }),
  );

  it.effect("fails with a NetworkError for an apiUrl that is not a URL", () =>
    Effect.gen(function* () {
      const server = makeServer(() => {});
      const reason = yield* failure(transcribe(server, { client: { apiUrl: "http://[" } }));
      expect(reason).toMatchObject({ _tag: "NetworkError", reason: "InvalidUrlError" });
      expect(server.sockets).toHaveLength(0);
    }),
  );

  it.effect("refuses a format Scribe cannot take, without connecting", () =>
    Effect.gen(function* () {
      const server = makeServer(() => {});
      const reasons = yield* Effect.forEach(
        [
          { encoding: "alaw", sampleRate: 8000, channels: 1 },
          { encoding: "mulaw", sampleRate: 16000, channels: 1 },
          { encoding: "pcm16", sampleRate: 11025, channels: 1 },
          { encoding: "pcm16", sampleRate: 16000, channels: 3 },
        ] as const,
        (format) => failure(transcribe(server, { format })),
        { concurrency: 1 },
      );
      expect(Array.dedupe(reasons.map((reason) => reason._tag))).toStrictEqual([
        "InvalidUserInputError",
      ]);
      expect(server.sockets).toHaveLength(0);
    }),
  );

  it.effect("ends without a commit when there was no audio", () =>
    Effect.gen(function* () {
      const server = makeServer(() => {});
      const updates = yield* Stream.runCollect(transcribe(server, { audio: Stream.empty }));
      expect(updates).toStrictEqual([]);
      expect(first(server.sockets).sent).toStrictEqual([]);
      expect(first(server.sockets).closedWith).toStrictEqual([Option.some(1000)]);
    }),
  );

  it.effect("closes the socket when the consumer is interrupted", () =>
    Effect.gen(function* () {
      const server = makeServer((_, socket) => socket.reply(partial("hel")));
      const fiber = yield* transcribe(server, {
        audio: Stream.concat(Stream.make(silence(200)), Stream.never),
      }).pipe(Stream.runDrain, Effect.forkChild);
      yield* TestClock.adjust("1 second");
      expect(first(server.sockets).closedWith).toStrictEqual([]);

      yield* Fiber.interrupt(fiber);
      expect(first(server.sockets).closedWith).toStrictEqual([Option.some(1000)]);
    }),
  );

  it.effect("stops pulling audio while the socket has not drained", () =>
    Effect.gen(function* () {
      const server = makeServer((chunk, socket) => {
        socket.bufferedAmount += chunk.audio_base_64.length;
      });
      let pulled = 0;
      const audio = Stream.fromEffectRepeat(
        Effect.sync(() => {
          pulled += 1;
          return silence(1000);
        }),
      );
      const fiber = yield* transcribe(server, { audio }).pipe(Stream.runDrain, Effect.forkChild);

      // Each second is about 43 kB of base64: the seventh passes 256 KiB.
      yield* TestClock.adjust("1 minute");
      const socket = first(server.sockets);
      expect(socket.sent).toHaveLength(7);
      expect(pulled).toBe(8);

      socket.bufferedAmount = 0;
      yield* TestClock.adjust("1 minute");
      expect(socket.sent).toHaveLength(14);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("waits for the audio after a commit of the server's own", () =>
    Effect.gen(function* () {
      const server = makeServer((chunk, socket) => {
        if (chunk.isCommit) {
          // Voice activity detection had committed this just before.
          socket.reply(committed("one"));
        }
      });
      const fiber = yield* transcribe(server).pipe(Stream.runCollect, Effect.forkChild);
      yield* TestClock.adjust("400 millis");
      const socket = first(server.sockets);
      socket.reply(partial("tw"));
      yield* TestClock.adjust("5 seconds");
      expect(fiber.pollUnsafe()).toBeUndefined();
      socket.reply(committed("two"));
      yield* TestClock.adjust("500 millis");

      const updates = yield* Fiber.join(fiber);
      expect(updates.map(({ id, text, final }) => [id, text, final])).toStrictEqual([
        ["0", "one", true],
        ["1", "tw", false],
        ["1", "two", true],
      ]);
      expect(socket.closedWith).toStrictEqual([Option.some(1000)]);
    }),
  );

  it.effect("retracts a segment whose commit came back empty", () =>
    Effect.gen(function* () {
      const server = makeServer(onCommit(partial("uh"), committed("")));
      const updates = yield* Stream.runCollect(
        transcribe(server, { settings: { includeTimestamps: true } }),
      );
      expect(updates.map(({ id, text, final }) => [id, text, final])).toStrictEqual([
        ["0", "uh", false],
        ["0", "", true],
      ]);
    }),
  );

  it.effect("ends when the closing commit is refused for having nothing to commit", () =>
    Effect.gen(function* () {
      const texts = yield* Effect.forEach(
        ["commit_throttled", "insufficient_audio_activity"],
        (type) => {
          const server = makeServer((chunk, socket) => {
            if (chunk.isCommit) {
              socket.reply({ message_type: type, error: "too little audio" });
              socket.serverClose();
            } else {
              socket.reply(committed("all of it"));
            }
          });
          return Stream.runCollect(Stream.map(transcribe(server), (update) => update.text));
        },
        { concurrency: 1 },
      );
      expect(texts).toStrictEqual([["all of it"], ["all of it"]]);
    }),
  );

  it.effect("ends after flushTimeout when the commit goes unanswered but nothing is due", () =>
    Effect.gen(function* () {
      const server = makeServer((chunk, socket) => {
        if (!chunk.isCommit) {
          socket.reply(committed("all of it"));
        }
      });
      const fiber = yield* transcribe(server, { settings: { flushTimeout: "3 seconds" } }).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(fiber)).toHaveLength(1);
    }),
  );

  it.effect("fails with a retryable error when transcripts are still due after flushTimeout", () =>
    Effect.gen(function* () {
      const server = makeServer((_, socket) => socket.reply(partial("hel")));
      const fiber = yield* failure(
        transcribe(server, { settings: { flushTimeout: "3 seconds" } }),
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("3 seconds");
      const reason = yield* Fiber.join(fiber);
      expect(reason._tag).toBe("NetworkError");
      expect(reason.isRetryable).toBe(true);
    }),
  );

  it.effect("maps each server failure to the AiError reason that fits it", () =>
    Effect.gen(function* () {
      const mapped = yield* Effect.forEach(
        [
          "auth_error",
          "unaccepted_terms",
          "quota_exceeded",
          "rate_limited",
          "input_error",
          "commit_throttled",
          "session_time_limit_exceeded",
        ],
        (type) =>
          Effect.gen(function* () {
            const server = makeServer((_, socket) => {
              socket.reply(
                { message_type: "session_started", session_id: "s1" },
                { message_type: type, error: "what went wrong" },
              );
              socket.serverClose(1008);
            });
            const reason = yield* failure(
              transcribe(server, { audio: Stream.concat(Stream.make(silence(200)), Stream.never) }),
            );

            expect(reason).toMatchObject({
              metadata: {
                elevenlabs: { errorMessage: "what went wrong", errorType: type, sessionId: "s1" },
              },
            });
            return [type, reason._tag, reason.isRetryable];
          }),
        { concurrency: 1 },
      );
      expect(mapped).toStrictEqual([
        ["auth_error", "AuthenticationError", false],
        ["unaccepted_terms", "AuthenticationError", false],
        ["quota_exceeded", "QuotaExhaustedError", false],
        ["rate_limited", "RateLimitError", true],
        ["input_error", "InvalidRequestError", false],
        ["commit_throttled", "InvalidRequestError", false],
        ["session_time_limit_exceeded", "InternalProviderError", true],
      ]);
    }),
  );

  it.effect("maps an undecodable message to an InvalidOutputError", () =>
    Effect.gen(function* () {
      const server = makeServer((_, socket) =>
        socket.reply({ message_type: "partial_transcript", text: 42 }),
      );
      const reason = yield* failure(transcribe(server));
      expect(reason._tag).toBe("InvalidOutputError");
    }),
  );

  it.effect(
    "maps a dropped or refused connection to a retryable NetworkError without the key",
    () =>
      Effect.gen(function* () {
        const dropped = yield* failure(
          transcribe(makeServer((_, socket) => socket.serverClose(1011, "restarting"))),
        );
        expect(dropped).toMatchObject({ _tag: "NetworkError", description: "1011: restarting" });
        expect(dropped.isRetryable).toBe(true);

        const refused = yield* failure(
          transcribe(
            makeServer((_, socket) => socket.serverError("Unexpected server response: 502")),
          ),
        );
        expect(refused).toMatchObject({
          _tag: "NetworkError",
          description: expect.stringContaining("Unexpected server response: 502"),
        });
      }),
  );

  it.effect("fails when the WebSocket constructor cannot send headers", () =>
    Effect.gen(function* () {
      const reason = yield* failure(transcribe({ layer: Socket.layerWebSocketConstructorGlobal }));
      expect(reason).toMatchObject({
        _tag: "NetworkError",
        description: expect.stringContaining("not supported by the global WebSocket"),
      });
    }),
  );

  it.effect("still transcribes recordings, with the batch settings", () =>
    Effect.gen(function* () {
      const models: Array<unknown> = [];
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const form = await new Request(input, init).formData();
        models.push(form.get("model_id"));
        return Response.json({ text: "hello" });
      };
      const model = yield* ElevenLabsTranscriptionModel.makeRealtime({
        recordings: { modelId: "scribe_v2" },
      });
      const { text } = yield* model
        .transcribe({ audio: { mediaType: "audio/mpeg", data: Uint8Array.of(1) } })
        .pipe(Effect.provideService(FetchHttpClient.Fetch, fetch));
      expect(text).toBe("hello");
      expect(models).toStrictEqual(["scribe_v2"]);
    }).pipe(
      Effect.provide([
        ElevenLabsClient.layer({}).pipe(Layer.provide(FetchHttpClient.layer)),
        makeServer(() => {}).layer,
      ]),
    ),
  );
});
