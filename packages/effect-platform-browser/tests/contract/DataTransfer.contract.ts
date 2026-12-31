/**
 * What `DataTransfer` promises for a dispatched `dragstart`, `paste`, `copy`
 * and `cut`: under happy-dom, and in each browser. Every case builds its own
 * element.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { DataTransfer as Transfer } from "@thomasfosterau/effect-platform-browser";

/** An element in the document until the case's scope closes. */
export const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
): Effect.Effect<HTMLElementTagNameMap[K], never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const created = document.createElement(tag);
      document.body.append(created);
      return created;
    }),
    (created) => Effect.sync(() => created.remove()),
  );

/** A bubbling, cancelable `type` event carrying `transfer` as `property`. */
export const dispatch = (
  target: EventTarget,
  type: string,
  property: "clipboardData" | "dataTransfer",
  transfer?: DataTransfer,
): Event => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, property, { value: transfer ?? null });
  target.dispatchEvent(event);
  return event;
};

/** Registers the `DataTransfer` contract cases. */
export const dataTransferContract = (label: string): void => {
  describe(`DataTransfer contract (${label})`, () => {
    it.live("pastes reads the text, HTML and files of each paste", () =>
      Effect.gen(function* () {
        const target = yield* element("div");
        const fiber = yield* Effect.forkChild(
          Stream.runCollect(Stream.take(Transfer.pastes(target), 2)),
          { startImmediately: true },
        );
        const full = new DataTransfer();
        full.setData("text/plain", "hi");
        full.setData("text/html", "<b>hi</b>");
        full.items.add(new File(["x"], "x.txt"));
        const first = dispatch(target, "paste", "clipboardData", full);
        dispatch(target, "paste", "clipboardData");
        const pasted = yield* Fiber.join(fiber);
        expect(
          Array.map(pasted, ({ files, ...rest }) => ({
            ...rest,
            files: Array.map(files, (file) => file.name),
          })),
        ).toStrictEqual([
          { text: Option.some("hi"), html: Option.some("<b>hi</b>"), files: ["x.txt"] },
          { text: Option.none(), html: Option.none(), files: [] },
        ]);
        expect(first.defaultPrevented).toBe(false);
      }),
    );

    it.live("pastes with preventDefault keeps the content out of the page", () =>
      Effect.gen(function* () {
        const target = yield* element("div");
        const fiber = yield* Effect.forkChild(
          Stream.runHead(Transfer.pastes(target, { preventDefault: true })),
          { startImmediately: true },
        );
        const event = dispatch(target, "paste", "clipboardData", new DataTransfer());
        yield* Fiber.join(fiber);
        expect(event.defaultPrevented).toBe(true);
      }),
    );

    it.live("copies answers the copies and cuts write has data for", () =>
      Effect.gen(function* () {
        const target = yield* element("div");
        const write = (event: ClipboardEvent) =>
          event.target === target
            ? Option.some({ text: event.type, formats: { "text/uri-list": "https://a.test/" } })
            : Option.none();
        const fiber = yield* Effect.forkChild(
          Stream.runCollect(Stream.take(Transfer.copies(document, write), 2)),
          { startImmediately: true },
        );
        const transfers = [new DataTransfer(), new DataTransfer(), new DataTransfer()] as const;
        const left = dispatch(document.body, "copy", "clipboardData", transfers[0]);
        dispatch(target, "copy", "clipboardData");
        const events = [
          dispatch(target, "copy", "clipboardData", transfers[1]),
          dispatch(target, "cut", "clipboardData", transfers[2]),
        ];
        expect(yield* Fiber.join(fiber)).toStrictEqual(events);
        expect([left.defaultPrevented, transfers[0].getData("text/plain")]).toStrictEqual([
          false,
          "",
        ]);
        expect(Array.map(events, (event) => event.defaultPrevented)).toStrictEqual([true, true]);
        expect([
          transfers[1].getData("text/plain"),
          transfers[1].getData("text/uri-list"),
          transfers[2].getData("text/plain"),
        ]).toStrictEqual(["copy", "https://a.test/", "cut"]);
      }),
    );

    it.live("dragSource makes the element draggable for its scope and fills each drag", () =>
      Effect.gen(function* () {
        const source = yield* element("div");
        const transfer = new DataTransfer();
        const after = new DataTransfer();
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Transfer.dragSource(
              source,
              Effect.succeed({
                text: "Card",
                html: "<p>Card</p>",
                files: [new File(["x"], "x.txt")],
              }),
            );
            expect(source.getAttribute("draggable")).toBe("true");
            dispatch(source, "dragstart", "dataTransfer", transfer);
          }),
        );
        dispatch(source, "dragstart", "dataTransfer", after);
        expect([transfer.getData("text/plain"), transfer.getData("text/html")]).toStrictEqual([
          "Card",
          "<p>Card</p>",
        ]);
        expect(transfer.files).toHaveLength(1);
        expect([source.hasAttribute("draggable"), after.getData("text/plain")]).toStrictEqual([
          false,
          "",
        ]);
      }),
    );

    it.live("dragSource leaves a nested drag alone and restores draggable", () =>
      Effect.gen(function* () {
        const source = yield* element("div");
        source.setAttribute("draggable", "false");
        const link = document.createElement("a");
        source.append(link);
        const transfer = new DataTransfer();
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Transfer.dragSource(source, Effect.succeed({ text: "Card" }));
            dispatch(link, "dragstart", "dataTransfer", transfer);
          }),
        );
        expect([source.getAttribute("draggable"), transfer.getData("text/plain")]).toStrictEqual([
          "false",
          "",
        ]);
      }),
    );
  });
};
