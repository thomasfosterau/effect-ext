/**
 * How packets are sealed and opened (RFC 4253 section 6), for each cipher and
 * MAC the server offers. Keys are for one direction; sequence numbers belong
 * to the transport.
 *
 * @internal
 */
import * as Effect from "effect/Effect";
import * as Aead from "effect/crypto/Aead";
import * as Cipher from "effect/crypto/Cipher";
import type * as CryptoError from "effect/crypto/CryptoError";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { InvalidTag, LimitReached, ProtocolError } from "./errors.ts";
import * as Wire from "./wire.ts";

/** The largest `packet_length` read: what every implementation must accept. */
export const MIN_PACKET_LIMIT = 35_000;

const MAC_LENGTH = 32;
const GCM_TAG_LENGTH = 16;
const BLOCK = 16;

export type OpenError = InvalidTag | LimitReached | ProtocolError;

/** Opens the packets of one direction. */
export interface Opener {
  /** How many bytes {@link Opener.length} needs. */
  readonly headLength: number;
  /** The whole packet's size on the wire, given its first `headLength` bytes. */
  readonly length: (head: Uint8Array) => Effect.Effect<number, OpenError>;
  /** The payload of a whole packet. */
  readonly open: (sequence: number, packet: Uint8Array) => Effect.Effect<Uint8Array, OpenError>;
}

/** Seals the packets of one direction. */
export interface Sealer {
  readonly seal: (sequence: number, payload: Uint8Array) => Effect.Effect<Uint8Array>;
}

/** The services the ciphers need. */
export type Services = Aead.Aead | Cipher.Cipher | Mac.Mac | SecureRandom.SecureRandom;

/** What one direction's keys are made from; each derivation is at least as long as asked for. */
export interface KeyMaterial {
  readonly iv: Uint8Array;
  readonly key: Uint8Array;
  readonly mac: Uint8Array;
}

/** A negotiated cipher and, unless the cipher authenticates itself, a MAC. */
export interface Suite {
  readonly cipher: CipherName;
  readonly mac: MacName;
}

const gcmCiphers = {
  "aes128-gcm@openssh.com": Aead.aes128Gcm,
  "aes256-gcm@openssh.com": Aead.aes256Gcm,
} as const;

const ctrCiphers = {
  "aes128-ctr": Cipher.aes128Ctr,
  "aes256-ctr": Cipher.aes256Ctr,
} as const;

type GcmName = keyof typeof gcmCiphers;
type CtrName = keyof typeof ctrCiphers;
export type CipherName = GcmName | CtrName;
export type MacName = "hmac-sha2-256-etm@openssh.com" | "hmac-sha2-256";

export const isGcm = (name: CipherName): name is GcmName =>
  globalThis.Object.hasOwn(gcmCiphers, name);

// A `CryptoError` while sealing or decrypting CTR can only be a defect here:
// the keys and IVs are this module's own and of the right size.
const orDie = Effect.orDie<any, CryptoError.CryptoError, never>;

/** Reads `packet_length`, refusing one the cipher could not have sent. */
const packetLength = (
  head: Uint8Array,
  limit: number,
  aligned: (length: number) => boolean,
): Effect.Effect<number, LimitReached | ProtocolError> => {
  const length = Wire.uint32At(head, 0);
  if (length > limit) return Effect.fail(new LimitReached({ limit: "packetSize" }));
  return length >= 5 && aligned(length)
    ? Effect.succeed(length)
    : Effect.fail(new ProtocolError({ message: "invalid packet length" }));
};

/** The payload between a packet's padding length and its padding. */
const payloadOf = (body: Uint8Array): Effect.Effect<Uint8Array, ProtocolError> => {
  const end = body.length - (body[0] ?? 0);
  return (body[0] ?? 0) >= 4 && end > 1
    ? Effect.succeed(body.subarray(1, end))
    : Effect.fail(new ProtocolError({ message: "invalid packet padding" }));
};

/**
 * `packet_length`, `padding_length`, the payload and random padding, so that
 * everything after the first `clear` bytes fills whole blocks.
 */
