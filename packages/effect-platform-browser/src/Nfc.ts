/**
 * Web NFC (`NDEFReader`) as an Effect service: read the NDEF tags held to the
 * device, and write to them.
 *
 * Only Chromium on Android ships it, in a top-level secure page, behind a
 * permission it asks for from a user gesture. `supported: false` is the common
 * case.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { LanguageTag } from "@thomasfosterau/effect-ext/Langtag";
import type { MediaType } from "@thomasfosterau/effect-ext/Mime";
import { reasonOf } from "./internal/dom.ts";
import { ambientNdefReader } from "./internal/globals.ts";

/**
 * The structural slice of an `NDEFRecord` this module reads.
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefRecordLike {
  readonly recordType: string;
  readonly mediaType?: string | null;
  readonly id?: string | null;
  readonly encoding?: string | null;
  readonly lang?: string | null;
  readonly data?: DataView | null;
}

/**
 * The structural slice of an `NDEFReadingEvent` this module reads.
 * `readingerror`, a plain `Event`, is read for nothing.
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefReadingEventLike {
  readonly serialNumber: string;
  readonly message: { readonly records: ReadonlyArray<NdefRecordLike> };
}

/**
 * A record to write. `recordType` is a well-known type (`"text"`, `"url"`,
 * `"mime"`, `"empty"`, …), an external type (`"example.com:shop"`), or a local
 * one within another record (`":act"`).
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefRecordInput {
  readonly recordType: string;
  readonly mediaType?: MediaType.MediaType;
  readonly id?: string;
  readonly encoding?: string;
  readonly lang?: LanguageTag.LanguageTag;
  readonly data?: string | BufferSource | NdefRecordsInput;
}

/**
 * The records of a message to write, or of a record that holds others.
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefRecordsInput {
  readonly records: ReadonlyArray<NdefRecordInput>;
}

/**
 * A message to write: text (one `"text"` record), bytes (one
 * `application/octet-stream` record), or records.
 *
 * @since 0.15.0
 * @category models
 */
export type NdefMessageInput = string | BufferSource | NdefRecordsInput;

/**
 * The structural slice of an `NDEFReader` this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefReaderLike extends Stream.EventListener<NdefReadingEventLike> {
  scan(options: { readonly signal: AbortSignal }): Promise<void>;
  write(
    message: NdefMessageInput,
    options: { readonly overwrite: boolean; readonly signal: AbortSignal },
  ): Promise<void>;
  makeReadOnly?(options: { readonly signal: AbortSignal }): Promise<void>;
}

/**
 * The structural slice of the `NDEFReader` constructor.
 *
 * @since 0.15.0
 * @category models
 */
export type NdefReaderConstructorLike = new () => NdefReaderLike;

/**
 * A record read from a tag. `data` is its payload: `encoding` says how a
 * `"text"` record's is encoded.
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefRecord {
  readonly recordType: string;
  readonly mediaType: Option.Option<string>;
  readonly id: Option.Option<string>;
  readonly encoding: Option.Option<string>;
  readonly lang: Option.Option<string>;
  readonly data: Option.Option<DataView>;
}

/**
 * A tag that was read. `serialNumber` is `""` where the tag has none to
 * give.
 *
 * @since 0.15.0
 * @category models
 */
export interface NdefReading {
  readonly serialNumber: string;
  readonly records: ReadonlyArray<NdefRecord>;
}

/**
 * How {@link write} treats a tag that has records already: `overwrite`
 * (default `true`) replaces them, and `false` fails `NotAllowed`.
 *
 * @since 0.15.0
 * @category models
 */
export interface WriteOptions {
  readonly overwrite?: boolean;
}

/**
 * Why an NFC operation failed.
 *
 * - `Unsupported` — the agent has no `NDEFReader`, or the device no NFC.
 * - `NotAllowed` — the user or a policy refused the permission, the page had
 *   no user gesture to ask with or is in a frame, or `overwrite: false` met a
 *   written tag.
 * - `NotReadable` — NFC is there but the browser can't use it: most often it is
 *   turned off in the device's settings.
 * - `UnreadableTag` — a tag was held to the device that could not be read.
 * - `NetworkError` — the tag left before the transfer was done, or refused it.
 *   Asking the user to hold it again makes sense.
 * - `InvalidMessage` — the message is not one NDEF can hold.
 * - `Aborted` — a later write took this one's place, since the browser holds
 *   one at a time, or the page was hidden while it waited.
 * - `Failed` — any other rejection; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type NfcErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "NotReadable"
  | "UnreadableTag"
  | "NetworkError"
  | "InvalidMessage"
  | "Aborted"
  | "Failed";

/**
 * An NFC operation that failed. `cause` carries the browser's rejection, where
 * there was one.
 *
 * @since 0.15.0
 * @category errors
 */
