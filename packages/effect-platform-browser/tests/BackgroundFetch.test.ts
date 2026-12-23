import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { BackgroundFetch, ServiceWorkerContainer } from "@thomasfosterau/effect-platform-browser";
import { domError } from "./helpers.ts";

/** A download whose `advance` changes its fields as the browser would, then says so. */
const download = (id: string) => {
  const self = Object.assign(new EventTarget(), {
    id,
    uploadTotal: 0,
    uploaded: 0,
    downloadTotal: 100,
    downloaded: 0,
    result: "" as const,
    failureReason: "",
    abort: async () => true,
  });
  const advance = (fields: Partial<BackgroundFetch.BackgroundFetchRegistrationLike>) =>
    Effect.sync(() => {
      Object.assign(self, fields);
      self.dispatchEvent(new Event("progress"));
    });
  return { self, advance };
};

const manager = (
  overrides: Partial<BackgroundFetch.BackgroundFetchManagerLike> = {},
): BackgroundFetch.BackgroundFetchManagerLike => ({
  fetch: async (id) => download(id).self,
  get: async (id) => (id === "film" ? download(id).self : undefined),
  ...overrides,
});

/** An active worker's registration with `fields`. */
const registrationWith = (fields: {
  readonly backgroundFetch?: BackgroundFetch.BackgroundFetchManagerLike;
}) =>
  Object.assign(new EventTarget(), fields, {
    scope: "https://example.com/",
    installing: null,
    waiting: null,
    active: null,
    update: async (): Promise<void> => {},
    unregister: async (): Promise<boolean> => true,
  });

const container = (registration: ReturnType<typeof registrationWith>) =>
  Object.assign(new EventTarget(), {
    controller: null,
    ready: Promise.resolve(registration),
    register: async () => registration,
    getRegistration: async () => registration,
    startMessages: () => {},
  });

const within = (fields: Parameters<typeof registrationWith>[0]) =>
  Effect.provideService(
    ServiceWorkerContainer.Container,
    Option.some(container(registrationWith(fields))),
  );

/** The reason `get` gives in this page. */
const reasonOf = Effect.map(Effect.flip(BackgroundFetch.get("film")), ({ reason }) => reason);

/** The reason `fetch` gives when the browser rejects with `cause`. */
const refused = (cause: Error) =>
  Effect.flip(BackgroundFetch.fetch("film", [])).pipe(
    Effect.map(({ reason }) => reason),
    within({ backgroundFetch: manager({ fetch: () => Promise.reject(cause) }) }),
  );

describe("BackgroundFetch", () => {
  it.effect("follows a download to its result, then stops listening", () => {
    const { self, advance } = download("film");
    const calls: Array<unknown> = [];
    return Effect.gen(function* () {
      const film = yield* BackgroundFetch.fetch("film", ["/film.mp4"], { title: "Film" });
      expect(calls).toEqual([["film", ["/film.mp4"], { title: "Film" }]]);
      const following = yield* Effect.forkChild(Stream.runCollect(film.progress), {
        startImmediately: true,
      });
      yield* advance({ downloaded: 40 });
      yield* advance({ result: "failure", failureReason: "quota-exceeded" });
      const seen = yield* Fiber.join(following);
      expect(
        seen.map(({ downloaded, result, failureReason }) => [downloaded, result, failureReason]),
      ).toStrictEqual([
        [0, Option.none(), Option.none()],
        [40, Option.none(), Option.none()],
        [40, Option.some("failure"), Option.some("quota-exceeded")],
      ]);
    }).pipe(
      within({
        backgroundFetch: manager({
          fetch: async (...args) => {
            calls.push(args);
            return self;
          },
        }),
      }),
    );
  });

  it.effect("finds a download started earlier, which can be stopped", () =>
    Effect.gen(function* () {
      const film = yield* Effect.fromOption(yield* BackgroundFetch.get("film"));
      expect([film.id, yield* film.abort]).toEqual(["film", true]);
      expect(yield* BackgroundFetch.get("other")).toStrictEqual(Option.none());
    }).pipe(within({ backgroundFetch: manager() })),
  );

  it.effect("says why the browser refused", () => {
    return Effect.gen(function* () {
      expect(yield* refused(domError("NotAllowedError"))).toBe("NotAllowed");
      expect(yield* refused(new TypeError("in use"))).toBe("InvalidRequest");
      expect(yield* refused(domError("QuotaExceededError"))).toBe("QuotaExceeded");
      expect(yield* refused(domError("AbortError"))).toBe("Failed");
    });
  });

  it.effect("fails Unsupported without the API, or without service workers", () =>
    Effect.gen(function* () {
      expect(yield* reasonOf.pipe(within({}))).toBe("Unsupported");
      expect(yield* reasonOf).toBe("Unsupported");
    }),
  );

  it.effect("fails when the page's worker can't be had", () =>
    Effect.gen(function* () {
      expect(yield* reasonOf).toBe("Failed");
    }).pipe(
      Effect.provideService(
        ServiceWorkerContainer.Container,
        Option.some(
          Object.assign(container(registrationWith({})), {
            ready: Promise.reject(domError("SecurityError")),
          }),
        ),
      ),
    ),
  );
});
