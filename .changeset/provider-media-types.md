---
"@thomasfosterau/effect-ai-cloudflare": minor
"@thomasfosterau/effect-ai-cohere": minor
"@thomasfosterau/effect-ai-elevenlabs": minor
"@thomasfosterau/effect-ai-mistral": minor
"@thomasfosterau/effect-ai-voyage": minor
---

**Breaking:** media types are effect-ext's `Mime` `MediaType`, not `string`, following its document parsing, multimodal embedding, image and voice conversion models. Wrap a literal in `MediaType.make("application/pdf")`. ElevenLabs' `AudioResult.contentType` is an `Option<MediaType>`, and `None` for a header that is not a media type.