const frame = (
  random: SecureRandom.SecureRandom["Service"],
  payload: Uint8Array,
  clear: 0 | 4,
  block: number,
): Effect.Effect<Uint8Array<ArrayBuffer>> => {
  const unpadded = 5 - clear + payload.length;
  const padding = block - (unpadded % block);
  const size = padding < 4 ? padding + block : padding;
  return Effect.map(orDie(random.randomBytes(size)), (bytes) =>
    Wire.concat([Wire.uint32Bytes(1 + payload.length + size), Uint8Array.of(size), payload, bytes]),
  );
};

/** Packets before the first key exchange: framed, and neither secret nor authenticated. */
export const plainOpener = (limit: number): Opener => ({
  headLength: 4,
  length: (head) =>
    Effect.map(
      packetLength(head, limit, (length) => (length + 4) % 8 === 0),
      (length) => 4 + length,
    ),
  open: (_sequence, packet) => payloadOf(packet.subarray(4)),
});

export const plainSealer: Effect.Effect<Sealer, never, SecureRandom.SecureRandom> = Effect.map(
  SecureRandom.SecureRandom,
  (random) => ({ seal: (_sequence, payload) => frame(random, payload, 0, 8) }),
);

/** AES-GCM's nonce: four fixed bytes, then a counter of packets (RFC 5647 section 7.1). */
const gcmNonces = (iv: Uint8Array): (() => Uint8Array) => {
  const next = iv.slice(0, 12);
  return () => {
    const nonce = next.slice();
    increment(next, 4, 1);
    return nonce;
  };
};

/** AES-CTR's counter block, which carries on from one packet to the next (RFC 4344 section 4). */
const ctrCounter = (iv: Uint8Array): ((bytes: number) => Uint8Array) => {
  const next = iv.slice(0, BLOCK);
  return (bytes) => {
    const counter = next.slice();
    increment(next, 0, bytes / BLOCK);
    return counter;
  };
};

/** Adds `by` to the big-endian integer that starts at `from`, wrapping. */
const increment = (bytes: Uint8Array, from: number, by: number): void => {
  let carry = by;
  for (let index = bytes.length - 1; index >= from && carry > 0; index--) {
    const sum = (bytes[index] ?? 0) + carry;
    bytes[index] = sum & 0xff;
    carry = Math.floor(sum / 256);
  }
};

const gcmKey = (name: GcmName, { key }: KeyMaterial) =>
  orDie(Aead.key(gcmCiphers[name], key.slice(0, gcmCiphers[name].keyLength)));

const gcmOpener = Effect.fnUntraced(function* (name: GcmName, keys: KeyMaterial, limit: number) {
  const aead = yield* Aead.Aead;
  const key = yield* gcmKey(name, keys);

  const nonce = gcmNonces(keys.iv);
  const opener: Opener = {
    headLength: 4,
    length: (head) =>
      Effect.map(
        packetLength(head, limit, (length) => length % BLOCK === 0),
        (length) => 4 + length + GCM_TAG_LENGTH,
      ),
    open: (_sequence, packet) =>
      aead.decrypt(key, packet.subarray(4), { nonce: nonce(), aad: packet.subarray(0, 4) }).pipe(
        Effect.mapError(() => new InvalidTag({})),
        Effect.flatMap(payloadOf),
      ),
  };
  return opener;
});

const gcmSealer = Effect.fnUntraced(function* (name: GcmName, keys: KeyMaterial) {
  const aead = yield* Aead.Aead;
  const random = yield* SecureRandom.SecureRandom;
  const key = yield* gcmKey(name, keys);

  const nonce = gcmNonces(keys.iv);
  const sealer: Sealer = {
    seal: (_sequence, payload) =>
      Effect.flatMap(frame(random, payload, 4, BLOCK), (packet) => {
        const length = packet.subarray(0, 4);
        return Effect.map(
          orDie(aead.encrypt(key, packet.subarray(4), { nonce: nonce(), aad: length })),
          (sealed: Uint8Array) => Wire.concat([length, sealed]),
        );
      }),
  };
  return sealer;
});

const ctrKeys = Effect.fnUntraced(function* (name: CtrName, keys: KeyMaterial) {
  const algorithm = ctrCiphers[name];
  return {
    cipher: yield* Cipher.Cipher,
    mac: yield* Mac.Mac,
    key: yield* orDie(Cipher.key(algorithm, keys.key.slice(0, algorithm.keyLength))),
    macKey: yield* orDie(Mac.key(Mac.hmacSha256, keys.mac.slice(0, MAC_LENGTH))),
    counter: ctrCounter(keys.iv),
  };
});

