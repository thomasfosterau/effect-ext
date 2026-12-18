---
"@thomasfosterau/effect-asyncapi-generator": patch
---

`generate` fails with `AsyncApiGeneratorError` only for a problem in the document. A bug in the generator now stays a defect instead of being reported as the document's fault. A component or payload schema that Effect's JSON Schema importer cannot read (a dangling `$ref`, say) fails with a message that says so.
