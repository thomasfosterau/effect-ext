/**
 * The SSH connection protocol (RFC 4254): `session` channels, each running
 * the application's handler in a fiber of its own.
 *
 * @internal
 */
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashMap from "effect/HashMap";
import * as Latch from "effect/Latch";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import type * as Pull from "effect/Pull";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { Handler, Identity, Session, Size, Terminal } from "../../SshServer.ts";
import { LimitReached, ProtocolError } from "./errors.ts";
import * as Messages from "./messages.ts";
import { expectFields, type Failure, type Transport } from "./transport.ts";
import * as Wire from "./wire.ts";

/** What a channel takes from the client before the handler has read any of it. */
const WINDOW = 2 ** 18;
const MAX_DATA = 2 ** 15;
const MAX_UINT32 = 2 ** 32 - 1;
/** The sizes a terminal driver can hold, so an application may allocate by them. */
const MAX_TERMINAL_SIZE = 2 ** 16 - 1;
const MAX_ENV_VARIABLES = 64;
const MAX_ENV_LENGTH = 2 ** 15;

const UNKNOWN_CHANNEL_TYPE = 3;
const RESOURCE_SHORTAGE = 4;

/** Input the client has sent and the handler has not read: at most a window of it. */
class Inbox {
  private bytes: Uint8Array = new Uint8Array(0);
  private held = 0;
  ended = false;
  readonly arrived = Latch.makeUnsafe(false);

  push(data: Uint8Array): void {
    if (data.byteLength === 0) return;
    const length = this.held + data.length;
    if (length > this.bytes.length) {
      const grown = new Uint8Array(Math.min(WINDOW, Math.max(length, 2 * this.bytes.length)));
      grown.set(this.bytes.subarray(0, this.held));
      this.bytes = grown;
    }
    this.bytes.set(data, this.held);
    this.held = length;
    this.arrived.openUnsafe();
  }

  end(): void {
    this.ended = true;
    this.arrived.openUnsafe();
  }

  /** Everything that has arrived. */
  take(): Option.Option<Uint8Array> {
    if (this.held === 0) return Option.none();
    const taken = this.bytes.subarray(0, this.held);
    this.bytes = new Uint8Array(0);
    this.held = 0;
    if (!this.ended) this.arrived.closeUnsafe();
    return Option.some(taken);
  }
}

interface Channel {
  readonly recipient: number;
  /** What the client can still take, and in what pieces. */
  window: number;
  readonly maxPacket: number;
  readonly writable: Latch.Latch;
  /** Keeps the pieces of one write together. */
  readonly writing: Semaphore.Semaphore;
  readonly inbox: Inbox;
  /** What the client may still send, and what the handler has read since it was last told. */
  allowance: number;
  consumed: number;
  terminal: Option.Option<Terminal>;
  readonly resizes: Queue.Queue<Size, Cause.Done>;
  environment: HashMap.HashMap<string, string>;
  environmentLength: number;
  started: boolean;
  /** The handler is done, and the server has closed its side or is about to. */
  finished: boolean;
  closedByClient: boolean;
  readonly clientClose: Deferred.Deferred<void>;
}

const isOver = (channel: Channel): boolean => channel.finished || channel.closedByClient;

export interface Options<R> {
  readonly transport: Transport;
  readonly identity: Identity;
  readonly handler: Handler<R>;
  readonly maxChannels: number;
  readonly idleTime: Duration.Duration;
  /** What the handlers run in. Closing it interrupts them. */
  readonly scope: Scope.Scope;
}

export interface Connection<R> {
  /** Serves the client until the connection fails, which is also how it ends. */
  readonly run: Effect.Effect<never, Failure, R>;
  /** Whether a handler is still running. */
  readonly isBusy: () => boolean;
  /** Stops every handler, and lets go of those that wait for the client. */
  readonly release: Effect.Effect<void>;
}

const isSize = (size: Size): boolean =>
  size.columns <= MAX_TERMINAL_SIZE &&
  size.rows <= MAX_TERMINAL_SIZE &&
  size.width <= MAX_TERMINAL_SIZE &&
  size.height <= MAX_TERMINAL_SIZE;

/** What a `shell` or `exec` asks to run; `None` if it cannot be run. */
const commandOf = (type: string, fields: Uint8Array): Option.Option<Option.Option<string>> =>
  type === "shell"
    ? Option.some(Option.none())
    : Option.map(Wire.decode(Messages.ExecFields, fields), ({ command }) => Option.some(command));

const protocolError = (message: string): Effect.Effect<never, ProtocolError> =>
  Effect.fail(new ProtocolError({ message }));

