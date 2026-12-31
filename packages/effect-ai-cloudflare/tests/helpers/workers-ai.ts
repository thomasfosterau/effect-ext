/**
 * Workers AI over both transports, stubbed: what a model run was sent, and
 * the answers Cloudflare's REST API and its binding give for the same result.
 *
 * @module tests/helpers/workers-ai
 */

import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient } from "effect/http";
import type { RunBinding, RunOptions } from "@thomasfosterau/effect-ai-cloudflare/WorkersAiRun";
import type { RestOptions } from "@thomasfosterau/effect-ai-cloudflare/WorkersAi";

export const account: RestOptions = {
  accountId: "acct",
  apiToken: Redacted.make("api-token"),
};

const Json = Schema.Record(Schema.String, Schema.Json);
const decodeJson = Schema.decodeUnknownSync(Json);

/** One HTTP request a stub saw. */
interface SentRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: typeof Json.Type;
}

/** An `HttpClient` that answers each request in turn with `respond(index)`. */
export const stubHttp = (respond: (index: number) => Response) => {
  const sent: Array<SentRequest> = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({
      url: request.url,
      headers: Record.fromEntries(request.headers),
      body: decodeJson(await request.json()),
    });
    return respond(sent.length - 1);
  };
  const layer = Layer.provide(FetchHttpClient.layer, Layer.succeed(FetchHttpClient.Fetch, fetch));
  return { layer, sent };
};

/** One `env.AI.run` a stub saw. */
interface Run {
  readonly model: string;
  readonly input: Readonly<Record<string, Schema.Json>>;
  readonly options: RunOptions;
}

/** An `env.AI` that answers each run in turn with `respond(index)`. */
export const stubRuns = (respond: (index: number) => Response) => {
  const runs: Array<Run> = [];
  const ai: RunBinding = {
    run: async (model, input, options) => {
      runs.push({ model, input, options });
      return respond(runs.length - 1);
    },
  };
  return { ai, runs };
};
