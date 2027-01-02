/**
 * SSH authentication (RFC 4252), over checks the application provides.
 *
 * @internal
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Digest from "effect/crypto/Digest";
import * as Signature from "effect/crypto/Signature";
import * as Base64 from "effect/encoding/Base64";
import type { Identity, PublicKey } from "../../SshServer.ts";
import { LimitReached, ProtocolError } from "./errors.ts";
import * as Messages from "./messages.ts";
import { expectFields, type Failure, type Transport } from "./transport.ts";
import * as Wire from "./wire.ts";

export const KEY_ALGORITHM = "ssh-ed25519";

export interface Checks {
  readonly none?: (username: string) => Effect.Effect<boolean>;
  readonly password?: (username: string, password: Redacted.Redacted) => Effect.Effect<boolean>;
  readonly publicKey?: (username: string, key: PublicKey) => Effect.Effect<boolean>;
}

export const keyBlob = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  Wire.encode(Messages.KeyBlob, { algorithm: KEY_ALGORITHM, bytes });

export const describeKey = (blob: Uint8Array): Effect.Effect<PublicKey, never, Digest.Digest> =>
  Digest.Digest.use((digest) =>
    Effect.map(Effect.orDie(digest.digest(Digest.sha256, blob)), (hash) => ({
      text: `${KEY_ALGORITHM} ${Base64.encode(blob)}`,
      fingerprint: `SHA256:${Base64.encodeUnpadded(hash)}`,
    })),
  );

const methodNames = (checks: Checks): ReadonlyArray<string> => [
  ...(checks.publicKey === undefined ? [] : ["publickey"]),
  ...(checks.password === undefined ? [] : ["password"]),
  ...(checks.none === undefined ? [] : ["none"]),
];

/** What a request came to: signed in, refused, or a key the client may now sign with. */
type Outcome =
  | { readonly _tag: "Accepted"; readonly identity: Identity }
  | { readonly _tag: "Refused" }
  | { readonly _tag: "KeyAllowed"; readonly algorithm: string; readonly key: Uint8Array };

const refused: Outcome = { _tag: "Refused" };

const acceptedIf =
  (username: string, publicKey: Option.Option<PublicKey>) =>
  (allowed: boolean): Outcome =>
    allowed ? { _tag: "Accepted", identity: { username, publicKey } } : refused;

const ed25519Key = (blob: Uint8Array): Option.Option<Uint8Array> =>
  Wire.decode(Messages.KeyBlob, blob).pipe(
    Option.filter((key) => key.algorithm === KEY_ALGORITHM && key.bytes.length === 32),
    Option.map((key) => key.bytes),
  );

/** What the client signs (RFC 4252 section 7). */
const signedData = (
  sessionId: Uint8Array,
  request: { readonly username: string; readonly service: string },
  key: Uint8Array,
): Uint8Array =>
  Wire.concat([
    Wire.encode(Wire.string, sessionId),
    Uint8Array.of(Messages.UserAuthRequest.id),
    Wire.encode(Wire.text, request.username),
    Wire.encode(Wire.text, request.service),
    Wire.encode(Wire.text, "publickey"),
    Wire.encode(Wire.boolean, true),
    Wire.encode(Wire.text, KEY_ALGORITHM),
    Wire.encode(Wire.string, key),
  ]);

const verifies = Effect.fnUntraced(function* (
  key: Uint8Array,
  signatureField: Uint8Array,
  data: Uint8Array,
) {
  const service = yield* Signature.Signature;
  const signature = Wire.decode(Wire.string, signatureField).pipe(
    Option.flatMap((blob) => Wire.decode(Messages.KeyBlob, blob)),
    Option.filter((blob) => blob.algorithm === KEY_ALGORITHM),
  );
  if (Option.isNone(signature)) return false;
  // A key or signature that cannot be one is a refusal like any other.
  return yield* Signature.publicKey(Signature.ed25519, key).pipe(
    Effect.flatMap((publicKey) => service.verify(publicKey, signature.value.bytes, data)),
    Effect.orElseSucceed(() => false),
  );
});

