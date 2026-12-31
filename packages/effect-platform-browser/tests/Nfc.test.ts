import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Nfc } from "@thomasfosterau/effect-platform-browser";
import { TestNfc } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const now = { startImmediately: true } as const;
const text = (view: DataView) => new TextDecoder().decode(view);
const reasonOf = <A, R>(effect: Effect.Effect<A, Nfc.NfcError, R>) =>
  Effect.map(Effect.flip(effect), ({ operation, reason }) => ({ operation, reason }));

describe("Nfc.scan", () => {
  it.effect("reads each tag, its records' missing members as None", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const reading = yield* Effect.forkChild(Stream.runCollect(Stream.take(Nfc.scan, 2)), now);
      yield* control.tap({
        serialNumber: "04:a2",
        records: [
          { recordType: "text", encoding: "utf-8", lang: "en", data: "Héllo" },
          { recordType: "mime", mediaType: "image/png", id: "logo", data: new Uint8Array([104]) },
        ],
      });
      yield* control.tap({ records: [{ recordType: "empty" }] });
      const readings = Array.map(yield* Fiber.join(reading), ({ serialNumber, records }) => ({
        serialNumber,
        records: Array.map(records, (record) => ({
          ...record,
          data: Option.map(record.data, text),
        })),
      }));
      const none = Option.none<string>();
      expect(readings).toStrictEqual([
        {
          serialNumber: "04:a2",
          records: [
            {
              recordType: "text",
              mediaType: none,
              id: none,
              encoding: Option.some("utf-8"),
              lang: Option.some("en"),
              data: Option.some("Héllo"),
            },
            {
              recordType: "mime",
              mediaType: Option.some("image/png"),
              id: Option.some("logo"),
              encoding: none,
              lang: none,
              data: Option.some("h"),
            },
          ],
        },
        {
          serialNumber: "",
          records: [
            {
              recordType: "empty",
              mediaType: none,
              id: none,
              encoding: none,
              lang: none,
              data: none,
            },
          ],
        },
      ]);
      expect(yield* control.scanning).toBe(0);
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("stops the reader when it is interrupted, and starts only when it runs", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const before = yield* control.scanning;
      const scanning = yield* Effect.forkChild(Stream.runDrain(Nfc.scan), now);
      const during = yield* control.scanning;
      yield* Fiber.interrupt(scanning);
      expect([before, during, yield* control.scanning]).toStrictEqual([0, 1, 0]);
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("fails on a tag it can't read, and a retry reads the next one", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const failed = yield* Effect.forkChild(reasonOf(Stream.runDrain(Nfc.scan)), now);
      const retried = yield* Effect.forkChild(
        Nfc.scan.pipe(
          Stream.catchIf(
            ({ reason }) => reason === "UnreadableTag",
            () => Nfc.scan,
          ),
          Stream.runHead,
        ),
        now,
      );
      yield* control.tapUnreadable;
      expect(yield* Fiber.join(failed)).toStrictEqual({
        operation: "scan",
        reason: "UnreadableTag",
      });
      yield* Effect.yieldNow;
      yield* control.tap({ serialNumber: "next" });
      expect(Option.map(yield* Fiber.join(retried), (tag) => tag.serialNumber)).toStrictEqual(
        Option.some("next"),
      );
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("fails NotReadable while NFC is turned off", () =>
    Effect.gen(function* () {
      expect(yield* reasonOf(Stream.runDrain(Nfc.scan))).toStrictEqual({
        operation: "scan",
        reason: "NotReadable",
      });
    }).pipe(Effect.provide(TestNfc.layer({ refusal: "NotReadableError" }))),
  );
});

describe("Nfc.write", () => {
  it.effect("waits for a tag, and overwrites one unless told not to", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const written = { records: [{ recordType: "text", data: "old" }] };
      const replacing = yield* Effect.forkChild(Nfc.write("new"), now);
      yield* control.tap(written);
      yield* Fiber.join(replacing);
      const keeping = yield* Effect.forkChild(
        reasonOf(Nfc.write("newer", { overwrite: false })),
        now,
      );
      yield* control.tap(written);
      expect(yield* Fiber.join(keeping)).toStrictEqual({
        operation: "write",
        reason: "NotAllowed",
      });
      const first = yield* Effect.forkChild(Nfc.write("first", { overwrite: false }), now);
      yield* control.tap();
      yield* Fiber.join(first);
      expect(yield* control.written).toStrictEqual(["new", "first"]);
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("gives up when it is interrupted", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const writing = yield* Effect.forkChild(Nfc.write("never"), now);
      const during = yield* control.waiting;
      yield* Fiber.interrupt(writing);
      yield* control.tap();
      expect({ during, after: yield* control.waiting, written: yield* control.written }).toEqual({
        during: true,
        after: false,
        written: [],
      });
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("fails Aborted when a later write replaces it, NetworkError when the tag is lost", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const first = yield* Effect.forkChild(reasonOf(Nfc.write("first")), now);
      const second = yield* Effect.forkChild(reasonOf(Nfc.write("second")), now);
      yield* control.tapUnreadable;
      expect([yield* Fiber.join(first), yield* Fiber.join(second)]).toStrictEqual([
        { operation: "write", reason: "Aborted" },
        { operation: "write", reason: "NetworkError" },
      ]);
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("fails NotAllowed until the permission is given", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const refused = yield* reasonOf(Nfc.write("text"));
      yield* control.refuse(Option.none());
      const writing = yield* Effect.forkChild(Nfc.write("text"), now);
      yield* control.tap();
      yield* Fiber.join(writing);
      expect(refused.reason).toBe("NotAllowed");
      expect(yield* control.written).toStrictEqual(["text"]);
    }).pipe(Effect.provide(TestNfc.layer({ refusal: "NotAllowedError" }))),
  );
});

describe("Nfc.makeReadOnly", () => {
  it.effect("locks the next tag", () =>
    Effect.gen(function* () {
      const control = yield* TestNfc.Control;
      const locking = yield* Effect.forkChild(
        Effect.forEach(["a", "b"], () => Nfc.makeReadOnly, { concurrency: 1, discard: true }),
        now,
      );
      yield* control.tap({ serialNumber: "04:a2" });
      yield* Effect.yieldNow;
      yield* control.tap();
      yield* Fiber.join(locking);
      expect(yield* control.locked).toStrictEqual(["04:a2", ""]);
    }).pipe(Effect.provide(TestNfc.layer())),
  );

  it.effect("fails Unsupported where the browser has no such method, or the device no NFC", () =>
    Effect.gen(function* () {
      const missing = yield* Effect.provide(
        reasonOf(Nfc.makeReadOnly),
        TestNfc.layer({ makeReadOnly: false }),
      );
      const noChip = yield* Effect.provide(
        reasonOf(Nfc.makeReadOnly),
        TestNfc.layer({ refusal: "NotSupportedError" }),
      );
      const unsupported = { operation: "makeReadOnly", reason: "Unsupported" };
      expect([missing, noChip]).toStrictEqual([unsupported, unsupported]);
    }),
  );
});

it.effect("fails Unsupported for every operation without NDEFReader", () =>
  Effect.gen(function* () {
    const { supported } = yield* Nfc.Nfc;
    const failures = [
      yield* reasonOf(Stream.runDrain(Nfc.scan)),
      yield* reasonOf(Nfc.write("text")),
      yield* reasonOf(Nfc.makeReadOnly),
    ];
    expect(supported).toBe(false);
    expect(failures).toStrictEqual([
      { operation: "scan", reason: "Unsupported" },
      { operation: "write", reason: "Unsupported" },
      { operation: "makeReadOnly", reason: "Unsupported" },
    ]);
  }).pipe(Effect.provide(TestNfc.layer({ supported: false }))),
);