export class NfcError extends Schema.TaggedError<NfcError, { readonly brand: unique symbol }>()(
  "NfcError",
  {
    operation: Schema.Literals(["scan", "write", "makeReadOnly"]),
    reason: Schema.Literals([
      "Unsupported",
      "NotAllowed",
      "NotReadable",
      "UnreadableTag",
      "NetworkError",
      "InvalidMessage",
      "Aborted",
      "Failed",
    ]),
    message: Schema.String,
    cause: Schema.Unknown,
  },
) {}

const nfcError = (operation: NfcError["operation"], reason: NfcErrorReason, cause: unknown) =>
  new NfcError({ operation, reason, cause, message: `NFC ${operation}: ${reason}` });

const REJECTION_REASONS = {
  NotAllowedError: "NotAllowed",
  SecurityError: "NotAllowed",
  InvalidStateError: "NotAllowed",
  NotSupportedError: "Unsupported",
  NotReadableError: "NotReadable",
  NetworkError: "NetworkError",
  AbortError: "Aborted",
  SyntaxError: "InvalidMessage",
  TypeError: "InvalidMessage",
} satisfies Readonly<Record<string, NfcErrorReason>>;

const rejected = (operation: NfcError["operation"]) => (cause: unknown) =>
  nfcError(operation, reasonOf(cause, REJECTION_REASONS, "Failed"), cause);

/**
 * The NFC service. Provide {@link layer} in a page, or `TestNfc.layer` from
 * `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `supported` — whether the agent has `NDEFReader`. The device may still have
 *   no NFC, which fails `Unsupported`.
 * - `scan` — each tag read while the stream runs. Scanning starts when the
 *   stream does, and stops when it ends or is interrupted. A tag that can't be
 *   read fails it with `UnreadableTag`; retry on that reason to keep going.
 * - `write` — writes to the next tag held to the device, waiting for one.
 *   Interruption gives up.
 * - `makeReadOnly` — locks the next tag for good, waiting for one.
 *
 * @since 0.15.0
 * @category services
 */
export class Nfc extends Context.Service<
  Nfc,
  {
    readonly supported: boolean;
    readonly scan: Stream.Stream<NdefReading, NfcError>;
    readonly write: (
      message: NdefMessageInput,
      options?: WriteOptions,
    ) => Effect.Effect<void, NfcError>;
    readonly makeReadOnly: Effect.Effect<void, NfcError>;
  }
>()("@thomasfosterau/effect-platform-browser/Nfc") {}

const readRecord = (record: NdefRecordLike): NdefRecord => ({
  recordType: record.recordType,
  mediaType: Option.fromNullishOr(record.mediaType),
  id: Option.fromNullishOr(record.id),
  encoding: Option.fromNullishOr(record.encoding),
  lang: Option.fromNullishOr(record.lang),
  data: Option.fromNullishOr(record.data),
});

const unsupported = (): Nfc["Service"] =>
  Nfc.of({
    supported: false,
    scan: Stream.fail(nfcError("scan", "Unsupported", undefined)),
    write: () => Effect.fail(nfcError("write", "Unsupported", undefined)),
    makeReadOnly: Effect.fail(nfcError("makeReadOnly", "Unsupported", undefined)),
  });

