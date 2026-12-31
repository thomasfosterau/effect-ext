/**
 * An in-memory `NDEFReader` for tests of code that uses `Nfc`: {@link layer}
 * provides the real adapter over it, plus {@link Control}, which holds tags to
 * the device.
 *
 * @since 0.15.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import {
  make as makeNfc,
  type NdefMessageInput,
  type NdefReaderConstructorLike,
  type NdefReadingEventLike,
  type NdefRecordLike,
  Nfc,
} from "../Nfc.ts";

/**
 * The in-memory reader's setup: `supported` (default `true`) builds the
 * unsupported service when `false`; `makeReadOnly` (default `true`) leaves that
 * method out when `false`, as Chromium before 100 does; `refusal` is what the
 * device starts out refusing with (see {@link Control}).
 *
 * @since 0.15.0
 * @category models
 */
export interface Options {
  readonly supported?: boolean;
  readonly makeReadOnly?: boolean;
  readonly refusal?: Refusal;
}

/**
 * Why the device refuses to scan or write, as the `DOMException` name it
 * rejects with: the permission was denied (`NotAllowedError`), NFC is turned
 * off (`NotReadableError`), or the device has none (`NotSupportedError`).
 *
 * @since 0.15.0
 * @category models
 */
export type Refusal = "NotAllowedError" | "NotReadableError" | "NotSupportedError";

/**
 * A tag held to the device: its `serialNumber` (default `""`) and the
 * `records` on it (default none), `data` as text or bytes.
 *
 * @since 0.15.0
 * @category models
 */
export interface Tag {
  readonly serialNumber?: string;
  readonly records?: ReadonlyArray<TagRecord>;
}

/**
 * A record on a {@link Tag}.
 *
 * @since 0.15.0
 * @category models
 */
export interface TagRecord {
  readonly recordType: string;
  readonly mediaType?: string;
  readonly id?: string;
  readonly encoding?: string;
  readonly lang?: string;
  readonly data?: string | Uint8Array;
}

/**
 * Drives the in-memory reader.
 *
 * - `tap(tag?)` — holds a tag to the device: every scan reads it, and a write or
 *   `makeReadOnly` that is waiting is carried out on it. A write that does not
 *   overwrite rejects if it has records.
 * - `tapUnreadable` — holds one that can't be read: `readingerror` on every
 *   scan, and `NetworkError` for what is waiting.
 * - `refuse(why)` — refuses every scan and write from now on, `None` to allow
 *   them again.
 * - `scanning` — how many scans are running.
 * - `waiting` — whether a write or `makeReadOnly` waits for a tag.
 * - `written` — each message written, and `locked` the serial number of each
 *   tag made read-only.
 *
 * @since 0.15.0
 * @category services
 */
export class Control extends Context.Service<
  Control,
  {
    readonly tap: (tag?: Tag) => Effect.Effect<void>;
    readonly tapUnreadable: Effect.Effect<void>;
    readonly refuse: (why: Option.Option<Refusal>) => Effect.Effect<void>;
    readonly scanning: Effect.Effect<number>;
    readonly waiting: Effect.Effect<boolean>;
    readonly written: Effect.Effect<ReadonlyArray<NdefMessageInput>>;
    readonly locked: Effect.Effect<ReadonlyArray<string>>;
  }
>()("@thomasfosterau/effect-platform-browser/BrowserTesting/NfcControl") {}

/**
 * What {@link make} builds: the `Nfc` service over the in-memory reader, and
 * the {@link Control} that drives it.
 *
 * @since 0.15.0
 * @category models
 */
export interface Fixture {
  readonly nfc: Nfc["Service"];
  readonly control: Control["Service"];
}

const domError = (name: string, message: string) => new DOMException(message, name);

const toRecord = ({ data, ...record }: TagRecord): NdefRecordLike => ({
  ...record,
  data: Option.getOrNull(
    Option.map(Option.fromUndefinedOr(data), (payload) => {
      const bytes = Predicate.isString(payload) ? new TextEncoder().encode(payload) : payload;
      return new DataView(bytes.slice().buffer);
    }),
  ),
});

/** What waits for a tag: `run` carries it out, or says what the browser would reject with. */
interface Pending {
  readonly run: (tag: Tag) => Option.Option<DOMException>;
  readonly resolve: () => void;
  readonly reject: (cause: DOMException) => void;
}

interface State {
  refusal: Option.Option<Refusal>;
  pending: Option.Option<Pending>;
}

type Listener = (event: NdefReadingEventLike) => void;

/** What a `readingerror` event carries: nothing. */
const NOTHING_READ: NdefReadingEventLike = { serialNumber: "", message: { records: [] } };

