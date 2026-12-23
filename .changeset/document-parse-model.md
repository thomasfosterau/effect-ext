---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-mistral": minor
"@thomasfosterau/effect-ai-cloudflare": minor
"@thomasfosterau/effect-ai-cohere": minor
---

Add `DocumentParseModel`, for turning a PDF, office document or image into Markdown.

- `DocumentParseModel.parse({ document, pages, includeImages })` gives the document's pages as Markdown. A media type, size, URL, page selection or image request the provider does not support fails with an `AiError` before any request.
- `MistralDocumentParseModel` implements it over `/v1/ocr`, with page selection and page images. `MistralClient` gains `createOcr`.
- `WorkersAiDocumentParseModel` implements it over `env.AI.toMarkdown` or Cloudflare's REST API. A document is one page.
- `CohereDocumentParseModel` implements it over `/v2/parse`, for images. `CohereClient` gains `parse`.
