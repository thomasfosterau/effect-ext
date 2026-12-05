/**
 * Unit tests for `Document`, driven through `BrowserTesting`'s
 * `TestDocument`.
 */

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Document } from "@thomasfosterau/effect-platform-browser";
import { observe, TestDocument } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const boom = new DOMException("boom", "InvalidStateError");

/** A document whose `querySelector` throws something other than a `SyntaxError`. */
const throwing = Document.make({
  addEventListener: () => {},
  removeEventListener: () => {},
  title: "",
  readyState: "complete",
  activeElement: null,
  body: null,
  querySelector: () => {
    throw boom;
  },
  querySelectorAll: () => [],
  getElementById: () => null,
});

const isTestElement = Document.instanceOf(TestDocument.TestElement);

describe("Document queries", () => {
  it.effect("finds elements by tag, id and class, in document order", () =>
    Effect.gen(function* () {
      const control = yield* TestDocument.Control;
      const first = yield* control.append("li", { classes: ["item", "done"] });
      const second = yield* control.append("li", { id: "second", classes: ["item"] });
      yield* control.append("p");
      expect(yield* Document.querySelectorAll("li")).toStrictEqual([first, second]);
      expect(yield* Document.querySelectorAll("*.item")).toStrictEqual([first, second]);
      expect(yield* Document.querySelector(".item.done")).toStrictEqual(Option.some(first));
      expect(yield* Document.querySelector("li#second.item")).toStrictEqual(Option.some(second));
      expect(yield* Document.querySelector("#missing")).toStrictEqual(Option.none());
      expect(yield* Document.getElementById("second")).toStrictEqual(Option.some(second));
      expect(yield* Document.getElementById("missing")).toStrictEqual(Option.none());
    }).pipe(Effect.provide(TestDocument.layer())),
  );

  it.effect("narrows matches through a refinement", () =>
    Effect.gen(function* () {
      const control = yield* TestDocument.Control;
      const input = yield* control.append("input", { id: "email" });
      class Other extends EventTarget {}
      const isOther = Document.instanceOf(Other);
      expect(yield* Document.querySelector("input", isTestElement)).toStrictEqual(
        Option.some(input),
      );
      expect(yield* Document.querySelector("input", isOther)).toStrictEqual(Option.none());
      expect(yield* Document.querySelectorAll("input", isTestElement)).toStrictEqual([input]);
      expect(yield* Document.querySelectorAll("input", isOther)).toStrictEqual([]);
      expect(yield* Document.getElementById("email", isTestElement)).toStrictEqual(
        Option.some(input),
      );
      expect(yield* Document.getElementById("email", isOther)).toStrictEqual(Option.none());
    }).pipe(Effect.provide(TestDocument.layer())),
  );

  it.effect("fails InvalidSelector on a selector that does not parse", () =>
    Effect.gen(function* () {
      const bad = yield* Effect.flip(Document.querySelector("li >"));
      const empty = yield* Effect.flip(Document.querySelectorAll(" "));
      expect([bad.reason, empty.reason]).toStrictEqual(["InvalidSelector", "InvalidSelector"]);
      expect(bad.cause).toBeInstanceOf(DOMException);
    }).pipe(Effect.provide(TestDocument.layer())),
  );

  it.effect("fails Failed on any other exception", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(throwing.querySelector("p"));
      expect([error.reason, error.cause]).toStrictEqual(["Failed", boom]);
    }),
  );

  it.effect("stops finding a removed element", () =>
    Effect.gen(function* () {
      const control = yield* TestDocument.Control;
      const item = yield* control.append("li");
      yield* control.remove(item);
      yield* control.remove(item);
      expect(yield* Document.querySelectorAll("li")).toStrictEqual([]);
    }).pipe(Effect.provide(TestDocument.layer())),
  );
});

describe("Document title", () => {
  it.effect("reads and sets the title", () =>
    Effect.gen(function* () {
      const before = yield* Document.title;
      yield* Document.setTitle("(1) Inbox");
      expect([before, yield* Document.title]).toStrictEqual(["Inbox", "(1) Inbox"]);
    }).pipe(Effect.provide(TestDocument.layer({ title: "Inbox" }))),
  );
});

