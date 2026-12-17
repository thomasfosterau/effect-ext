/**
 * The `AiError` mapping for this provider's client failures, shared with the
 * other provider packages through `@thomasfosterau/effect-ext/AiProvider`.
 *
 * @module internal/errors
 *
 * @copyright Thomas Foster
 */

import * as AiProvider from "@thomasfosterau/effect-ext/AiProvider";

export const { mapSchemaError, mapHttpClientError } = AiProvider.makeErrorMappers({
  module: "ElevenLabsClient",
  provider: "ElevenLabs",
  rateLimitHeaders: ["current-concurrent-requests", "maximum-concurrent-requests"],
});
