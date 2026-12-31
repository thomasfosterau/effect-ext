---
"@thomasfosterau/effect-ext": patch
"@thomasfosterau/effect-ai-mistral": patch
"@thomasfosterau/effect-ai-cohere": patch
"@thomasfosterau/effect-ai-voyage": patch
"@thomasfosterau/effect-ai-elevenlabs": patch
"@thomasfosterau/effect-ai-cloudflare": patch
"@thomasfosterau/effect-platform-worker-shared": patch
"@thomasfosterau/effect-platform-worker": patch
"@thomasfosterau/effect-platform-service-worker": patch
"@thomasfosterau/effect-platform-browser": patch
"@thomasfosterau/effect-asyncapi-generator": patch
---

Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.
