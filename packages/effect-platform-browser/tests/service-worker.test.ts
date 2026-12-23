/** The page's half of background sync against the worker's, joined as the browser joins them. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import { ServiceWorkerContainer } from "@thomasfosterau/effect-platform-browser";
import { onSync } from "@thomasfosterau/effect-platform-service-worker/Events";
import { listen, make } from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";

/** A container whose background syncs fire at once in `worker`, as they do online. */
const syncingInto = (worker: EventTarget): ServiceWorkerContainer.ServiceWorkerContainerLike => {
  const registration = Object.assign(new EventTarget(), {
    scope: "https://example.com/",
    installing: null,
    waiting: null,
    active: null,
    update: async (): Promise<void> => {},
    unregister: async (): Promise<boolean> => true,
    sync: {
      register: async (tag: string) => {
        worker.dispatchEvent(
          Object.assign(new Event("sync"), { tag, lastChance: false, waitUntil: () => {} }),
        );
      },
      getTags: async () => [],
    },
  });
  return Object.assign(new EventTarget(), {
    controller: null,
    ready: Promise.resolve(registration),
    register: async () => registration,
    getRegistration: async () => registration,
    startMessages: () => {},
  });
};

describe("a page and its service worker", () => {
  it.effect("registerSync reaches the worker's onSync handler for the tag", () =>
    Effect.gen(function* () {
      const flushed = yield* Queue.unbounded<string>();
      const worker = new EventTarget();
      listen(
        worker,
        make(
          onSync({
            outbox: () => Queue.offer(flushed, "outbox"),
            drafts: () => Queue.offer(flushed, "drafts"),
          }),
        ),
        Layer.empty,
      );
      yield* ServiceWorkerContainer.registerSync("outbox").pipe(
        Effect.provideService(ServiceWorkerContainer.Container, Option.some(syncingInto(worker))),
      );
      expect(yield* Queue.take(flushed)).toBe("outbox");
      expect(yield* Queue.size(flushed)).toBe(0);
    }),
  );
});
