/**
 * Which algorithms a connection uses (RFC 4253 section 7.1).
 *
 * @internal
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { NoCommonAlgorithm } from "./errors.ts";
import type * as Messages from "./messages.ts";
import { type CipherName, isGcm, type MacName, type Suite } from "./protection.ts";
import type { Codec } from "./wire.ts";

export type KexInit = typeof Messages.KexInit extends Messages.Message<infer A> ? A : Codec<never>;

const KEY_EXCHANGES = ["curve25519-sha256", "curve25519-sha256@libssh.org"] as const;
const HOST_KEYS = ["ssh-ed25519"] as const;
const CIPHERS: ReadonlyArray<CipherName> = [
  "aes128-gcm@openssh.com",
  "aes256-gcm@openssh.com",
  "aes128-ctr",
  "aes256-ctr",
];
const MACS = [
  "hmac-sha2-256-etm@openssh.com",
  "hmac-sha2-256",
] as const satisfies ReadonlyArray<MacName>;
const COMPRESSIONS = ["none"] as const;

/** Names that mark a feature in the key exchange list, and are never chosen from it. */
const STRICT_CLIENT = "kex-strict-c-v00@openssh.com";
const STRICT_SERVER = "kex-strict-s-v00@openssh.com";
const EXT_INFO_CLIENT = "ext-info-c";

/** The server's side of the negotiation. Strict key exchange is only offered in the first. */
export const offer = (cookie: Uint8Array, first: boolean): KexInit => ({
  cookie,
  keyExchange: first ? [...KEY_EXCHANGES, STRICT_SERVER] : KEY_EXCHANGES,
  hostKey: HOST_KEYS,
  cipherIn: CIPHERS,
  cipherOut: CIPHERS,
  macIn: MACS,
  macOut: MACS,
  compressionIn: COMPRESSIONS,
  compressionOut: COMPRESSIONS,
  languageIn: [],
  languageOut: [],
  guessFollows: false,
  reserved: 0,
});

export interface Agreement {
  /** From the client, and to it. */
  readonly in: Suite;
  readonly out: Suite;
  /** The client sent a key exchange message for a guess that turned out wrong. */
  readonly skipGuess: boolean;
  readonly strict: boolean;
  readonly extInfo: boolean;
}

/** The client's first algorithm that the server has too. */
const choose = <A extends string>(
  kind: NoCommonAlgorithm["kind"],
  offered: ReadonlyArray<string>,
  supported: ReadonlyArray<A>,
): Result.Result<A, NoCommonAlgorithm> =>
  Result.fromOption(
    Array.findFirst(offered, (name) => Array.findFirst(supported, (own) => own === name)),
    () => new NoCommonAlgorithm({ kind, offered }),
  );

const chooseSuite = (
  ciphers: ReadonlyArray<string>,
  macs: ReadonlyArray<string>,
): Result.Result<Suite, NoCommonAlgorithm> =>
  Result.gen(function* () {
    const cipher = yield* choose("cipher", ciphers, CIPHERS);
    // A cipher that authenticates itself leaves the MAC unused.
    const mac = isGcm(cipher) ? MACS[0] : yield* choose("MAC", macs, MACS);

    return { cipher, mac };
  });

const guessedWrong = (client: KexInit): boolean =>
  !Option.contains(Array.head(client.keyExchange), KEY_EXCHANGES[0]) ||
  !Option.contains(Array.head(client.hostKey), HOST_KEYS[0]);

export const negotiate = (client: KexInit): Result.Result<Agreement, NoCommonAlgorithm> =>
  Result.gen(function* () {
    yield* choose("key exchange", client.keyExchange, KEY_EXCHANGES);
    yield* choose("host key", client.hostKey, HOST_KEYS);
    const suites = {
      in: yield* chooseSuite(client.cipherIn, client.macIn),
      out: yield* chooseSuite(client.cipherOut, client.macOut),
    };
    yield* choose("compression", client.compressionIn, COMPRESSIONS);
    yield* choose("compression", client.compressionOut, COMPRESSIONS);

    return {
      ...suites,
      skipGuess: client.guessFollows && guessedWrong(client),
      strict: client.keyExchange.includes(STRICT_CLIENT),
      extInfo: client.keyExchange.includes(EXT_INFO_CLIENT),
    };
  });
