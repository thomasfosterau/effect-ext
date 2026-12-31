/**
 * Subresource Integrity hashes (`sha384-oqVu…`) as a branded string: the
 * digest a browser checks a script or stylesheet against, and the hash a
 * Content Security Policy allows an inline script by.
 *
 * An {@link Integrity} names its algorithm in lower case and holds a whole
 * digest of that algorithm's length in padded base64, so two are `===`
 * exactly when their algorithm and digest are the same.
 *
 * @since 0.18.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as EncodedBytes from "./EncodedBytes.ts";
import * as Canonical from "./internal/canonical-string.ts";

/**
 * The hash algorithms Subresource Integrity defines.
 *
 * @since 0.18.0
 * @category models
 */
export type Algorithm = "sha256" | "sha384" | "sha512";

const PREFIXED = /^(sha(?:256|384|512))-([A-Za-z0-9+/_-]+={0,2})$/i;

/** The digest's bytes, which every algorithm has its own number of. */
const LENGTHS = { sha256: 32, sha384: 48, sha512: 64 } as const satisfies Record<Algorithm, number>;

const isAlgorithm = (name: string): name is Algorithm => Object.hasOwn(LENGTHS, name);

const parseBase64 = Schema.decodeOption(EncodedBytes.Base64StringFromString);

/** Browsers read base64url as base64. */
const digestOf = (text: string): Option.Option<EncodedBytes.Base64String> =>
  parseBase64(text.replaceAll("-", "+").replaceAll("_", "/"));

const definition: Canonical.Definition = {
  title: "integrity hash",
  description: "A Subresource Integrity hash: an algorithm and a base64 digest.",
  expected: "an integrity hash",
  normalize: (input) =>
    Option.flatMap(Option.fromNullishOr(PREFIXED.exec(input)), ([, name = "", text = ""]) => {
      const algorithm = name.toLowerCase();
      return digestOf(text).pipe(
        Option.filter(
          (digest) =>
            isAlgorithm(algorithm) &&
            EncodedBytes.decodeBase64(digest).length === LENGTHS[algorithm],
        ),
        Option.map((digest) => `${algorithm}-${digest}`),
      );
    }),
};

/**
 * An integrity hash in its canonical spelling. {@link IntegrityFromString}
 * and {@link parse} accept any spelling.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { Integrity } from "@thomasfosterau/effect-ext/Integrity"
 *
 * console.log(Schema.is(Integrity)("sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=")) // true
 * console.log(Schema.is(Integrity)("sha256-47DEQpj8")) // false: not 32 bytes
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const Integrity = Canonical.canonical("Integrity", definition);

/**
 * An integrity hash in its canonical spelling.
 *
 * @since 0.18.0
 * @category models
 */
export type Integrity = typeof Integrity.Type;

/**
 * Decodes one integrity hash: the algorithm in any case, the digest in
 * base64 or base64url. Encodes a hash as itself. For an `integrity`
 * attribute, which may list several, use {@link parseMetadata}.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { IntegrityFromString } from "@thomasfosterau/effect-ext/Integrity"
 *
 * const decode = Schema.decodeUnknownSync(IntegrityFromString)
 * console.log(decode("SHA256-47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"))
 * // "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
 * ```
 *
 * @since 0.18.0
 * @category schemas
 */
export const IntegrityFromString: Schema.Codec<Integrity, string> = Canonical.fromString(
  Integrity,
  definition,
);

/**
 * The decoded side of {@link IntegrityFromString}: an {@link Integrity}.
 *
 * @since 0.18.0
 * @category models
 */
export type IntegrityFromString = typeof IntegrityFromString.Type;

