/**
 * The models of `WorkersAiRun`, over a fake `env.AI` and over REST: what each
 * sends, how it reads the answer, and what a failure comes to.
 *
 * @module tests/unit/workers-ai-run
 */

import { describe, expect, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { EmbeddingModel, TranscriptionModel } from "effect/ai";
import * as Base64 from "effect/encoding/Base64";
import * as ImageModel from "@thomasfosterau/effect-ext/ImageModel";
import * as RerankerModel from "@thomasfosterau/effect-ext/RerankerModel";
import * as SpeechModel from "@thomasfosterau/effect-ext/SpeechModel";
import { withGatewayOptions } from "@thomasfosterau/effect-ai-cloudflare/Gateway";
import {
  type BindingOptions,
  embeddingLayer,
  imageLayer,
  layer as bindingLayer,
  layerUrl,
  layerUrlConfig,
  type RunBinding,
  rerankerLayer,
  speechLayer,
  transcriptionLayer,
} from "@thomasfosterau/effect-ai-cloudflare/WorkersAiRun";
import { account, stubHttp, stubRuns } from "./helpers/workers-ai";

const models = Layer.mergeAll(
  embeddingLayer({ model: "@cf/baai/bge-m3" }),
  rerankerLayer(),
  transcriptionLayer({ input: { vad_filter: true } }),
  speechLayer({ voice: "luna" }),
  imageLayer({ input: { steps: 8 } }),
);

/** Every model over an `env.AI` that gives `answers` in turn. */
const overBinding = (
  answers: ReadonlyArray<Response>,
  options: Omit<BindingOptions, "ai"> = {},
) => {
  const { ai, runs } = stubRuns((index) => answers[index] ?? Response.error());
  return { runs, layer: Layer.provide(models, bindingLayer({ ai, ...options })) };
};

const rerank = RerankerModel.rerank({ query: "needle", documents: ["hay", "needles"], topN: 1 });

const ranking: Schema.Json = { response: [{ id: 1, score: 0.93 }] };

const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16);
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const transcribe = (data: string | Uint8Array | URL, language?: string) =>
  TranscriptionModel.transcribe({ audio: { mediaType: "audio/mpeg", data }, language });

const speak = (format?: string) =>
  Effect.map(
    SpeechModel.generate({ text: "Hi", ...(format === undefined ? undefined : { format }) }),
    ({ mediaType }) => mediaType,
  );

const refusal = (status: number, internalCode: number, headers?: Record<string, string>) =>
  Response.json(
    { internalCode, description: "why", name: "Error" },
    { status, ...(headers === undefined ? undefined : { headers }) },
  );

