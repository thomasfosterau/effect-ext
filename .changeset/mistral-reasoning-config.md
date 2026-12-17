---
"@thomasfosterau/effect-ai-mistral": minor
---

`MistralLanguageModel.Config` gains `reasoningEffort`, `parallelToolCalls` and `safePrompt`, sent as `reasoning_effort`, `parallel_tool_calls` and `safe_prompt` only when set. Reasoning token counts from `usage.completion_tokens_details.reasoning_tokens` now fill `usage.outputTokens.reasoning`, PDF file parts are sent as `document_url` blocks instead of failing, and `mistral-small-2603` joins the `Model` suggestions.
