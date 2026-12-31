/**
 * What `WorkersAi.ts` and `WorkersAiRun.ts` share: Cloudflare's REST API with
 * an optional gateway in front, Workers AI's error bodies, and embeddings.
 *
 * @module internal/workers-ai
 *
 * @copyright Thomas Foster
 */

import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { flow, identity } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AiError, EmbeddingModel } from "effect/ai";
import { type Headers, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import {
  annotateCurrentSpan,
  redactHeaders,
  retryAfterFromHeaders,
} from "@thomasfosterau/effect-ext/AiProvider";
import { fields } from "@thomasfosterau/effect-ext/OptionalKey";
import type { DefaultRequestOptions } from "../Gateway";
import { cfAigAuthorizationHeaderName, redactGatewayToken } from "../Url";
import { embeddingBatchKey, gatewayClient } from "./gateway";

/** How to reach Workers AI over Cloudflare's REST API. */
export interface RestOptions extends DefaultRequestOptions {
  readonly accountId: string;
  /** A Cloudflare API token with Workers AI access. */
  readonly apiToken: Redacted.Redacted;
  /**
   * The AI Gateway to route through (`cf-aig-gateway-id`). Without one,
   * requests go straight to Workers AI and `requestOptions` does nothing.
   */
  readonly gatewayId?: string;
  /** The gateway's token, where it requires one (`cf-aig-authorization`). */
  readonly gatewayToken?: Redacted.Redacted;
  /**
   * The base URL for Cloudflare's API.
   *
   * @default "https://api.cloudflare.com/client/v4"
   */
  readonly apiUrl?: string;
  /** Customises the HTTP client after the gateway headers are set. */
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
}

/** {@link RestOptions}, loaded through `Config`. */
export interface RestConfigOptions extends DefaultRequestOptions {
  /** Defaults to `Config.String("CF_ACCOUNT_ID")`. */
  readonly accountId?: Config.Config<string>;
  /** Defaults to `Config.Redacted("CF_API_TOKEN")`. */
  readonly apiToken?: Config.Config<Redacted.Redacted>;
  /** No gateway is used unless this is given. */
  readonly gatewayId?: Config.Config<string>;
  readonly gatewayToken?: Config.Config<Redacted.Redacted>;
  readonly apiUrl?: Config.Config<string>;
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
}

export const loadRestOptions = ({
  accountId = Config.String("CF_ACCOUNT_ID"),
  apiToken = Config.Redacted("CF_API_TOKEN"),
  gatewayId,
  gatewayToken,
  apiUrl,
  requestOptions,
  transformClient,
}: RestConfigOptions): Config.Config<RestOptions> =>
  Config.all({ accountId, apiToken, ...fields({ gatewayId, gatewayToken, apiUrl }) }).pipe(
    Config.map((settings) => ({ ...settings, ...fields({ requestOptions, transformClient }) })),
  );

/** The account's Workers AI endpoints: `/run/<model>` and `/v1/…` are under it. */
export const aiUrl = ({
  accountId,
  apiUrl = "https://api.cloudflare.com/client/v4",
}: RestOptions): string => `${apiUrl}/accounts/${encodeURIComponent(accountId)}/ai`;

/** Routes a client's requests through the gateway, if there is one. */
export const viaGateway = ({
  gatewayId,
  gatewayToken,
  requestOptions,
  transformClient,
}: RestOptions): ((client: HttpClient.HttpClient) => HttpClient.HttpClient) =>
  flow(
    gatewayId === undefined ? identity : gatewayClient(requestOptions),
    HttpClient.mapRequest(
      HttpClientRequest.setHeaders(
        fields({
          "cf-aig-gateway-id": gatewayId,
          [cfAigAuthorizationHeaderName]:
            gatewayToken === undefined ? undefined : `Bearer ${Redacted.value(gatewayToken)}`,
        }),
      ),
    ),
    transformClient ?? identity,
    (client) => redactGatewayToken(client),
  );

/** An error as Workers AI words it. */
interface Failure {
  readonly code: string;
  readonly message: string;
}

const Code = Schema.Union([Schema.String, Schema.Finite]);

/** The body of a failed call: the REST API's envelope, or what the binding's service answers. */
const FailureBody = Schema.Union([
  Schema.Struct({
    errors: Schema.NonEmptyArray(Schema.Struct({ code: Code, message: Schema.String })),
  }),
  Schema.Struct({ internalCode: Code, description: Schema.String }),
]);

const decodeFailureBody = Schema.decodeUnknownOption(Schema.fromJsonString(FailureBody));

/** Reads the code and message out of a failed call's body, where it has them. */
const failureOf = (body: string): Option.Option<Failure> =>
  Option.map(decodeFailureBody(body), (failure) =>
    "errors" in failure
      ? {
          code: String(failure.errors[0].code),
          message: failure.errors[0].message,
        }
      : { code: String(failure.internalCode), message: failure.description },
  );

/** The account's daily free allocation is used up: a 429 that no retry gets past. */
const ALLOCATION_USED = "3036";

/** A failed response as an `AiError` reason, its code in `metadata.cloudflare.errorCode`. */
export const reasonOf = (
  status: number,
  responseHeaders: Headers.Headers,
  body: string,
): Effect.Effect<AiError.AiErrorReason> =>
  Effect.gen(function* () {
    const failure = failureOf(body);
    const http = { response: { status, headers: yield* redactHeaders(responseHeaders) }, body };
    const metadata = {
      cloudflare: Record.getSomes({ errorCode: Option.map(failure, (field) => field.code) }),
    };
    const common = {
      http,
      metadata,
      ...Record.getSomes({ description: Option.map(failure, (field) => field.message) }),
    };
    if (Option.exists(failure, ({ code }) => code === ALLOCATION_USED)) {
      return new AiError.QuotaExhaustedError({ http, metadata });
    }
    const retryAfter = yield* retryAfterFromHeaders(responseHeaders);

    return Match.value(status).pipe(
      Match.when(
        429,
        () =>
          new AiError.RateLimitError({
            http,
            metadata,
            retryAfter: Option.getOrUndefined(retryAfter),
          }),
      ),
      // An unknown or retired model, a model that can't do what was asked, or
      // too large a request.
      Match.whenOr(404, 405, 410, 413, () => new AiError.InvalidRequestError(common)),
      // Workers AI ran out of time.
      Match.when(
        408,
        () => new AiError.InternalProviderError({ description: "Request timeout", ...common }),
      ),
      Match.orElse(() => AiError.reasonFromHttpStatus({ status, ...common })),
    );
  });

/**
 * Rewrites a failed response's body as OpenAI words errors, which is what
 * `@effect/ai-openai-compat` reads: its errors then carry Workers AI's code.
 */
export const withOpenAiErrors = (client: HttpClient.HttpClient): HttpClient.HttpClient =>
  HttpClient.transformResponse(
    client,
    Effect.flatMap((response) =>
      response.status < 400
        ? Effect.succeed(response)
        : Effect.map(
            Effect.orElseSucceed(response.text, () => ""),
            (body) =>
              HttpClientResponse.fromWeb(
                response.request,
                Option.match(failureOf(body), {
                  onNone: () => new Response(body, response),
                  onSome: ({ code, message }) =>
                    Response.json(
                      {
                        error: {
                          code,
                          message,
                          type: code === ALLOCATION_USED ? "insufficient_quota" : null,
                        },
                      },
                      response,
                    ),
                }),
              ),
          ),
    ),
  );

/** The most texts an embedding request takes. */
const MAX_TEXTS = 100;

/**
 * An `EmbeddingModel` over one request for at most 100 texts: longer inputs
 * are split, in order, and usage is summed where every request reports it.
 */
export const embeddingsInChunks = (
  model: string,
  embed: (
    inputs: Array.NonEmptyReadonlyArray<string>,
  ) => Effect.Effect<EmbeddingModel.ProviderResponse, AiError.AiError>,
): Effect.Effect<EmbeddingModel.EmbeddingModel> =>
  EmbeddingModel.make({
    batchKey: embeddingBatchKey,
    embedMany: ({ inputs }) =>
      Effect.gen(function* () {
        const responses = yield* Effect.forEach(Array.chunksOf(inputs, MAX_TEXTS), embed, {
          concurrency: 1,
        });
        const inputTokens = Option.getOrUndefined(
          Option.map(
            Option.all(
              Array.map(responses, ({ usage }) => Option.fromUndefinedOr(usage.inputTokens)),
            ),
            Array.reduce(0, (total, tokens) => total + tokens),
          ),
        );
        yield* annotateCurrentSpan({
          provider: { name: "cloudflare" },
          operation: { name: "embeddings" },
          request: { model },
          usage: { inputTokens },
        });

        return {
          results: Array.flatMap(responses, ({ results }) => results),
          usage: { inputTokens },
        };
      }),
  });