describe("WorkersAiRun over env.AI", () => {
  it.effect("reranks, and carries the gateway's controls and log", () => {
    const { layer, runs } = overBinding(
      [Response.json(ranking, { headers: { "cf-aig-log-id": "log-1" } })],
      { gatewayId: "website", requestOptions: { collectLog: false } },
    );
    return Effect.gen(function* () {
      const response = yield* withGatewayOptions(rerank, {
        cacheTtl: "2 minutes",
        maxAttempts: 3,
        metadata: { team: "search" },
      });
      expect(response).toMatchObject({
        results: [{ index: 1, relevanceScore: 0.93 }],
        usage: { inputTokens: undefined },
        metadata: { cloudflare: { gateway: [{ logId: "log-1" }] } },
      });
      expect(runs).toMatchObject([
        {
          model: "@cf/baai/bge-reranker-base",
          input: { query: "needle", contexts: [{ text: "hay" }, { text: "needles" }], top_k: 1 },
          options: { returnRawResponse: true },
        },
      ]);
      expect(runs[0]?.options.gateway).toStrictEqual({
        id: "website",
        collectLog: false,
        cacheTtl: 120,
        metadata: { team: "search" },
        retries: { maxAttempts: 3 },
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("embeds, with no gateway and no usage", () => {
    const { layer, runs } = overBinding([
      Response.json({
        data: [
          [1, 2],
          [3, 4],
        ],
        pooling: "cls",
      }),
    ]);
    return Effect.gen(function* () {
      const { embeddings, usage } = yield* EmbeddingModel.EmbeddingModel.use((model) =>
        model.embedMany(["a", "b"]),
      );
      expect(embeddings.map(({ vector }) => vector)).toStrictEqual([
        [1, 2],
        [3, 4],
      ]);
      expect(usage.inputTokens).toBeUndefined();
      expect(runs).toMatchObject([{ model: "@cf/baai/bge-m3", input: { text: ["a", "b"] } }]);
      expect(runs[0]?.options).not.toHaveProperty("gateway");
    }).pipe(Effect.provide(layer));
  });

  it.effect("transcribes bytes and base64, but not a URL", () => {
    const { layer, runs } = overBinding([
      Response.json({
        text: "Hello there.",
        transcription_info: { language: "en", duration: 1.5 },
        segments: [
          { text: "Hello there.", start: 0, end: 1.25 },
          { start: 1.25, end: 1.5 },
          { text: "no times" },
        ],
      }),
      Response.json({ text: "Bonjour." }),
    ]);
    return Effect.gen(function* () {
      expect(yield* transcribe(Uint8Array.of(1, 2, 3))).toMatchObject({
        text: "Hello there.",
        language: "en",
        duration: Duration.millis(1500),
        segments: [
          { text: "Hello there.", start: Duration.zero, end: Duration.millis(1250) },
          { text: "", start: Duration.millis(1250), end: Duration.millis(1500) },
        ],
        usage: { audioDuration: Duration.millis(1500) },
      });
      expect(yield* transcribe("AQID", "fr")).not.toHaveProperty("segments");
      expect(runs.map(({ input }) => input)).toStrictEqual([
        { vad_filter: true, audio: "AQID" },
        { vad_filter: true, audio: "AQID", language: "fr" },
      ]);
      const refused = yield* Effect.flip(transcribe(new URL("https://example.com/a.mp3")));
      expect(refused.reason).toMatchObject({ _tag: "InvalidUserInputError" });
      expect(runs).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("speaks in the format asked for", () => {
    const audio = Uint8Array.of(1, 2, 3);
    const { layer, runs } = overBinding([
      new Response(audio, { headers: { "content-type": "Audio/MPEG; charset=binary" } }),
      new Response(audio),
      new Response(audio),
      new Response(audio),
      new Response(audio),
      new Response(audio),
    ]);
    return Effect.gen(function* () {
      const spoken = yield* Effect.forEach(
        [undefined, "wav", "pcm", "opus", "flac", "mp3"],
        speak,
        { concurrency: 1 },
      );
      expect(spoken).toStrictEqual([
        "audio/mpeg",
        "audio/wav",
        "audio/pcm",
        "audio/ogg",
        "audio/flac",
        "audio/mpeg",
      ]);
      expect(runs.map(({ input }) => input)).toStrictEqual([
        { text: "Hi", speaker: "luna" },
        { text: "Hi", speaker: "luna", encoding: "linear16", container: "wav" },
        { text: "Hi", speaker: "luna", encoding: "linear16", container: "none" },
        { text: "Hi", speaker: "luna", encoding: "opus", container: "ogg" },
        { text: "Hi", speaker: "luna", encoding: "flac" },
        { text: "Hi", speaker: "luna", encoding: "mp3" },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("streams speech, and fails with an AiError when the stream breaks", () => {
    const broken = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(Uint8Array.of(1)),
      pull: (controller) => controller.error(new TypeError("connection lost")),
    });
    const { layer, runs } = overBinding([
      new Response(Uint8Array.of(1, 2, 3)),
      new Response(broken),
    ]);
    return Effect.gen(function* () {
      const spoken = SpeechModel.stream({ text: "Hi", voice: "zeus", sampleRate: 24_000 });
      const chunks = yield* Stream.runCollect(spoken);
      expect(chunks.flatMap((bytes) => [...bytes])).toStrictEqual([1, 2, 3]);
      expect(runs[0]?.input).toStrictEqual({ text: "Hi", speaker: "zeus", sample_rate: 24_000 });
      expect(yield* Effect.flip(Stream.runDrain(spoken))).toMatchObject({
        _tag: "AiError",
        module: "WorkersAiRun",
        method: "stream",
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect("draws one image, or several with a seed each", () => {
    const { layer, runs } = overBinding([
      Response.json({ image: Base64.encode(JPEG) }),
      Response.json({ image: Base64.encode(JPEG) }),
      Response.json({ image: Base64.encode(PNG) }),
    ]);
    return Effect.gen(function* () {
      const { images } = yield* ImageModel.generate({ prompt: "a lizard" });
      expect(images).toMatchObject([{ data: JPEG, mediaType: "image/jpeg" }]);
      expect(runs[0]?.input).toStrictEqual({ steps: 8, prompt: "a lizard" });
      const several = yield* ImageModel.generate({ prompt: "a lizard", count: 2 });
      expect(several.images.map(({ mediaType }) => mediaType)).toStrictEqual([
        "image/jpeg",
        "image/png",
      ]);
      expect(runs[1]?.input["seed"]).not.toBe(runs[2]?.input["seed"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("sizes an image where the model can, and reads one sent as a file", () => {
    const { ai, runs } = stubRuns(
      () => new Response(PNG, { headers: { "content-type": "image/png" } }),
    );
    const sdxl = imageLayer({ model: "@cf/stabilityai/stable-diffusion-xl-base-1.0" });
    return Effect.gen(function* () {
      const { images } = yield* ImageModel.generate({ prompt: "a lizard", size: "1024x768" });
      expect(images).toMatchObject([{ data: PNG, mediaType: "image/png" }]);
      expect(runs[0]?.input).toStrictEqual({ prompt: "a lizard", width: 1024, height: 768 });
      const wrong = yield* Effect.flip(ImageModel.generate({ prompt: "a lizard", size: "big" }));
      expect(wrong.reason).toMatchObject({ _tag: "InvalidUserInputError" });
    }).pipe(Effect.provide(Layer.provide(sdxl, bindingLayer({ ai }))));
  });

  it.effect("fails for a size the model can't draw, and for an answer that is no image", () => {
    const { layer, runs } = overBinding([
      Response.json({ image: "not base64!" }),
      Response.json({ image: Base64.encode("plain text") }),
      Response.json({ picture: "" }),
    ]);
    return Effect.gen(function* () {
      const sized = yield* Effect.flip(ImageModel.generate({ prompt: "x", size: "512x512" }));
      expect(sized.reason).toMatchObject({ _tag: "InvalidUserInputError" });
      expect(runs).toHaveLength(0);
      const failed = yield* Effect.replicateEffect(
        Effect.flip(ImageModel.generate({ prompt: "x" })),
        3,
      );
      expect(failed.map(({ reason }) => reason._tag)).toStrictEqual([
        "InvalidOutputError",
        "InvalidOutputError",
        "InvalidOutputError",
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("maps each failure to an AiError with Workers AI's code", () => {
    const { layer } = overBinding([
      refusal(400, 5007),
      refusal(403, 5016),
      refusal(408, 3007),
      refusal(410, 5028),
      refusal(429, 3036),
      refusal(429, 3040, { "retry-after": "7" }),
      new Response("oops", { status: 500 }),
      new Response("{", { headers: { "content-type": "application/json" } }),
    ]);
    return Effect.gen(function* () {
      const failed = yield* Effect.replicateEffect(Effect.flip(rerank), 8);
      expect(
        failed.map(({ reason }) => [
          reason._tag,
          "metadata" in reason ? reason.metadata["cloudflare"] : undefined,
        ]),
      ).toStrictEqual([
        ["InvalidRequestError", { errorCode: "5007" }],
        ["AuthenticationError", { errorCode: "5016" }],
        ["InternalProviderError", { errorCode: "3007" }],
        ["InvalidRequestError", { errorCode: "5028" }],
        ["QuotaExhaustedError", { errorCode: "3036" }],
        ["RateLimitError", { errorCode: "3040" }],
        ["InternalProviderError", {}],
        ["InvalidOutputError", undefined],
      ]);
      expect(failed[5]?.retryAfter).toStrictEqual(Duration.seconds(7));
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "fails with a NetworkError when the binding rejects, or a control is out of range",
    () => {
      const layer = Layer.provide(
        rerankerLayer(),
        bindingLayer({
          ai: { run: () => Promise.reject(new TypeError("no binding")) },
          gatewayId: "website",
        }),
      );
      return Effect.gen(function* () {
        const rejected = yield* Effect.flip(rerank);
        const unsent = yield* Effect.flip(withGatewayOptions(rerank, { maxAttempts: 9 }));
        expect([rejected.reason, unsent.reason]).toMatchObject([
          { _tag: "NetworkError", reason: "TransportError" },
          { _tag: "NetworkError", reason: "EncodeError" },
        ]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.live("aborts the run when the caller is interrupted", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<AbortSignal>();
      const ai: RunBinding = {
        run: (_model, _input, { signal }) => {
          Deferred.doneUnsafe(started, Effect.succeed(signal));
          return Promise.race<Response>([]);
        },
      };
      const fiber = yield* Effect.forkChild(
        Effect.provide(rerank, Layer.provide(rerankerLayer(), bindingLayer({ ai }))),
      );
      const signal = yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      expect(signal.aborted).toBe(true);
    }),
  );
});

const unreachable = (): Response => {
  throw new TypeError("fetch failed");
};

/** A response whose body breaks off. */
const brokenOff = (init?: ResponseInit) =>
  new Response(
    new ReadableStream<Uint8Array>({
      pull: (controller) => controller.error(new TypeError("connection lost")),
    }),
    init,
  );

describe("WorkersAiRun over REST", () => {
  it.effect("needs no options: default models, and the account from the environment", () => {
    const { layer, sent } = stubHttp((index) =>
      index === 0
        ? Response.json({ result: { text: "Hi." }, success: true })
        : index === 1
          ? new Response(Uint8Array.of(1))
          : new Response(JPEG, { headers: { "content-type": "image/jpeg" } }),
    );
    const defaults = Layer.mergeAll(transcriptionLayer(), speechLayer(), imageLayer()).pipe(
      Layer.provide(layerUrlConfig()),
      Layer.provide(layer),
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ CF_ACCOUNT_ID: "acct", CF_API_TOKEN: "api-token" }),
        ),
      ),
    );
    return Effect.gen(function* () {
      expect((yield* transcribe("AQID")).text).toBe("Hi.");
      expect(yield* speak()).toBe("audio/mpeg");
      expect((yield* ImageModel.generate({ prompt: "x" })).images).toHaveLength(1);
      const base = "https://api.cloudflare.com/client/v4/accounts/acct/ai/run";
      expect(sent.map(({ url }) => url)).toStrictEqual([
        `${base}/@cf/openai/whisper-large-v3-turbo`,
        `${base}/@cf/deepgram/aura-1`,
        `${base}/@cf/black-forest-labs/flux-1-schnell`,
      ]);
    }).pipe(Effect.provide(defaults));
  });

  it.effect("fails with an AiError when an answer breaks off, whether it worked or not", () => {
    const { layer } = stubHttp((index) => brokenOff({ status: index === 0 ? 200 : 503 }));
    return Effect.gen(function* () {
      const failed = yield* Effect.replicateEffect(Effect.flip(speak()), 2);
      expect(failed).toMatchObject([
        { _tag: "AiError", method: "generate" },
        { _tag: "AiError", method: "generate", reason: { _tag: "InternalProviderError" } },
      ]);
    }).pipe(
      Effect.provide(speechLayer().pipe(Layer.provide(layerUrl(account)), Layer.provide(layer))),
    );
  });

  it.effect("runs a model by its path, and reads the answer out of its envelope", () => {
    const { layer, sent } = stubHttp(() =>
      Response.json({ result: ranking, success: true, errors: [], messages: [] }),
    );
    return Effect.gen(function* () {
      expect((yield* rerank).results).toMatchObject([{ index: 1 }]);
      expect(sent).toMatchObject([
        {
          url: "https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/baai/bge-reranker-base",
          headers: { authorization: "Bearer api-token", "cf-aig-gateway-id": "website" },
          body: { query: "needle", top_k: 1 },
        },
      ]);
    }).pipe(
      Effect.provide(
        rerankerLayer().pipe(
          Layer.provide(layerUrl({ ...account, gatewayId: "website" })),
          Layer.provide(layer),
        ),
      ),
    );
  });

  it.effect("maps the API's errors, and a request that never arrived", () => {
    const { layer } = stubHttp((index) =>
      index === 0
        ? Response.json(
            { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
            { status: 401 },
          )
        : unreachable(),
    );
    const run = layerUrlConfig({
      accountId: Config.succeed("acct"),
      apiToken: Config.succeed(Redacted.make("api-token")),
    });
    return Effect.gen(function* () {
      expect((yield* Effect.flip(rerank)).reason).toMatchObject({
        _tag: "AuthenticationError",
        metadata: { cloudflare: { errorCode: "10000" } },
      });
      expect((yield* Effect.flip(rerank)).reason).toMatchObject({ _tag: "NetworkError" });
    }).pipe(Effect.provide(rerankerLayer().pipe(Layer.provide(run), Layer.provide(layer))));
  });
});
