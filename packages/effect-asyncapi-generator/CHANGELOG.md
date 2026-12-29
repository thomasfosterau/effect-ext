# @thomasfosterau/effect-asyncapi-generator

## 0.17.0

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

No changes in this release.

## 0.14.1

No changes in this release.

## 0.14.0

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

### Minor Changes

- [#401](https://github.com/thomasfosterau/effect-ext/pull/401) [`f763b45`](https://github.com/thomasfosterau/effect-ext/commit/f763b45d41ec1df1d7fda70e6d5cabc6d8c20100) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The Effect line moves in lockstep: every `@effect/*` peer (`@effect/ai-anthropic`, `@effect/ai-cloudflare`, `@effect/platform-browser`, `@effect/platform-node`) now needs `^4.2.0`, the floor `effect` already had. Install the `@effect/*` packages at the same release as `effect`.

### Patch Changes

- [#390](https://github.com/thomasfosterau/effect-ext/pull/390) [`fa63b51`](https://github.com/thomasfosterau/effect-ext/commit/fa63b51f47af4b68441dca9fbaf90b8cba6aa1bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `generate` fails with `AsyncApiGeneratorError` only for a problem in the document. A bug in the generator now stays a defect instead of being reported as the document's fault. A component or payload schema that Effect's JSON Schema importer cannot read (a dangling `$ref`, say) fails with a message that says so.

- [#385](https://github.com/thomasfosterau/effect-ext/pull/385) [`4424fb9`](https://github.com/thomasfosterau/effect-ext/commit/4424fb99cd307d69b145f401309f6200b73b4f1c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - AsyncAPI references are written and read with `effect/JsonPointer`. `AsyncApi` percent-encodes a channel id in a `$ref` (a space, `%` or `#` in a key now gives a valid URI fragment), and the generator matches a reference to its target however the reference spells it, so a key with `%` round-trips.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.1.0

### Minor Changes

- [#257](https://github.com/thomasfosterau/effect-ext/pull/257) [`fc5d945`](https://github.com/thomasfosterau/effect-ext/commit/fc5d945237f10a0716c48b7b6a97bb555084e404) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New package: the `asyncapigen` CLI and `AsyncApiGenerator.generate`, which generate Effect schemas, effect-ext `SocketApi` contracts or an Effect `RpcGroup` from an AsyncAPI 3 document.
