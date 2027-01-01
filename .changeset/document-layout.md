---
"@thomasfosterau/effect-ext": minor
"@thomasfosterau/effect-ai-mistral": minor
---

`DocumentParseModel` can return where the text is on a page. Pass `includeLayout: true` and each page has a `layout`: its blocks (paragraphs, tables, headings) with their positions as fractions of the page, and its words with how sure the model is of each. `MistralDocumentParseModel` supports it. A provider that does says so with `returnsLayout` in `accepts`; the others refuse the option.