/**
 * Parses one integrity hash in any accepted spelling; `None` for anything
 * else.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import * as Integrity from "@thomasfosterau/effect-ext/Integrity"
 *
 * console.log(Option.isNone(Integrity.parse("md5-1B2M2Y8AsgTpgAmY7PhCfg=="))) // true
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parse = (input: string): Option.Option<Integrity> => decodeOption(input);

const decodeOption = Schema.decodeOption(IntegrityFromString);

/**
 * The hashes of an `integrity` attribute, in order. As in a browser, a hash
 * that is malformed or of another algorithm is skipped, and so are the
 * options after a `?`.
 *
 * An empty result means nothing is checked: a browser loads a resource
 * whose metadata it cannot read. Decide what that should mean before going
 * on to {@link verify}, which takes at least one hash.
 *
 * @example
 * ```ts
 * import * as Integrity from "@thomasfosterau/effect-ext/Integrity"
 *
 * const attribute = "md5-x sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=?ct=text/css"
 * console.log(Integrity.parseMetadata(attribute))
 * // ["sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="]
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const parseMetadata = (attribute: string): ReadonlyArray<Integrity> =>
  Array.getSomes(attribute.split(/[\t\n\f\r ]+/).map((item) => parse(item.split("?", 1)[0] ?? "")));

/**
 * The algorithm of a hash.
 *
 * @example
 * ```ts
 * import * as Integrity from "@thomasfosterau/effect-ext/Integrity"
 *
 * const hash = Integrity.Integrity.make("sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=")
 * console.log(Integrity.algorithm(hash)) // "sha256"
 * ```
 *
 * @since 0.18.0
 * @category getters
 */
export const algorithm = (self: Integrity): Algorithm => {
  const name = self.slice(0, 6);
  // The brand holds one of the three; the fallback is unreachable.
  return isAlgorithm(name) ? name : "sha256";
};

const ALGORITHMS: Readonly<Record<Algorithm, Digest.Algorithm>> = {
  sha256: Digest.sha256,
  sha384: Digest.sha384,
  sha512: Digest.sha512,
};

/**
 * Hashes a resource's bytes.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Digest from "effect/crypto/Digest"
 * import * as Integrity from "@thomasfosterau/effect-ext/Integrity"
 *
 * const program = Integrity.of("sha256", new Uint8Array()).pipe(
 *   Effect.provide(Digest.layerWebCrypto),
 * )
 * Effect.runPromise(program).then(console.log)
 * // "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="
 * ```
 *
 * @since 0.18.0
 * @category constructors
 */
export const of = (
  name: Algorithm,
  bytes: Uint8Array,
): Effect.Effect<Integrity, never, Digest.Digest> =>
  Digest.Digest.use((service) =>
    Effect.map(service.digest(ALGORITHMS[name], bytes), (digest) =>
      Integrity.make(`${name}-${EncodedBytes.encodeBase64(digest)}`),
    ),
  );

const byStrength = Order.mapInput(Order.Number, (hash: Integrity) => LENGTHS[algorithm(hash)]);

/**
 * Whether a resource matches its integrity metadata, by the browser's rule:
 * only the strongest algorithm listed counts, and any one of its hashes may
 * match. A weaker hash beside it is never consulted.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Digest from "effect/crypto/Digest"
 * import * as Integrity from "@thomasfosterau/effect-ext/Integrity"
 *
 * const hash = Integrity.Integrity.make("sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=")
 * const program = Effect.all([
 *   Integrity.verify([hash], new Uint8Array()),
 *   Integrity.verify([hash], new Uint8Array([1])),
 * ]).pipe(Effect.provide(Digest.layerWebCrypto))
 * Effect.runPromise(program).then(console.log) // [true, false]
 * ```
 *
 * @since 0.18.0
 * @category predicates
 */
export const verify: {
  (
    bytes: Uint8Array,
  ): (
    metadata: Array.NonEmptyReadonlyArray<Integrity>,
  ) => Effect.Effect<boolean, never, Digest.Digest>;
  (
    metadata: Array.NonEmptyReadonlyArray<Integrity>,
    bytes: Uint8Array,
  ): Effect.Effect<boolean, never, Digest.Digest>;
} = dual(
  2,
  (
    metadata: Array.NonEmptyReadonlyArray<Integrity>,
    bytes: Uint8Array,
  ): Effect.Effect<boolean, never, Digest.Digest> =>
    // An actual hash of a weaker algorithm cannot equal it: the prefix differs.
    Effect.map(of(algorithm(Array.max(metadata, byStrength)), bytes), (actual) =>
      metadata.includes(actual),
    ),
);

/**
 * The hash as a Content Security Policy source expression, in its quotes.
 *
 * @example
 * ```ts
 * import * as Integrity from "@thomasfosterau/effect-ext/Integrity"
 *
 * const hash = Integrity.Integrity.make("sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=")
 * console.log(`script-src ${Integrity.toCspSource(hash)}`)
 * // "script-src 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='"
 * ```
 *
 * @since 0.18.0
 * @category conversions
 */
export const toCspSource = (self: Integrity): string => `'${self}'`;
