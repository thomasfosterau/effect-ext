// @vitest-environment happy-dom
/**
 * Unit tests for `Document` and `HtmlDocument`, over happy-dom's document
 * through the live layers.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Document, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser";
import { observe } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

afterEach(() => {
  document.body.innerHTML = "";
});

/** A function that throws `error`, as a DOM method refusing a call does. */
const throwing = (error: unknown) => (): never => {
  throw error;
};

/** Makes the document report `state`, as the parser moves it on. */
const setReadyState = (state: DocumentReadyState): void => {
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("readystatechange"));
};

describe("HtmlDocument.layer", () => {
  it.effect("provides Document and HtmlDocument as one service", () =>
    Effect.gen(function* () {
      const html = yield* HtmlDocument.HtmlDocument;
      const base = yield* Document.Document;
      expect(html).toBe(base);
      expect(html.supported).toBe(true);
      expect(Option.getOrUndefined(html.document)).toBe(document);
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );
});

describe("Document queries", () => {
  it.effect("finds elements and narrows them", () =>
    Effect.gen(function* () {
      document.body.innerHTML = `<ul><li id="a" class="x">a</li><li class="x">b</li></ul><input id="email">`;
      const all = yield* Document.querySelectorAll("li.x");
      const items = yield* Document.querySelectorAll("li, input", HtmlElement.is("li"));
      const email = yield* Document.querySelector("#email", HtmlElement.is("input"));
      const notButton = yield* Document.querySelector("#email", HtmlElement.is("button"));
      const first = yield* Document.querySelector("li");
      const byId = yield* Document.getElementById("a", Document.instanceOf(HTMLLIElement));
      const wrongClass = yield* Document.getElementById("a", Document.instanceOf(HTMLInputElement));
      expect({
        all: all.length,
        items: items.length,
        email: Option.map(email, (input) => input.id),
        notButton,
        first: Option.map(first, (li) => li.textContent),
        byId: Option.isSome(byId),
        wrongClass,
        missing: yield* Document.getElementById("missing"),
        none: yield* Document.querySelector("table"),
      }).toStrictEqual({
        all: 2,
        items: 2,
        email: Option.some("email"),
        notButton: Option.none(),
        first: Option.some("a"),
        byId: true,
        wrongClass: Option.none(),
        missing: Option.none(),
        none: Option.none(),
      });
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );

  it.effect("maps what a query throws onto a reason", () =>
    Effect.gen(function* () {
      const syntax = new DOMException("bad selector", "SyntaxError");
      const other = new DOMException("odd", "InvalidStateError");
      const throwingDocument = Object.create(document, {
        querySelector: {
          value: throwing(syntax),
        },
        querySelectorAll: {
          value: throwing(other),
        },
      });
      const service = Document.make(throwingDocument);
      const bad = yield* Effect.flip(service.querySelector("li >"));
      const failed = yield* Effect.flip(service.querySelectorAll("p"));
      expect([bad.operation, bad.reason, bad.cause]).toStrictEqual([
        "querySelector",
        "InvalidSelector",
        syntax,
      ]);
      expect([failed.reason, failed.message]).toStrictEqual(["Failed", "querySelectorAll: Failed"]);
    }),
  );
});

describe("Document elements", () => {
  it.effect("creates HTML elements typed by tag, and namespaced ones", () =>
    Effect.gen(function* () {
      const html = yield* HtmlDocument.HtmlDocument;
      const input = yield* html.createElement("input");
      const custom = yield* html.createElement("x-widget");
      const generic = yield* (yield* Document.Document).createElement("article");
      const svg = yield* (yield* Document.Document).createElementNS(
        "http://www.w3.org/2000/svg",
        "svg",
      );
      expect([input.tagName, custom.tagName, generic.tagName, svg.namespaceURI]).toStrictEqual([
        "INPUT",
        "X-WIDGET",
        "ARTICLE",
        "http://www.w3.org/2000/svg",
      ]);
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );

  it.effect("maps a refused name onto InvalidName", () =>
    Effect.gen(function* () {
      const refusal = new DOMException("bad name", "InvalidCharacterError");
      const throwingDocument = Object.create(document, {
        createElement: {
          value: throwing(refusal),
        },
        createElementNS: {
          value: throwing(new DOMException("bad namespace", "NamespaceError")),
        },
      });
      const html = HtmlDocument.make(throwingDocument);
      const plain = yield* Effect.flip(html.createElement("1x"));
      const namespaced = yield* Effect.flip(html.createElementNS("urn:x", "a:b:c"));
      expect([plain.reason, namespaced.reason]).toStrictEqual(["InvalidName", "InvalidName"]);
    }),
  );
});

describe("HtmlDocument title, body and head", () => {
  it.effect("reads and sets the title, and reads the body and head", () =>
    Effect.gen(function* () {
      yield* HtmlDocument.setTitle("(1) Inbox");
      const body = yield* HtmlDocument.body;
      const head = yield* HtmlDocument.head;
      expect({
        title: yield* HtmlDocument.title,
        platform: document.title,
        body: Option.contains(body, document.body),
        head: Option.contains(head, document.head),
      }).toStrictEqual({ title: "(1) Inbox", platform: "(1) Inbox", body: true, head: true });
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );
});

describe("Document ready state", () => {
  it.effect("follows the ready state, and waits for the one asked for", () =>
    Effect.gen(function* () {
      setReadyState("loading");
      const seen = yield* observe(Document.readyStateChanges, 3);
      const parsed = yield* Effect.forkChild(Document.awaitReadyState());
      const loaded = yield* Effect.forkChild(Document.awaitReadyState("complete"));
      yield* Effect.yieldNow;
      setReadyState("interactive");
      yield* Fiber.join(parsed);
      expect(loaded.pollUnsafe()).toBeUndefined();
      setReadyState("complete");
      yield* Fiber.join(loaded);
      expect(yield* Fiber.join(seen)).toStrictEqual(["loading", "interactive", "complete"]);
      expect(yield* Document.readyState).toBe("complete");
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );
});

describe("Document focus", () => {
  it.effect("reads the focused element, None when focus is on the body", () =>
    Effect.gen(function* () {
      const search = document.body.appendChild(document.createElement("input"));
      const seen = yield* observe(Document.focusChanges, 3);
      yield* HtmlElement.focus(search);
      const during = yield* Document.activeElement;
      yield* HtmlElement.blur(search);
      expect(Option.contains(during, search)).toBe(true);
      expect(yield* Document.activeElement).toStrictEqual(Option.none());
      expect((yield* Fiber.join(seen)).map(Option.isSome)).toStrictEqual([false, true, false]);
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );
});

describe("Document events", () => {
  it.effect("streams the document's events, typed by DocumentEventMap", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Stream.runCollect(Stream.take(Document.events("keydown"), 1)),
      );
      yield* Effect.yieldNow;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
      expect((yield* Fiber.join(fiber)).map((event) => event.key)).toStrictEqual(["Enter"]);
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );
});

describe("Document without a document", () => {
  it.effect("reads as an empty, loaded document, and refuses changes", () =>
    Effect.gen(function* () {
      const html = HtmlDocument.make();
      const created = yield* Effect.flip(html.createElement("p"));
      const namespaced = yield* Effect.flip(html.createElementNS("urn:x", "p"));
      const title = yield* Effect.flip(html.setTitle("x"));
      expect({
        supported: html.supported,
        document: html.document,
        title: yield* html.title,
        body: yield* html.body,
        head: yield* html.head,
        readyState: yield* html.readyState,
        states: yield* Stream.runCollect(html.readyStateChanges),
        active: yield* html.activeElement,
        focus: yield* Stream.runCollect(html.focusChanges),
        one: yield* html.querySelector("p"),
        all: yield* html.querySelectorAll("p"),
        byId: yield* html.getElementById("p"),
        events: yield* Stream.runCollect(html.events("click")),
        errors: [created.reason, namespaced.reason, title.reason],
      }).toStrictEqual({
        supported: false,
        document: Option.none(),
        title: "",
        body: Option.none(),
        head: Option.none(),
        readyState: "complete",
        states: ["complete"],
        active: Option.none(),
        focus: [Option.none()],
        one: Option.none(),
        all: [],
        byId: Option.none(),
        events: [],
        errors: ["Unsupported", "Unsupported", "Unsupported"],
      });
    }),
  );
});

describe("Document.tryDom", () => {
  it.effect("reads a SyntaxError as the reason it is given", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Document.tryDom("define", throwing(new DOMException("bad", "SyntaxError")), "InvalidName"),
      );
      expect(error.reason).toBe("InvalidName");
    }),
  );
});

describe("Document alone", () => {
  it.effect("creates elements over a document, and refuses without one", () =>
    Effect.gen(function* () {
      const live = yield* Document.Document;
      const paragraph = yield* live.createElement("p");
      const error = yield* Effect.flip(Document.make().createElement("p"));
      expect([live.supported, paragraph.tagName, error.reason]).toStrictEqual([
        true,
        "P",
        "Unsupported",
      ]);
    }).pipe(Effect.provide(Document.layer)),
  );
});
