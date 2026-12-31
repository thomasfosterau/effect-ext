import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  type Fetched,
  onBackgroundFetchAbort,
  onBackgroundFetchClick,
  onBackgroundFetchFail,
  onBackgroundFetchSuccess,
} from "@thomasfosterau/effect-platform-service-worker/BackgroundFetch";
import { make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import { serving } from "./helpers.ts";

const registration = (failureReason = "") => ({
  id: "film",
  failureReason,
  matchAll: () =>
    Promise.resolve([
      {
        request: new Request("https://example.com/1.mp4"),
        responseReady: Promise.resolve(new Response("reel one")),
      },
      {
        request: new Request("https://example.com/2.mp4"),
        responseReady: Promise.reject(new DOMException("stopped", "AbortError")),
      },
    ]),
});

/** What arrived of a download, each response as its text. */
const contents = ({ id, failureReason, records }: Fetched) =>
  Effect.gen(function* () {
    const texts = yield* Effect.forEach(
      yield* records,
      ({ request, response }) =>
        Effect.gen(function* () {
          const found = yield* response;
          const text = yield* Effect.tryPromise({
            try: () => Promise.resolve(Option.getOrUndefined(found)?.text()),
            catch: String,
          });

          return [request.url, text] as const;
        }),
      { concurrency: 1 },
    );

    return { id, failureReason, texts };
  });

const TEXTS = [
  ["https://example.com/1.mp4", "reel one"],
  ["https://example.com/2.mp4", undefined],
];

describe("the background fetch handlers", () => {
  it.effect("give what arrived, and change what the browser shows", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const shown: Array<unknown> = [];
      const updateUI = async (options: unknown) => {
        shown.push(options);
      };
      const note = (download: Fetched) =>
        Effect.map(contents(download), (content) => seen.push(content));
      const worker = serving(
        make(
          onBackgroundFetchSuccess((download) =>
            Effect.andThen(note(download), download.updateUI({ title: "Ready" })),
          ),
          onBackgroundFetchFail((download) =>
            Effect.andThen(note(download), download.updateUI({ title: "Failed" })),
          ),
        ),
        Layer.empty,
      );
      worker.dispatch("backgroundfetchsuccess", { registration: registration(), updateUI });
      yield* worker.settled;
      worker.dispatch("backgroundfetchfail", {
        registration: registration("bad-status"),
        updateUI,
      });
      yield* worker.settled;
      expect(seen).toStrictEqual([
        { id: "film", failureReason: Option.none(), texts: TEXTS },
        { id: "film", failureReason: Option.some("bad-status"), texts: TEXTS },
      ]);
      expect(shown).toStrictEqual([{ title: "Ready" }, { title: "Failed" }]);
    }),
  );

  it.effect("hear of a download that was stopped or clicked", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const worker = serving(
        make(
          onBackgroundFetchAbort(({ id }) => Effect.sync(() => seen.push(`${id} stopped`))),
          onBackgroundFetchClick(({ id }) => Effect.sync(() => seen.push(`${id} clicked`))),
        ),
        Layer.empty,
      );
      worker.dispatch("backgroundfetchabort", { registration: registration("aborted") });
      worker.dispatch("backgroundfetchclick", { registration: registration() });
      yield* worker.settled;
      expect(seen.toSorted()).toEqual(["film clicked", "film stopped"]);
    }),
  );

  it.effect("reject waitUntil when the browser refuses, saying what it refused", () =>
    Effect.gen(function* () {
      const errors: Array<string> = [];
      const worker = serving(
        make(
          onBackgroundFetchSuccess(({ updateUI }) =>
            Effect.tapError(updateUI({ title: "Late" }), (error) =>
              Effect.sync(() => errors.push(error.message)),
            ),
          ),
        ),
        Layer.empty,
      );
      worker.dispatch("backgroundfetchsuccess", {
        registration: registration(),
        updateUI: () => Promise.reject(new DOMException("late", "InvalidStateError")),
      });
      const [outcome] = yield* worker.settled;
      expect(outcome?.status).toBe("rejected");
      expect(errors).toEqual(["backgroundFetch.updateUI failed"]);
    }),
  );
});
