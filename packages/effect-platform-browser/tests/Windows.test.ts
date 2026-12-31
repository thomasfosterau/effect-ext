/** `Windows` where the browser refuses, the iframe's lifetime, and the double's own rules. */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Window } from "happy-dom";
import { Windows } from "@thomasfosterau/effect-platform-browser";
import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting";

const APP = "https://app.example";
const AUTH = "https://auth.example";

const make = (options?: Partial<TestWindows.Options>) =>
  TestWindows.make({ self: APP, other: AUTH, ...options });

const refuse = (name: string) => () => {
  throw new DOMException("refused", name);
};

/** A window that does not take the URL. */
const refusing = Windows.make({
  window: Object.assign(new EventTarget(), { open: refuse("SyntaxError") }),
  document: {},
});

/** An element that takes no children. */
const childless: Element = Object.assign(Object.create({}), {
  ownerDocument: new Window().document,
  append: refuse("HierarchyRequestError"),
});

describe("Windows.popup", () => {
  it.effect("closes with its scope, and closed waits for that", () =>
    Effect.gen(function* () {
      const { self, other, opened } = make();
      const popup = yield* Effect.scoped(
        Effect.gen(function* () {
          const window = yield* self.windows.popup(new URL("/sign-in", AUTH), {
            features: "popup",
          });
          const watching = yield* Effect.forkScoped(Windows.closed(window), {
            startImmediately: true,
          });
          yield* TestClock.adjust("1 second");
          expect(watching.pollUnsafe()).toBeUndefined();
          window.close();
          yield* TestClock.adjust("250 millis");
          yield* Fiber.join(watching);
          return yield* other.windows.popup("/again", { name: "auth" });
        }),
      );
      expect(popup.closed).toBe(true);
      expect(opened).toStrictEqual([
        { url: `${AUTH}/sign-in`, name: "_blank", features: "popup" },
        { url: "/again", name: "auth" },
      ]);
    }),
  );

  it.effect("opens through the service", () =>
    Effect.gen(function* () {
      yield* Windows.popup("/terms");
      expect((yield* TestWindows.Control).opened).toStrictEqual([
        { url: "/terms", name: "_blank" },
      ]);
    }).pipe(Effect.provide(TestWindows.layer())),
  );

  it.effect("fails NotAllowed when blocked, and Failed when refused", () =>
    Effect.gen(function* () {
      const errors = yield* Effect.forEach(
        [make({ popups: "blocked" }).self.windows, refusing, Windows.make()],
        (windows) => Effect.flip(windows.popup("/")),
        { concurrency: 1 },
      );
      expect(Array.map(errors, (error) => error.message)).toStrictEqual([
        "open: NotAllowed",
        "open: Failed",
        "open: Unsupported",
      ]);
    }),
  );
});

describe("Windows messages", () => {
  it.effect("refuse a target of * that was not asked for", () =>
    Effect.gen(function* () {
      const { self } = make();
      const anywhere: string = "*";
      const options = { targetOrigin: anywhere, acceptOrigins: [AUTH] };
      const refused = Effect.flip(self.windows.connect(self.peer, options));
      expect((yield* refused).message).toBe("connect: InvalidOrigin");
      const protocol = { send: Schema.String, receive: Schema.Never };
      const page = Windows.endpoint(self.window, self.peer, { ...protocol, ...options });
      expect(yield* Effect.flip(page.send("secret"))).toMatchObject({ reason: "Failed" });
    }),
  );

  it("take * as a target only with allowAnyOrigin, by type", () => {
    type Anywhere = { readonly targetOrigin: "*"; readonly acceptOrigins: ReadonlyArray<string> };
    expectTypeOf<Anywhere>().not.toExtend<Windows.Origins<"*">>();
    expectTypeOf<Anywhere & { readonly allowAnyOrigin: true }>().toExtend<Windows.Origins<"*">>();
  });

  it.live("a page that accepted before the other connected still takes part", () =>
    Effect.gen(function* () {
      const { self, other } = make();
      const accepting = yield* Effect.forkScoped(
        other.windows.accept(other.peer, { targetOrigin: APP, acceptOrigins: [APP] }),
        { startImmediately: true },
      );
      yield* Effect.sleep("5 millis");
      yield* self.windows.connect(self.peer, { targetOrigin: AUTH, acceptOrigins: [AUTH] });
      expect(yield* Fiber.join(accepting)).toBeInstanceOf(MessagePort);
    }),
  );

  it.live("reach a sandboxed page, whose origin is null", () =>
    Effect.gen(function* () {
      const { self, other } = make({ other: "null" });
      const page = Windows.endpoint(self.window, self.peer, {
        send: Schema.String,
        receive: Schema.String,
        targetOrigin: "*",
        allowAnyOrigin: true,
        acceptOrigins: ["null"],
      });
      const heard = yield* page.subscribe;
      other.peer.postMessage("hello", APP);
      expect(yield* Stream.runHead(heard)).toStrictEqual(Option.some("hello"));
    }),
  );

  it.live("accept fails DataClone for a handshake that carries no port", () =>
    Effect.gen(function* () {
      const { self, other } = make();
      const accepting = yield* Effect.forkScoped(
        Effect.flip(other.windows.accept(other.peer, { targetOrigin: APP, acceptOrigins: [APP] })),
        { startImmediately: true },
      );
      const step = { "@thomasfosterau/effect-platform-browser/Windows/connect": "port" };
      self.peer.postMessage(step, "*");
      expect((yield* Fiber.join(accepting)).message).toBe("accept: DataClone");
    }),
  );

  it.effect("are unsupported without a window", () =>
    Effect.gen(function* () {
      const { self } = make();
      const options = { targetOrigin: AUTH, acceptOrigins: [AUTH] };
      const windows = Windows.make();
      const errors = [
        yield* Effect.flip(windows.connect(self.peer, options)),
        yield* Effect.flip(windows.accept(self.peer, options)),
      ];
      expect(Array.map(errors, (error) => error.message)).toStrictEqual([
        "connect: Unsupported",
        "accept: Unsupported",
      ]);
    }),
  );
});

describe("Windows.storageAccess", () => {
  it.effect("asks, and is granted, refused or missing", () =>
    Effect.gen(function* () {
      const prompt = make().self.windows.storageAccess;
      expect(yield* prompt.has).toBe(false);
      yield* prompt.request;
      expect(yield* prompt.has).toBe(true);
      expect(yield* make({ storageAccess: "granted" }).other.windows.storageAccess.has).toBe(true);
      const denied = make({ storageAccess: "denied" }).self.windows.storageAccess;
      expect((yield* Effect.flip(denied.request)).message).toBe("requestStorageAccess: NotAllowed");
      const missing = Windows.make().storageAccess;
      expect((yield* Effect.flip(missing.has)).reason).toBe("Unsupported");
    }),
  );
});

describe("Windows.frame", () => {
  it.live("fails when the parent refuses it, and adds nothing", () =>
    Effect.gen(function* () {
      const failed = Windows.frame("about:blank", childless);
      expect((yield* Effect.flip(Effect.scoped(failed))).message).toBe("frame: Failed");
    }),
  );
});
