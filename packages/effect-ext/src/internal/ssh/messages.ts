/**
 * The SSH messages a server reads and writes (RFC 4250 section 4.1), each a
 * number and a codec for what follows it.
 *
 * @internal
 */
import type * as Option from "effect/Option";
import * as Wire from "./wire.ts";

export interface Message<A> {
  readonly id: number;
  readonly codec: Wire.Codec<A>;
}

const message = <A>(id: number, codec: Wire.Codec<A>): Message<A> => ({ id, codec });

const noFields = Wire.struct({});
const channel = Wire.struct({ recipient: Wire.uint32 });

// Transport (RFC 4253, and RFC 8308 for `ExtInfo`).
export const Disconnect = message(
  1,
  Wire.struct({ reason: Wire.uint32, description: Wire.string, language: Wire.string }),
);
export const IGNORE = 2;
export const Unimplemented = message(3, Wire.struct({ sequence: Wire.uint32 }));
export const DEBUG = 4;
export const ServiceRequest = message(5, Wire.struct({ service: Wire.text }));
export const ServiceAccept = message(6, Wire.struct({ service: Wire.text }));
export const ExtInfo = message(7, Wire.struct({ count: Wire.uint32, extensions: Wire.rest }));

// Key exchange (RFC 4253 section 7, RFC 8731).
export const KexInit = message(
  20,
  Wire.struct({
    cookie: Wire.fixed(16),
    keyExchange: Wire.names,
    hostKey: Wire.names,
    cipherIn: Wire.names,
    cipherOut: Wire.names,
    macIn: Wire.names,
    macOut: Wire.names,
    compressionIn: Wire.names,
    compressionOut: Wire.names,
    languageIn: Wire.names,
    languageOut: Wire.names,
    guessFollows: Wire.boolean,
    reserved: Wire.uint32,
  }),
);
export const NewKeys = message(21, noFields);
export const KexEcdhInit = message(30, Wire.struct({ publicKey: Wire.string }));
export const KexEcdhReply = message(
  31,
  Wire.struct({ hostKey: Wire.string, publicKey: Wire.string, signature: Wire.string }),
);

// Authentication (RFC 4252).
export const UserAuthRequest = message(
  50,
  Wire.struct({
    username: Wire.text,
    service: Wire.text,
    method: Wire.text,
    fields: Wire.rest,
  }),
);
export const UserAuthFailure = message(
  51,
  Wire.struct({ methods: Wire.names, partial: Wire.boolean }),
);
export const UserAuthSuccess = message(52, noFields);
export const UserAuthPkOk = message(60, Wire.struct({ algorithm: Wire.text, key: Wire.string }));

// Connection (RFC 4254).
export const GlobalRequest = message(
  80,
  Wire.struct({ name: Wire.string, wantReply: Wire.boolean, fields: Wire.rest }),
);
export const RequestFailure = message(82, noFields);
export const ChannelOpen = message(
  90,
  Wire.struct({
    type: Wire.text,
    sender: Wire.uint32,
    window: Wire.uint32,
    maxPacket: Wire.uint32,
    fields: Wire.rest,
  }),
);
export const ChannelOpenConfirmation = message(
  91,
  Wire.struct({
    recipient: Wire.uint32,
    sender: Wire.uint32,
    window: Wire.uint32,
    maxPacket: Wire.uint32,
  }),
);
export const ChannelOpenFailure = message(
  92,
  Wire.struct({
    recipient: Wire.uint32,
    reason: Wire.uint32,
    description: Wire.text,
    language: Wire.text,
  }),
);
export const ChannelWindowAdjust = message(
  93,
  Wire.struct({ recipient: Wire.uint32, bytes: Wire.uint32 }),
);
export const ChannelData = message(94, Wire.struct({ recipient: Wire.uint32, data: Wire.string }));
export const ChannelExtendedData = message(
  95,
  Wire.struct({ recipient: Wire.uint32, type: Wire.uint32, data: Wire.string }),
);
export const ChannelEof = message(96, channel);
export const ChannelClose = message(97, channel);
export const ChannelRequest = message(
  98,
  Wire.struct({
    recipient: Wire.uint32,
    type: Wire.text,
    wantReply: Wire.boolean,
    fields: Wire.rest,
  }),
);
export const ChannelSuccess = message(99, channel);
export const ChannelFailure = message(100, channel);

// What follows the named fields in a `publickey` or `password` request, and
// the two blobs a public key signature is made of.
export const PasswordFields = Wire.struct({ change: Wire.boolean, password: Wire.text });
export const PublicKeyFields = Wire.struct({
  signed: Wire.boolean,
  algorithm: Wire.text,
  key: Wire.string,
  signature: Wire.rest,
});
export const KeyBlob = Wire.struct({ algorithm: Wire.text, bytes: Wire.string });

// The channel requests a session answers (RFC 4254 section 6).
export const PtyFields = Wire.struct({
  type: Wire.text,
  columns: Wire.uint32,
  rows: Wire.uint32,
  width: Wire.uint32,
  height: Wire.uint32,
  modes: Wire.string,
});
export const WindowFields = Wire.struct({
  columns: Wire.uint32,
  rows: Wire.uint32,
  width: Wire.uint32,
  height: Wire.uint32,
});
export const EnvFields = Wire.struct({ name: Wire.text, value: Wire.text });
export const ExecFields = Wire.struct({ command: Wire.text });
export const ExitStatusFields = Wire.struct({ status: Wire.uint32 });

/** A whole payload: the message's number, then its fields. */
export const encode = <A>(type: Message<A>, value: A): Uint8Array<ArrayBuffer> =>
  Wire.concat([Uint8Array.of(type.id), Wire.encode(type.codec, value)]);

/** The fields of a payload whose number has been matched. */
export const decode = <A>(type: Message<A>, payload: Uint8Array): Option.Option<A> =>
  Wire.decode(type.codec, payload.subarray(1));