/**
 * Builds an in-memory `NDEFReader`: the `Nfc` service over it, and its
 * {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { TestNfc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { nfc } = TestNfc.make({ refusal: "NotReadableError" })
 * Effect.runPromise(Effect.flip(nfc.write("hello"))).then(
 *   (error) => console.log(error.reason), // "NotReadable": NFC is turned off
 * )
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (options?: Options): Fixture => {
  const state: State = {
    refusal: Option.fromUndefinedOr(options?.refusal),
    pending: Option.none(),
  };
  const scans: Array<Reader> = [];
  const written: Array<NdefMessageInput> = [];
  const locked: Array<string> = [];

  /** The browser holds one operation at a time: a new one aborts the last. */
  const settlePending = (settle: (pending: Pending) => void): void => {
    const { pending } = state;
    state.pending = Option.none();
    Option.map(pending, settle);
  };
  const abortPending = (): void =>
    settlePending(({ reject }) => reject(domError("AbortError", "the operation was aborted")));
  const refused = (): Option.Option<Promise<never>> =>
    Option.map(state.refusal, (why) => Promise.reject(domError(why, "NFC refused")));
  const whenTapped = (signal: AbortSignal, run: Pending["run"]): Promise<void> =>
    Option.getOrElse(refused(), () => {
      abortPending();
      signal.addEventListener("abort", abortPending, { once: true });
      return new Promise<void>((resolve, reject) => {
        state.pending = Option.some({ run, resolve, reject });
      });
    });

  class Reader {
    readonly #listeners: Array<{ readonly type: string; readonly listener: Listener }> = [];
    addEventListener(type: string, listener: Listener): void {
      this.#listeners.push({ type, listener });
    }
    removeEventListener(type: string, listener: Listener): void {
      const index = this.#listeners.findIndex(
        (entry) => entry.type === type && entry.listener === listener,
      );
      this.#listeners.splice(index, 1);
    }
    emit(type: string, event: NdefReadingEventLike): void {
      this.#listeners
        .filter((entry) => entry.type === type)
        .forEach(({ listener }) => listener(event));
    }
    scan({ signal }: { readonly signal: AbortSignal }): Promise<void> {
      return Option.getOrElse(refused(), () => {
        scans.push(this);
        signal.addEventListener("abort", () => scans.splice(scans.indexOf(this), 1), {
          once: true,
        });
        return Promise.resolve();
      });
    }
    write(
      message: NdefMessageInput,
      { overwrite, signal }: { readonly overwrite: boolean; readonly signal: AbortSignal },
    ): Promise<void> {
      return whenTapped(signal, (tag) => {
        if (!overwrite && Array.isReadonlyArrayNonEmpty(tag.records ?? [])) {
          return Option.some(domError("NotAllowedError", "the tag has records"));
        }
        written.push(message);
        return Option.none();
      });
    }
  }
  class LockingReader extends Reader {
    makeReadOnly({ signal }: { readonly signal: AbortSignal }): Promise<void> {
      return whenTapped(signal, (tag) => {
        locked.push(tag.serialNumber ?? "");
        return Option.none();
      });
    }
  }
  // A scan that ends on this event leaves `scans`, so each is told from a copy.
  const emit = (type: string, event: NdefReadingEventLike): void =>
    Array.forEach([...scans], (scan) => scan.emit(type, event));
  const NDEFReader: NdefReaderConstructorLike =
    options?.makeReadOnly === false ? Reader : LockingReader;
  return {
    nfc: makeNfc(options?.supported === false ? undefined : NDEFReader),
    control: Control.of({
      tap: (tag = {}) =>
        Effect.sync(() => {
          emit("reading", {
            serialNumber: tag.serialNumber ?? "",
            message: { records: Array.map(tag.records ?? [], toRecord) },
          });
          settlePending(({ run, resolve, reject }) =>
            Option.match(run(tag), { onNone: resolve, onSome: reject }),
          );
        }),
      tapUnreadable: Effect.sync(() => {
        emit("readingerror", NOTHING_READ);
        settlePending(({ reject }) => reject(domError("NetworkError", "the tag was lost")));
      }),
      refuse: (why) =>
        Effect.sync(() => {
          state.refusal = why;
        }),
      scanning: Effect.sync(() => scans.length),
      waiting: Effect.sync(() => Option.isSome(state.pending)),
      written: Effect.sync(() => [...written]),
      locked: Effect.sync(() => [...locked]),
    }),
  };
};

/**
 * Provides `Nfc` over a fresh in-memory reader, and its {@link Control}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Nfc } from "@thomasfosterau/effect-platform-browser"
 * import { TestNfc } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.flip(Nfc.makeReadOnly)
 * Effect.runPromise(
 *   Effect.provide(program, TestNfc.layer({ refusal: "NotAllowedError" })),
 * ).then((error) => console.log(error.reason)) // "NotAllowed"
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer = (options?: Options): Layer.Layer<Nfc | Control> =>
  Layer.syncContext(() => {
    const { nfc, control } = make(options);
    return Context.make(Nfc, nfc).pipe(Context.add(Control, control));
  });
