// @vitest-environment happy-dom
/**
 * Unit tests for `CustomElements`, over happy-dom's registry through the
 * live layer.
 */

import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { CustomElements } from "@thomasfosterau/effect-platform-browser";

afterEach(() => {
  document.body.innerHTML = "";
});

class Log extends Context.Service<Log, Ref.Ref<ReadonlyArray<string>>>()("test/Log") {}

const record = (entry: string) =>
  Effect.flatMap(Log, (log) => Ref.update(log, (entries) => [...entries, entry]));

/** Lets the fibers a lifecycle callback forked run. */
const settle = Effect.callback<void>((resume) => {
  setTimeout(() => resume(Effect.void), 0);
});

/** A `define` that refuses, as the registry does for a name already taken. */
const refuse = (): never => {
  throw new DOMException("taken", "NotSupportedError");
};

const provide = <A, E>(effect: Effect.Effect<A, E, CustomElements.CustomElements | Log>) =>
  Effect.gen(function* () {
    const log = yield* Ref.make<ReadonlyArray<string>>([]);
    return yield* effect.pipe(
      Effect.provide(CustomElements.layer),
      Effect.provideService(Log, log),
    );
  });

describe("CustomElements.define", () => {
  it.effect("runs `connected` while connected, with the definer's services", () =>
    provide(
      Effect.gen(function* () {
        yield* CustomElements.define("x-lifecycle", {
          observedAttributes: ["state"],
          connected: (element) =>
            Effect.acquireRelease(record(`connected ${element.tagName}`), () =>
              record("released"),
            ).pipe(Effect.andThen(Effect.never)),
          attributeChanged: (_element, name, oldValue, newValue) =>
            record(
              `${name}: ${Option.getOrElse(oldValue, () => "-")} -> ${Option.getOrElse(newValue, () => "-")}`,
            ),
        });
        const element = document.createElement("x-lifecycle");
        element.setAttribute("state", "a");
        document.body.append(element);
        yield* settle;
        element.setAttribute("ignored", "x");
        element.removeAttribute("state");
        element.remove();
        yield* settle;
        const log = yield* Log;
        expect(yield* Ref.get(log)).toStrictEqual([
          "state: - -> a",
          "connected X-LIFECYCLE",
          "state: a -> -",
          "released",
        ]);
      }),
    ),
  );

  it.effect("logs a failing lifecycle effect, and defines an empty one", () =>
    provide(
      Effect.gen(function* () {
        const defined = yield* CustomElements.define("x-failing", {
          observedAttributes: ["a"],
          connected: () => Effect.fail("boom"),
          attributeChanged: () => Effect.fail("bang"),
        });
        yield* CustomElements.define("x-empty", { observedAttributes: ["a"] });
        const failing = document.createElement("x-failing");
        failing.setAttribute("a", "1");
        document.body.append(failing);
        const empty = document.createElement("x-empty");
        empty.setAttribute("a", "1");
        document.body.append(empty);
        empty.remove();
        yield* settle;
        expect(Option.contains(yield* CustomElements.get("x-failing"), defined)).toBe(true);
      }),
    ),
  );

  it.effect("fails for a bad or taken name", () =>
    provide(
      Effect.gen(function* () {
        const elements = CustomElements.make({
          registry: Object.assign(Object.create(customElements), {
            define: refuse,
          }),
          HTMLElement,
        });
        const taken = yield* Effect.flip(elements.define("x-taken", {}));
        const bad = yield* Effect.flip(CustomElements.define("nohyphen", {}));
        expect([taken.reason, bad.operation]).toStrictEqual(["NotSupported", "define"]);
      }),
    ),
  );
});

describe("CustomElements registry", () => {
  it.effect("gets, waits for and upgrades definitions", () =>
    provide(
      Effect.gen(function* () {
        const missing = yield* CustomElements.get("x-later");
        const waiting = yield* Effect.forkChild(CustomElements.whenDefined("x-later"));
        const root = document.createElement("div");
        root.innerHTML = "<x-later></x-later>";
        const defined = yield* CustomElements.define("x-later", {});
        yield* CustomElements.upgrade(root);
        yield* Fiber.join(waiting);
        expect([
          missing,
          Option.contains(yield* CustomElements.get("x-later"), defined),
        ]).toStrictEqual([Option.none(), true]);
      }),
    ),
  );

  it.effect("fails a wait for a name that cannot be defined", () =>
    Effect.gen(function* () {
      const elements = CustomElements.make({
        registry: Object.assign(Object.create(customElements), {
          whenDefined: () => Promise.reject(new DOMException("bad", "SyntaxError")),
        }),
        HTMLElement,
      });
      const error = yield* Effect.flip(elements.whenDefined("bad"));
      expect([error.operation, error.reason]).toStrictEqual(["whenDefined", "InvalidName"]);
    }),
  );
});

describe("CustomElements without a registry", () => {
  it.effect("defines nothing", () =>
    Effect.gen(function* () {
      const elements = CustomElements.make();
      const defined = yield* Effect.flip(elements.define("x-a", {}));
      const waited = yield* Effect.flip(elements.whenDefined("x-a"));
      yield* elements.upgrade(document.body);
      expect({
        supported: elements.supported,
        get: yield* elements.get("x-a"),
        errors: [defined.reason, waited.reason],
      }).toStrictEqual({
        supported: false,
        get: Option.none(),
        errors: ["Unsupported", "Unsupported"],
      });
    }),
  );
});
