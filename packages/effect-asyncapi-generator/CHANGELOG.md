# @thomasfosterau/effect-asyncapi-generator

## 0.20.0

No changes in this release.

## 0.19.0

No changes in this release.

## 0.18.1

### Patch Changes

- [#477](https://github.com/thomasfosterau/effect-ext/pull/477) [`9f1635b`](https://github.com/thomasfosterau/effect-ext/commit/9f1635b4d06a5e7d51dda6a24ca8a368fccc2764) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A document title that contains U+2028 or U+2029 can't end the comment at the top of the generated module, and so can't add code to it.

## 0.18.0

### Patch Changes

- [#467](https://github.com/thomasfosterau/effect-ext/pull/467) [`291cf2f`](https://github.com/thomasfosterau/effect-ext/commit/291cf2f324dde2c3a6f1399bb3b9e8e54b49f6bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#473](https://github.com/thomasfosterau/effect-ext/pull/473) [`7a70a58`](https://github.com/thomasfosterau/effect-ext/commit/7a70a5849b8df8ad9cf9f4afe06c18a3f1eed602) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use. Importing one module from the root entry kept all of it, and all it reached. `dist/` has one file per module, and the calls each makes while loading are marked pure.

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
