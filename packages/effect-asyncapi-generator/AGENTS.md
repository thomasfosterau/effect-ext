# @thomasfosterau/effect-asyncapi-generator

The `asyncapigen` CLI and `AsyncApiGenerator.generate`: Effect source from an AsyncAPI 3 document, the AsyncAPI counterpart of `@effect/openapi-generator`. `src/internal/document.ts` reads the document into a model; `src/internal/schemas.ts` turns its JSON Schemas into `SchemaRepresentation`s; `src/AsyncApiGenerator.ts` prints them with `effect/Codegen`.

## Boundary

Peers: `effect` and `@effect/platform-node` (imported by `src/bin.ts` alone). Imports nothing from this workspace at runtime: the generated `socketapi` module names `@thomasfosterau/effect-ext/SocketApi` as a string, and only the tests import effect-ext (`.fallowrc.json` zone `asyncapi-generator`). `bin/asyncapigen.js` is a plain-Node launcher of `dist/bin.js`, hence the root lint override.

## Invariants

- **What `AsyncApi.fromRpcGroup` and `fromSocketApi` write, this reads back.** The round-trip tests import the generated fixtures (`tests/fixtures/*.ts`, file snapshots: update with `vp test run -u`, then read the diff) and describe them again; a change on either side keeps both green.
- **AsyncAPI 3 only, local references only.** A 2.x document, an external `$ref`, a dangling or circular one fails `AsyncApiGeneratorError` with the place it happened; nothing throws past `generate`. Document problems are thrown as `DocumentError` (`fail` in `internal/document.ts`) and become that failure; any other throw is a generator bug and stays a defect, never an `AsyncApiGeneratorError`.
- **Approximations are warnings, never silent.** A payload in a `schemaFormat` other than AsyncAPI's or JSON Schema becomes unknown JSON with a warning; a channel with no operation gets no `SocketApi`, with a warning.
- **References into `components.schemas` stay named**: each component schema is its own declaration, and the payloads that reference it use it.
- **A message is emitted once** however many channels, operations and `components.messages` entries reach it: messages are keyed by the JSON Pointer they resolve to.
