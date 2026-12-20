/**
 * effect-ext's `ClassifierModel.fromDecisionModel` over upstream's
 * `CloudflareDecisionModel`, with Clef's `/ai/run` stubbed at `fetch`.
 *
 * @module tests/classifier-from-decision
 */

import { expect, layer } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import { ClassifierModel } from "@thomasfosterau/effect-ext";
import { decisionModelLayerConfig } from "@thomasfosterau/effect-ai-cloudflare/WorkersAi";

const config = {
  CF_ACCOUNT_ID: "acct",
  CF_AIG_GATEWAY_ID: "my-gateway",
  CF_AIG_TOKEN: "gateway-token",
  CF_API_TOKEN: "api-token",
};

const classifier = ClassifierModel.fromDecisionModel(["bug", "feature"]).pipe(
  Layer.provide(decisionModelLayerConfig({ model: "clef-flash" })),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(config))),
  Layer.provide(FetchHttpClient.layer),
);

layer(classifier)("ClassifierModel.fromDecisionModel over CloudflareDecisionModel", (it) => {
  it.effect("asks Clef a choice question and reads its probabilities", () =>
    Effect.gen(function* () {
      const bodies: Array<unknown> = [];
      const fetch: typeof globalThis.fetch = async (input, init) => {
        bodies.push(await new Request(input, init).json());
        return Response.json({
          success: true,
          result: {
            model: "clef-flash",
            answers: {
              label: {
                type: "choice",
                choice: "bug",
                probabilities: { bug: 0.7, feature: 0.3 },
                confidence: 0.7,
              },
            },
            usage: { input_tokens: 9, output_tokens: 1 },
          },
        });
      };

      const response = yield* ClassifierModel.classify({ inputs: ["It crashes on save"] }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
      );

      expect(bodies[0]).toMatchObject({
        state: "It crashes on save",
        questions: {
          label: { type: "choice", criteria: { bug: null, feature: null } },
        },
      });
      expect(response.classifications[0]?.classes).toEqual([
        { label: "bug", score: 0.7 },
        { label: "feature", score: 0.3 },
      ]);
      expect(response.usage.inputTokens).toBe(9);
    }),
  );
});
