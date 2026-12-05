// @vitest-environment happy-dom
/**
 * Unit tests for `Element` and `HtmlElement`, over happy-dom's document
 * through `HtmlDocument.layer`.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Element, HtmlDocument, HtmlElement } from "@thomasfosterau/effect-platform-browser";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Element.make", () => {
  it.effect("creates an element with its attributes and children", () =>
    Effect.gen(function* () {
      const icon = yield* Element.makeNS("http://www.w3.org/2000/svg", "svg", {
        attributes: { viewBox: "0 0 8 8" },
      });
      const section = yield* Element.make("section", {
        attributes: { class: "card", "data-id": "7" },
        children: ["Hello ", icon],
      });
      const bare = yield* Element.make("hr");
      expect({
        html: section.outerHTML,
        svg: icon.namespaceURI,
        bare: bare.outerHTML,
      }).toStrictEqual({
        html: `<section class="card" data-id="7">Hello <svg viewBox="0 0 8 8"></svg></section>`,
        svg: "http://www.w3.org/2000/svg",
        bare: "<hr>",
      });
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );

  it.effect("fails with a DomError when the document refuses", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Element.make("p", { attributes: { "1 x": "v" } }));
      expect([error.operation, error.reason]).toStrictEqual(["setAttribute", "InvalidName"]);
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );
});

describe("Element attributes", () => {
  it.effect("reads, sets and removes attributes, in both argument orders", () =>
    Effect.gen(function* () {
      const button = document.createElement("button");
      yield* Element.setAttribute(button, "aria-pressed", "false");
      yield* Element.setAttribute("type", "submit")(button);
      const pressed = yield* Element.getAttribute(button, "aria-pressed");
      const type = yield* Element.getAttribute("type")(button);
      yield* Element.removeAttribute(button, "aria-pressed");
      yield* Element.removeAttribute("type")(button);
      expect({
        pressed,
        type,
        after: yield* Element.getAttribute(button, "aria-pressed"),
        html: button.outerHTML,
      }).toStrictEqual({
        pressed: Option.some("false"),
        type: Option.some("submit"),
        after: Option.none(),
        html: "<button></button>",
      });
    }),
  );
});

describe("Element.append and mount", () => {
  it.effect("appends children, and refuses a node into itself", () =>
    Effect.gen(function* () {
      const list = document.createElement("ul");
      yield* Element.append(list, [document.createElement("li"), "text"]);
      yield* Element.append([])(list);
      const error = yield* Effect.flip(Element.append(list, [list]));
      expect([list.childNodes.length, error.operation]).toStrictEqual([2, "append"]);
    }),
  );

  it.effect("attaches a child for the scope, unless it moved", () =>
    Effect.gen(function* () {
      const dialog = document.createElement("dialog");
      const during = yield* Effect.scoped(
        Effect.andThen(
          Element.mount(dialog, document.body),
          Effect.sync(() => dialog.isConnected),
        ),
      );
      const toast = document.createElement("output");
      const elsewhere = document.createElement("aside");
      yield* Effect.scoped(
        Effect.andThen(
          Element.mount(document.body)(toast),
          Effect.sync(() => elsewhere.append(toast)),
        ),
      );
      expect([during, dialog.isConnected, toast.parentNode === elsewhere]).toStrictEqual([
        true,
        false,
        true,
      ]);
      yield* Element.remove(toast);
      expect(toast.parentNode).toBeNull();
    }),
  );
});

describe("HtmlElement", () => {
  it.effect("makes an element typed by tag, or an HTMLElement for any other tag", () =>
    Effect.gen(function* () {
      const input = yield* HtmlElement.make("input", { attributes: { type: "email" } });
      const custom = yield* HtmlElement.make("x-widget");
      expect([input.type, custom.tagName]).toStrictEqual(["email", "X-WIDGET"]);
    }).pipe(Effect.provide(HtmlDocument.layer)),
  );

  it.effect("narrows by tag in the HTML namespace only", () =>
    Effect.sync(() => {
      const isA = HtmlElement.is("a");
      const svgA = document.createElementNS("http://www.w3.org/2000/svg", "a");
      expect([
        isA(document.createElement("a")),
        isA(document.createElement("p")),
        isA(svgA),
      ]).toStrictEqual([true, false, false]);
    }),
  );

  it.effect("focuses, blurs and clicks", () =>
    Effect.gen(function* () {
      const input = document.body.appendChild(document.createElement("input"));
      const box = document.body.appendChild(document.createElement("input"));
      box.type = "checkbox";
      yield* HtmlElement.focus(input);
      const first = document.activeElement === input;
      yield* HtmlElement.focus({ preventScroll: true })(box);
      const second = document.activeElement === box;
      yield* HtmlElement.blur(box);
      yield* HtmlElement.click(box);
      expect([first, second, document.activeElement === box, box.checked]).toStrictEqual([
        true,
        true,
        false,
        true,
      ]);
    }),
  );
});
