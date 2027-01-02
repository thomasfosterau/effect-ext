/**
 * How an SSH connection fails. `SshServer` exports these.
 *
 * @internal
 */
import * as Schema from "effect/Schema";

/**
 * The client broke the protocol: bytes that are not SSH, a malformed packet
 * or message, or one sent out of turn.
 *
 * @since 0.20.0
 * @category errors
 */
export class ProtocolError extends Schema.TaggedError<
  ProtocolError,
  { readonly brand: unique symbol }
>()("ProtocolError", { message: Schema.String }) {}

/**
 * The client supports none of the server's algorithms for one part of the
 * connection.
 *
 * @since 0.20.0
 * @category errors
 */
export class NoCommonAlgorithm extends Schema.TaggedError<
  NoCommonAlgorithm,
  { readonly brand: unique symbol }
>()("NoCommonAlgorithm", {
  kind: Schema.Literals(["key exchange", "host key", "cipher", "MAC", "compression"]),
  /** What the client offered. */
  offered: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `no common ${this.kind} algorithm`;
  }
}

/**
 * A packet's authentication tag did not match: it was altered or damaged on
 * the way.
 *
 * @since 0.20.0
 * @category errors
 */
export class InvalidTag extends Schema.TaggedError<InvalidTag, { readonly brand: unique symbol }>()(
  "InvalidTag",
  {},
) {
  override get message(): string {
    return "a packet failed authentication";
  }
}

/**
 * The client reached one of the server's limits.
 *
 * @since 0.20.0
 * @category errors
 */
export class LimitReached extends Schema.TaggedError<
  LimitReached,
  { readonly brand: unique symbol }
>()("LimitReached", {
  limit: Schema.Literals([
    "handshakeTime",
    "idleTime",
    "connectionTime",
    "packetSize",
    "authenticationAttempts",
    "pendingReplies",
  ]),
}) {
  override get message(): string {
    return `limit reached: ${this.limit}`;
  }
}

/**
 * The connection ended before the client signed in, or while a session was
 * running.
 *
 * @since 0.20.0
 * @category errors
 */
export class ClientDisconnected extends Schema.TaggedError<
  ClientDisconnected,
  { readonly brand: unique symbol }
>()("ClientDisconnected", {
  message: Schema.String,
  /** The socket's own error, if it closed without an SSH goodbye. */
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