describe("Document ready state", () => {
  it.effect("follows the ready state, and waits for the one asked for", () =>
    Effect.gen(function* () {
      const control = yield* TestDocument.Control;
      const seen = yield* observe(Document.readyStateChanges, 3);
      const parsed = yield* Effect.forkChild(Document.awaitReadyState());
      const loaded = yield* Effect.forkChild(Document.awaitReadyState("complete"));
      const contentLoaded = yield* Effect.forkChild(
        Document.events("DOMContentLoaded").pipe(Stream.take(1), Stream.runCollect),
      );
      yield* Effect.yieldNow;
      yield* control.setReadyState("loading");
      yield* control.setReadyState("interactive");
      yield* Fiber.join(parsed);
      expect(loaded.pollUnsafe()).toBeUndefined();
      yield* control.setReadyState("complete");
      yield* Fiber.join(loaded);
      expect(yield* Fiber.join(seen)).toStrictEqual(["loading", "interactive", "complete"]);
      expect((yield* Fiber.join(contentLoaded)).length).toBe(1);
      expect(yield* Document.readyState).toBe("complete");
    }).pipe(Effect.provide(TestDocument.layer({ readyState: "loading" }))),
  );

  it.effect("completes a wait at once when the state is already reached", () =>
    Effect.gen(function* () {
      yield* Document.awaitReadyState("complete");
      expect(yield* Document.readyState).toBe("complete");
    }).pipe(Effect.provide(TestDocument.layer())),
  );
});

describe("Document focus", () => {
  it.effect("reads the focused element, None when focus is on the body", () =>
    Effect.gen(function* () {
      const control = yield* TestDocument.Control;
      const search = yield* control.append("input", { id: "search" });
      const name = yield* control.append("input", { id: "name" });
      const seen = yield* observe(Document.focusChanges, 5);
      yield* control.focus(search);
      yield* control.focus(search);
      yield* control.focus(name);
      const during = yield* Document.activeElement;
      yield* control.remove(name);
      yield* control.blur;
      expect(during).toStrictEqual(Option.some(name));
      expect(yield* Document.activeElement).toStrictEqual(Option.none());
      expect(yield* Fiber.join(seen)).toStrictEqual([
        Option.none(),
        Option.some(search),
        Option.none(),
        Option.some(name),
        Option.none(),
      ]);
    }).pipe(Effect.provide(TestDocument.layer())),
  );
});

describe("Document events", () => {
  it.effect("streams the document's events", () =>
    Effect.gen(function* () {
      const control = yield* TestDocument.Control;
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Document.events("visibilitychange"), 2)),
      );
      yield* Effect.yieldNow;
      yield* control.dispatch(new Event("visibilitychange"));
      yield* control.dispatch(new Event("visibilitychange"));
      expect((yield* Fiber.join(fiber)).map((event) => event.type)).toStrictEqual([
        "visibilitychange",
        "visibilitychange",
      ]);
    }).pipe(Effect.provide(TestDocument.layer())),
  );
});

describe("Document without a document", () => {
  it.effect("reads as an empty, loaded document, and refuses a new title", () =>
    Effect.gen(function* () {
      const document = yield* Document.Document;
      const error = yield* Effect.flip(document.setTitle("x"));
      expect({
        supported: document.supported,
        title: yield* document.title,
        readyState: yield* document.readyState,
        states: yield* Stream.runCollect(document.readyStateChanges),
        active: yield* document.activeElement,
        focus: yield* Stream.runCollect(document.focusChanges),
        one: yield* document.querySelector("p"),
        all: yield* document.querySelectorAll("p"),
        byId: yield* document.getElementById("p"),
        events: yield* Stream.runCollect(document.events("click")),
        error: error.reason,
      }).toStrictEqual({
        supported: false,
        title: "",
        readyState: "complete",
        states: ["complete"],
        active: Option.none(),
        focus: [Option.none()],
        one: Option.none(),
        all: [],
        byId: Option.none(),
        events: [],
        error: "Unsupported",
      });
      yield* Document.awaitReadyState("complete");
    }).pipe(Effect.provide(Document.layer)),
  );
});