const withPublicKey = Effect.fnUntraced(function* (
  check: NonNullable<Checks["publicKey"]>,
  sessionId: Uint8Array,
  request: { readonly username: string; readonly service: string; readonly fields: Uint8Array },
) {
  const fields = Wire.decode(Messages.PublicKeyFields, request.fields);
  if (Option.isNone(fields)) {
    return yield* new ProtocolError({ message: "malformed public key request" });
  }
  const { algorithm, key: blob, signature, signed } = fields.value;
  const bytes = algorithm === KEY_ALGORITHM ? ed25519Key(blob) : Option.none();
  if (Option.isNone(bytes)) return refused;
  // The signature comes first, so that a check sees a key as signing in only
  // from a client that holds it.
  if (signed && !(yield* verifies(bytes.value, signature, signedData(sessionId, request, blob)))) {
    return refused;
  }
  const key = yield* describeKey(blob);
  const allowed = yield* check(request.username, key);

  if (signed) return acceptedIf(request.username, Option.some(key))(allowed);
  const keyAllowed: Outcome = { _tag: "KeyAllowed", algorithm, key: blob };

  return allowed ? keyAllowed : refused;
});

const attempt = (
  checks: Checks,
  sessionId: Uint8Array,
  request: {
    readonly username: string;
    readonly service: string;
    readonly method: string;
    readonly fields: Uint8Array;
  },
): Effect.Effect<Outcome, ProtocolError, Digest.Digest | Signature.Signature> => {
  const accepted = acceptedIf(request.username, Option.none());
  if (request.service !== "ssh-connection") return Effect.succeed(refused);
  if (request.method === "none" && checks.none !== undefined) {
    return Effect.map(checks.none(request.username), accepted);
  }
  if (request.method === "publickey" && checks.publicKey !== undefined) {
    return withPublicKey(checks.publicKey, sessionId, request);
  }
  if (request.method === "password" && checks.password !== undefined) {
    const fields = Wire.decode(Messages.PasswordFields, request.fields);
    // A password change has a second password, and so does not decode.
    return Option.isSome(fields) && !fields.value.change
      ? Effect.map(
          checks.password(request.username, Redacted.make(fields.value.password)),
          accepted,
        )
      : Effect.succeed(refused);
  }
  return Effect.succeed(refused);
};

/** Answers the client until it signs in, or has failed `maxAttempts` times. */
export const authenticate = Effect.fnUntraced(function* (
  transport: Transport,
  checks: Checks,
  maxAttempts: number,
): Effect.fn.Return<Identity, Failure, Digest.Digest | Signature.Signature> {
  const methods = methodNames(checks);
  let serviceAccepted = false;
  let asked = false;
  let failures = 0;

  const onServiceRequest = Effect.fnUntraced(function* (payload: Uint8Array) {
    const { service } = yield* expectFields(Messages.ServiceRequest, payload);
    if (service !== "ssh-userauth") {
      return yield* new ProtocolError({ message: "unknown service requested" });
    }
    serviceAccepted = true;
    yield* transport.reply(Messages.encode(Messages.ServiceAccept, { service }));
  });

  const refuse = Effect.fnUntraced(function* (method: string) {
    // Clients open with `none` to learn which methods there are.
    if (asked || method !== "none") failures++;
    if (failures >= maxAttempts) {
      return yield* new LimitReached({ limit: "authenticationAttempts" });
    }
    yield* transport.reply(Messages.encode(Messages.UserAuthFailure, { methods, partial: false }));
  });

  /** Who signed in, if this request did it. */
  const onRequest = Effect.fnUntraced(function* (payload: Uint8Array) {
    const request = yield* expectFields(Messages.UserAuthRequest, payload);
    const outcome = yield* attempt(checks, transport.sessionId(), request);
    if (Predicate.isTagged(outcome, "Accepted")) {
      yield* transport.reply(Messages.encode(Messages.UserAuthSuccess, {}));

      return Option.some(outcome.identity);
    }
    yield* Predicate.isTagged(outcome, "KeyAllowed")
      ? transport.reply(Messages.encode(Messages.UserAuthPkOk, outcome))
      : refuse(request.method);
    asked = true;

    return Option.none();
  });

  while (true) {
    const { payload, sequence } = yield* transport.receive;
    const id = payload[0] ?? 0;
    if (id === Messages.ServiceRequest.id) {
      yield* onServiceRequest(payload);
    } else if (id === Messages.UserAuthRequest.id && serviceAccepted) {
      const identity = yield* onRequest(payload);
      if (Option.isSome(identity)) return identity.value;
    } else if (id >= Messages.UserAuthRequest.id) {
      return yield* new ProtocolError({ message: `message ${id} before signing in` });
    } else if (id !== Messages.ExtInfo.id) {
      yield* transport.reply(Messages.encode(Messages.Unimplemented, { sequence }));
    }
  }
});