export const make = Effect.fnUntraced(function* <R>(options: Options<R>) {
  const { transport } = options;
  const services = yield* Effect.context<R>();
  const channels = MutableHashMap.empty<number, Channel>();
  let nextChannel = 0;
  let lastActive = yield* Clock.currentTimeMillis;

  /** Counts as activity: data in either direction, and what a client asks of a channel. */
  const touch = Effect.map(Clock.currentTimeMillis, (now) => void (lastActive = now));

  const watchIdle: Effect.Effect<never, LimitReached> = Effect.gen(function* () {
    const limit = Duration.toMillis(options.idleTime);
    while (true) {
      const left = lastActive + limit - (yield* Clock.currentTimeMillis);
      if (left <= 0) return yield* new LimitReached({ limit: "idleTime" });
      yield* Effect.sleep(Duration.millis(left));
    }
  });

  const sendFixed = <A>(type: Messages.Message<A>, value: A): Effect.Effect<void> =>
    transport.send(() => Option.some(Messages.encode(type, value)));

  /** The next piece of `data` the client can take, or nothing if it has to be waited for. */
  const nextPiece = (channel: Channel, left: number): number =>
    isOver(channel) ? 0 : Math.min(left, channel.window, channel.maxPacket, MAX_DATA);

  const write = (channel: Channel, encode: (data: Uint8Array) => Uint8Array) => {
    return (input: Uint8Array | string): Effect.Effect<void> => {
      const data = input instanceof Uint8Array ? input : Wire.encodeText(input);
      return channel.writing.withPermits(1)(
        Effect.gen(function* () {
          let offset = 0;
          while (offset < data.length && !isOver(channel)) {
            yield* channel.writable.await;
            yield* transport.send(() => {
              const size = nextPiece(channel, data.length - offset);
              if (size === 0) return Option.none();
              const piece = data.subarray(offset, offset + size);
              offset += size;
              channel.window -= size;
              if (channel.window === 0) channel.writable.closeUnsafe();
              return Option.some(encode(piece));
            });
            yield* touch;
          }
        }),
      );
    };
  };

  /** Lets the client send again once the handler has read half a window. */
  const credit = (channel: Channel): Option.Option<Uint8Array> => {
    if (channel.consumed < WINDOW / 2 || isOver(channel)) return Option.none();
    const bytes = channel.consumed;
    channel.consumed = 0;
    channel.allowance += bytes;
    return Option.some(
      Messages.encode(Messages.ChannelWindowAdjust, { recipient: channel.recipient, bytes }),
    );
  };

  const pullInput = (channel: Channel): Pull.Pull<Array.NonEmptyReadonlyArray<Uint8Array>> =>
    Effect.suspend(() =>
      Option.match(channel.inbox.take(), {
        onSome: (bytes) => {
          channel.consumed += bytes.length;
          const taken = Array.of(bytes);
          return channel.consumed < WINDOW / 2
            ? Effect.succeed(taken)
            : Effect.as(
                transport.send(() => credit(channel)),
                taken,
              );
        },
        onNone: () =>
          channel.inbox.ended
            ? Cause.done()
            : Effect.andThen(channel.inbox.arrived.await, pullInput(channel)),
      }),
    );

  /** The client is gone from the channel: ends what its handler could still be waiting for. */
  const release = (channel: Channel): Effect.Effect<void> =>
    Effect.suspend(() => {
      channel.closedByClient = true;
      channel.inbox.end();
      channel.writable.openUnsafe();
      return Effect.andThen(
        Queue.end(channel.resizes),
        Effect.asVoid(Deferred.succeed(channel.clientClose, undefined)),
      );
    });

  const makeSession = (channel: Channel, command: Option.Option<string>): Session => {
    const { recipient } = channel;
    return {
      identity: options.identity,
      terminal: channel.terminal,
      resizes: Stream.fromQueue(channel.resizes),
      environment: channel.environment,
      command,
      input: Stream.fromPull(Effect.succeed(pullInput(channel))),
      write: write(channel, (data) => Messages.encode(Messages.ChannelData, { recipient, data })),
      writeError: write(channel, (data) =>
        Messages.encode(Messages.ChannelExtendedData, { recipient, type: 1, data }),
      ),
    };
  };

  /** Runs the handler, then closes the channel with its status. */
  const runSession = (id: number, channel: Channel, session: Session): Effect.Effect<void> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const { recipient } = channel;
        const handler = options
          .handler(session)
          .pipe(Effect.provideContext(services), Effect.asSome);
        const exit = yield* Effect.exit(
          restore(
            Effect.raceFirst(
              handler,
              Effect.as(Deferred.await(channel.clientClose), Option.none<number>()),
            ),
          ),
        );
        const status = Exit.match(exit, {
          onSuccess: (succeeded) => succeeded,
          onFailure: () => Option.some(1),
        });
        if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
          yield* Effect.logError("an SSH session's handler failed", exit.cause);
        }
        channel.finished = true;
        if (Option.isSome(status) && !channel.closedByClient) {
          yield* sendFixed(Messages.ChannelRequest, {
            recipient,
            type: "exit-status",
            wantReply: false,
            fields: Wire.encode(Messages.ExitStatusFields, { status: status.value >>> 0 }),
          });
          yield* sendFixed(Messages.ChannelEof, { recipient });
        }
        yield* sendFixed(Messages.ChannelClose, { recipient });
        if (channel.closedByClient) MutableHashMap.remove(channels, id);
      }),
    );

  const channelOf = (id: number): Effect.Effect<Channel, ProtocolError> =>
    Effect.suspend(() =>
      Option.match(MutableHashMap.get(channels, id), {
        onNone: () => protocolError("a message for a channel that is not open"),
        onSome: Effect.succeed,
      }),
    );

  const onChannelOpen = Effect.fnUntraced(function* (payload: Uint8Array) {
    const request = yield* expectFields(Messages.ChannelOpen, payload);
    const recipient = request.sender;
    const refuse = (reason: number, description: string) =>
      transport.reply(
        Messages.encode(Messages.ChannelOpenFailure, {
          recipient,
          reason,
          description,
          language: "",
        }),
      );
    if (request.type !== "session") {
      return yield* refuse(UNKNOWN_CHANNEL_TYPE, "only sessions are supported");
    }
    if (MutableHashMap.size(channels) >= options.maxChannels) {
      return yield* refuse(RESOURCE_SHORTAGE, "too many channels");
    }
    if (request.maxPacket === 0) return yield* protocolError("a channel that takes no data");
    const id = nextChannel++;
    MutableHashMap.set(channels, id, {
      recipient,
      window: request.window,
      maxPacket: request.maxPacket,
      writable: Latch.makeUnsafe(request.window > 0),
      writing: Semaphore.makeUnsafe(1),
      inbox: new Inbox(),
      allowance: WINDOW,
      consumed: 0,
      terminal: Option.none(),
      resizes: yield* Queue.sliding<Size, Cause.Done>(1),
      environment: HashMap.empty(),
      environmentLength: 0,
      started: false,
      finished: false,
      closedByClient: false,
      clientClose: yield* Deferred.make<void>(),
    });
    yield* transport.reply(
      Messages.encode(Messages.ChannelOpenConfirmation, {
        recipient,
        sender: id,
        window: WINDOW,
        maxPacket: MAX_DATA,
      }),
    );
  });

  const onWindowAdjust = Effect.fnUntraced(function* (payload: Uint8Array) {
    const { bytes, recipient } = yield* expectFields(Messages.ChannelWindowAdjust, payload);
    const channel = yield* channelOf(recipient);
    channel.window += bytes;
    if (channel.window > MAX_UINT32) return yield* protocolError("a channel window too large");
    if (channel.window > 0) channel.writable.openUnsafe();
  });

  /** Takes `data` off the channel's window, and hands it to the handler if it is input. */
  const onData = Effect.fnUntraced(function* (id: number, data: Uint8Array, isInput: boolean) {
    const channel = yield* channelOf(id);
    if (data.length > channel.allowance || channel.inbox.ended) {
      // A handler that has finished no longer reads, and its client may not know yet.
      if (isOver(channel)) return;
      return yield* protocolError("channel data beyond its window or its end");
    }
    channel.allowance -= data.length;
    yield* touch;
    if (isInput) {
      channel.inbox.push(data);
      return;
    }
    channel.consumed += data.length;
    yield* Option.match(credit(channel), {
      onNone: () => Effect.void,
      onSome: transport.reply,
    });
  });

  const onPty = (channel: Channel, fields: Uint8Array): boolean => {
    const pty = Wire.decode(Messages.PtyFields, fields);
    if (Option.isNone(pty) || channel.started || Option.isSome(channel.terminal)) return false;
    const { columns, height, rows, type, width } = pty.value;
    const size = { columns, rows, width, height };
    if (!isSize(size)) return false;
    channel.terminal = Option.some({ type, size });
    return true;
  };

  const onEnvironment = (channel: Channel, fields: Uint8Array): boolean => {
    const variable = Wire.decode(Messages.EnvFields, fields);
    const length = channel.environmentLength + fields.length;
    if (
      Option.isNone(variable) ||
      channel.started ||
      HashMap.size(channel.environment) >= MAX_ENV_VARIABLES ||
      length > MAX_ENV_LENGTH
    ) {
      return false;
    }
    channel.environmentLength = length;
    channel.environment = HashMap.set(
      channel.environment,
      variable.value.name,
      variable.value.value,
    );
    return true;
  };

  const onResize = (channel: Channel, fields: Uint8Array): boolean => {
    const size = Wire.decode(Messages.WindowFields, fields);
    if (Option.isNone(size) || Option.isNone(channel.terminal) || !isSize(size.value)) {
      return false;
    }
    if (channel.started) {
      Queue.offerUnsafe(channel.resizes, size.value);
    } else {
      channel.terminal = Option.some({ type: channel.terminal.value.type, size: size.value });
    }
    return true;
  };

  const onChannelRequest = Effect.fnUntraced(function* (payload: Uint8Array) {
    const request = yield* expectFields(Messages.ChannelRequest, payload);
    const channel = yield* channelOf(request.recipient);
    if (isOver(channel)) return;
    yield* touch;
    const { fields, type, wantReply } = request;
    const answer = (accepted: boolean) =>
      wantReply
        ? transport.reply(
            Messages.encode(accepted ? Messages.ChannelSuccess : Messages.ChannelFailure, {
              recipient: channel.recipient,
            }),
          )
        : Effect.void;
    switch (type) {
      case "pty-req":
        return yield* answer(onPty(channel, fields));
      case "env":
        return yield* answer(onEnvironment(channel, fields));
      case "window-change":
        return yield* answer(onResize(channel, fields));
      case "shell":
      case "exec": {
        const command = channel.started ? Option.none() : commandOf(type, fields);
        // Answered first: the client expects that before any output.
        yield* answer(Option.isSome(command));
        if (Option.isNone(command)) return;
        channel.started = true;
        const session = makeSession(channel, command.value);
        yield* Effect.forkIn(runSession(request.recipient, channel, session), options.scope);
        return;
      }
      default:
        return yield* answer(false);
    }
  });

  const onEof = Effect.fnUntraced(function* (payload: Uint8Array) {
    const { recipient } = yield* expectFields(Messages.ChannelEof, payload);
    const channel = yield* channelOf(recipient);
    channel.inbox.end();
  });

  const onClose = Effect.fnUntraced(function* (payload: Uint8Array) {
    const { recipient } = yield* expectFields(Messages.ChannelClose, payload);
    const channel = yield* channelOf(recipient);
    if (channel.closedByClient) return yield* protocolError("a channel closed twice");
    yield* release(channel);
    // Otherwise the handler's fiber answers once it has stopped.
    if (!channel.started) {
      yield* transport.reply(
        Messages.encode(Messages.ChannelClose, { recipient: channel.recipient }),
      );
    }
    if (!channel.started || channel.finished) MutableHashMap.remove(channels, recipient);
  });

  const onGlobalRequest = Effect.fnUntraced(function* (payload: Uint8Array) {
    const { wantReply } = yield* expectFields(Messages.GlobalRequest, payload);
    if (wantReply) yield* transport.reply(Messages.encode(Messages.RequestFailure, {}));
  });

  const handle = Effect.fnUntraced(function* (payload: Uint8Array, sequence: number) {
    switch (payload[0]) {
      case Messages.GlobalRequest.id:
        return yield* onGlobalRequest(payload);
      case Messages.ChannelOpen.id:
        return yield* onChannelOpen(payload);
      case Messages.ChannelWindowAdjust.id:
        return yield* onWindowAdjust(payload);
      case Messages.ChannelData.id: {
        const { data, recipient } = yield* expectFields(Messages.ChannelData, payload);
        return yield* onData(recipient, data, true);
      }
      case Messages.ChannelExtendedData.id: {
        const { data, recipient } = yield* expectFields(Messages.ChannelExtendedData, payload);
        return yield* onData(recipient, data, false);
      }
      case Messages.ChannelEof.id:
        return yield* onEof(payload);
      case Messages.ChannelClose.id:
        return yield* onClose(payload);
      case Messages.ChannelRequest.id:
        return yield* onChannelRequest(payload);
      // Once signed in, further requests are ignored (RFC 4252 section 5.1).
      case Messages.UserAuthRequest.id:
      case Messages.ExtInfo.id:
        return;
      default:
        return yield* transport.reply(Messages.encode(Messages.Unimplemented, { sequence }));
    }
  });

  const serve: Effect.Effect<never, Failure> = Effect.gen(function* () {
    while (true) {
      const { payload, sequence } = yield* transport.receive;
      yield* handle(payload, sequence);
    }
  });

  const connection: Connection<R> = {
    run: Effect.raceFirst(serve, watchIdle),
    isBusy: () =>
      globalThis.Array.from(MutableHashMap.values(channels)).some(
        (channel) => channel.started && !channel.finished,
      ),
    release: Effect.suspend(() =>
      Effect.forEach(MutableHashMap.values(channels), release, { concurrency: 1, discard: true }),
    ),
  };
  return connection;
});