const ctrOpener = Effect.fnUntraced(function* (
  name: CtrName,
  etm: boolean,
  keys: KeyMaterial,
  limit: number,
) {
  const { cipher, counter, key, mac, macKey } = yield* ctrKeys(name, keys);

  const decrypt = (bytes: Uint8Array): Effect.Effect<Uint8Array> =>
    Effect.suspend(() => orDie(cipher.decrypt(key, bytes, { iv: counter(bytes.length) })));

  const verify = (sequence: number, signed: Uint8Array, tag: Uint8Array) =>
    Effect.flatMap(
      orDie(mac.verify(macKey, tag, Wire.concat([Wire.uint32Bytes(sequence), signed]))),
      (valid) => (valid ? Effect.void : Effect.fail(new InvalidTag({}))),
    );

  // Encrypt-then-MAC leaves the length in the clear and authenticates the
  // ciphertext, so nothing is decrypted before its tag is checked.
  const etmOpener: Opener = {
    headLength: 4,
    length: (head) =>
      Effect.map(
        packetLength(head, limit, (length) => length % BLOCK === 0),
        (length) => 4 + length + MAC_LENGTH,
      ),
    open: (sequence, packet) => {
      const end = packet.length - MAC_LENGTH;
      return verify(sequence, packet.subarray(0, end), packet.subarray(end)).pipe(
        Effect.andThen(decrypt(packet.subarray(4, end))),
        Effect.flatMap(payloadOf),
      );
    },
  };
  if (etm) return etmOpener;

  // Encrypt-and-MAC hides the length, so the first block is decrypted to
  // learn it and kept for `open`.
  let first: Uint8Array = new Uint8Array(0);
  const plainMacOpener: Opener = {
    headLength: BLOCK,
    length: (head) =>
      decrypt(head).pipe(
        Effect.tap((block) => Effect.sync(() => void (first = block))),
        Effect.flatMap((block) =>
          packetLength(block, limit, (length) => (length + 4) % BLOCK === 0),
        ),
        Effect.map((length) => 4 + length + MAC_LENGTH),
      ),
    open: (sequence, packet) => {
      const end = packet.length - MAC_LENGTH;
      return Effect.flatMap(decrypt(packet.subarray(BLOCK, end)), (others) => {
        const plain = Wire.concat([first, others]);
        return Effect.andThen(
          verify(sequence, plain, packet.subarray(end)),
          payloadOf(plain.subarray(4)),
        );
      });
    },
  };
  return plainMacOpener;
});

const ctrSealer = Effect.fnUntraced(function* (name: CtrName, etm: boolean, keys: KeyMaterial) {
  const random = yield* SecureRandom.SecureRandom;
  const { cipher, counter, key, mac, macKey } = yield* ctrKeys(name, keys);

  const clear = etm ? 4 : 0;
  const sealer: Sealer = {
    seal: Effect.fnUntraced(function* (sequence, payload) {
      const packet = yield* frame(random, payload, clear, BLOCK);
      const secret = packet.subarray(clear);
      const sealed: Uint8Array = yield* orDie(
        cipher.encrypt(key, secret, { iv: counter(secret.length) }),
      );
      const sent = Wire.concat([packet.subarray(0, clear), sealed]);
      const tag: Uint8Array = yield* orDie(
        mac.sign(macKey, Wire.concat([Wire.uint32Bytes(sequence), etm ? sent : packet])),
      );

      return Wire.concat([sent, tag]);
    }),
  };
  return sealer;
});

const isEtm = (name: MacName): boolean => name === "hmac-sha2-256-etm@openssh.com";

export const opener = (
  suite: Suite,
  keys: KeyMaterial,
  limit: number,
): Effect.Effect<Opener, never, Services> =>
  isGcm(suite.cipher)
    ? gcmOpener(suite.cipher, keys, limit)
    : ctrOpener(suite.cipher, isEtm(suite.mac), keys, limit);

export const sealer = (suite: Suite, keys: KeyMaterial): Effect.Effect<Sealer, never, Services> =>
  isGcm(suite.cipher)
    ? gcmSealer(suite.cipher, keys)
    : ctrSealer(suite.cipher, isEtm(suite.mac), keys);