/**
 * Builds the {@link Nfc} service over an `NDEFReader` constructor; `undefined`
 * builds the unsupported service. {@link layer} passes the ambient one.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Nfc } from "@thomasfosterau/effect-platform-browser"
 *
 * const nfc = Nfc.make()
 * Effect.runPromise(Effect.flip(nfc.write("hello"))).then(
 *   (error) => console.log(error.reason), // "Unsupported"
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (NDEFReader?: NdefReaderConstructorLike): Nfc["Service"] => {
  if (NDEFReader === undefined) return unsupported();
  const scan = Stream.callback<NdefReading, NfcError>((queue) => {
    const onReading = ({ serialNumber, message }: NdefReadingEventLike): void => {
      Queue.offerUnsafe(queue, { serialNumber, records: Array.map(message.records, readRecord) });
    };
    const onUnreadable = (): void => {
      Queue.failCauseUnsafe(queue, Cause.fail(nfcError("scan", "UnreadableTag", undefined)));
    };
    return Effect.acquireRelease(
      Effect.sync(() => {
        const reader = new NDEFReader();
        reader.addEventListener("reading", onReading);
        reader.addEventListener("readingerror", onUnreadable);
        return { reader, controller: new AbortController() };
      }),
      ({ reader, controller }) =>
        Effect.sync(() => {
          controller.abort();
          reader.removeEventListener("reading", onReading);
          reader.removeEventListener("readingerror", onUnreadable);
        }),
    ).pipe(
      Effect.flatMap(({ reader, controller }) =>
        Effect.tryPromise({
          try: () => reader.scan({ signal: controller.signal }),
          catch: rejected("scan"),
        }),
      ),
      // Through the queue: see `IdleDetection.watch`.
      Effect.catch((error) => Queue.fail(queue, error)),
    );
  });
  return Nfc.of({
    supported: true,
    scan,
    write: (message, options) =>
      Effect.tryPromise({
        try: (signal) =>
          new NDEFReader().write(message, { overwrite: options?.overwrite ?? true, signal }),
        catch: rejected("write"),
      }),
    makeReadOnly: Effect.suspend(() => {
      const reader = new NDEFReader();
      const lock = reader.makeReadOnly?.bind(reader);
      return lock === undefined
        ? Effect.fail(nfcError("makeReadOnly", "Unsupported", undefined))
        : Effect.tryPromise({ try: (signal) => lock({ signal }), catch: rejected("makeReadOnly") });
    }),
  });
};

/**
 * The {@link Nfc} service over the ambient `NDEFReader`; reports `supported:
 * false` where there is none, which is everywhere but Chromium on Android.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Nfc } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.map(Nfc.Nfc, (nfc) => nfc.supported)
 * Effect.runPromise(Effect.provide(program, Nfc.layer)).then(console.log) // false under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Nfc> = Layer.sync(Nfc, () =>
  make(Option.getOrUndefined(ambientNdefReader())),
);

/**
 * Each tag read while the stream runs, from the {@link Nfc} service.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { Nfc } from "@thomasfosterau/effect-platform-browser"
 * import { TestNfc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestNfc.Control
 *   const tag = yield* Effect.forkChild(Stream.runHead(Nfc.scan), { startImmediately: true })
 *   yield* control.tap({ serialNumber: "04:a2", records: [{ recordType: "empty" }] })
 *   return Option.map(yield* Fiber.join(tag), (reading) => reading.serialNumber)
 * })
 * Effect.runPromise(Effect.provide(program, TestNfc.layer())).then(console.log)
 * // { _id: "Option", _tag: "Some", value: "04:a2" }
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const scan: Stream.Stream<NdefReading, NfcError, Nfc> = Stream.unwrap(
  Effect.map(Nfc, (nfc) => nfc.scan),
);

/**
 * Writes `message` to the next tag held to the device, through the
 * {@link Nfc} service. It waits for one: bound it with `Effect.timeout`, or
 * interrupt it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import { Nfc } from "@thomasfosterau/effect-platform-browser"
 * import { TestNfc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestNfc.Control
 *   const writing = yield* Effect.forkChild(
 *     Nfc.write({ records: [{ recordType: "url", data: "https://example.com" }] }),
 *     { startImmediately: true },
 *   )
 *   yield* control.tap()
 *   yield* Fiber.join(writing)
 *   return (yield* control.written).length
 * })
 * Effect.runPromise(Effect.provide(program, TestNfc.layer())).then(console.log) // 1
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const write = (
  message: NdefMessageInput,
  options?: WriteOptions,
): Effect.Effect<void, NfcError, Nfc> => Effect.flatMap(Nfc, (nfc) => nfc.write(message, options));

/**
 * Locks the next tag held to the device, through the {@link Nfc} service. It
 * can't be undone: nothing writes to that tag again.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Fiber from "effect/Fiber"
 * import { Nfc } from "@thomasfosterau/effect-platform-browser"
 * import { TestNfc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestNfc.Control
 *   const locking = yield* Effect.forkChild(Nfc.makeReadOnly, { startImmediately: true })
 *   yield* control.tap({ serialNumber: "04:a2" })
 *   yield* Fiber.join(locking)
 *   return yield* control.locked
 * })
 * Effect.runPromise(Effect.provide(program, TestNfc.layer())).then(console.log) // ["04:a2"]
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const makeReadOnly: Effect.Effect<void, NfcError, Nfc> = Effect.flatMap(
  Nfc,
  (nfc) => nfc.makeReadOnly,
);
