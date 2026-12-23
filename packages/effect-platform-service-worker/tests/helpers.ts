import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import {
  listen,
  type ServiceWorker,
} from "@thomasfosterau/effect-platform-service-worker/ServiceWorker";
import type {
  ClientLike,
  ClientsLike,
  WindowClientLike,
} from "@thomasfosterau/effect-platform-service-worker/Clients";

/** A `DOMException`-shaped rejection: only its `name` is read. */
export const domError = (name: string): DOMException => new DOMException(name, name);

export const client = (id: string, url = "https://example.com/", type = "worker") => {
  const posted: Array<unknown> = [];
  const self: ClientLike & { readonly posted: Array<unknown> } = {
    id,
    type,
    url,
    posted,
    postMessage: (message) => {
      posted.push(message);
    },
  };
  return self;
};

export const windowClient = (id: string, url: string) => {
  const calls: Array<string> = [];
  const self: WindowClientLike & { readonly calls: Array<string> } = {
    ...client(id, url, "window"),
    calls,
    focused: false,
    visibilityState: "hidden",
    focus: async () => {
      calls.push("focus");
      return self;
    },
    navigate: async (to) => {
      calls.push(`navigate ${to}`);
      return to.startsWith("https://example.com/") ? self : null;
    },
  };
  return self;
};

export const clientsStub = (
  all: ReadonlyArray<ClientLike>,
  overrides: Partial<ClientsLike> = {},
) => {
  const calls: Array<string> = [];
  const self: ClientsLike & { readonly calls: Array<string> } = {
    calls,
    get: async (id) => all.find((one) => one.id === id),
    matchAll: async (options) => {
      calls.push(`matchAll ${options?.type} ${String(options?.includeUncontrolled)}`);
      return all;
    },
    openWindow: async (url) => {
      calls.push(`open ${url}`);
      return null;
    },
    claim: async () => {
      calls.push("claim");
    },
    ...overrides,
  };
  return self;
};

/**
 * A worker listening on an `EventTarget`: `dispatch` sends it an extendable
 * event with `fields`, and `settled` waits for everything the events were
 * extended with. `logs` collects what it logged.
 */
export const serving = <R, E>(worker: ServiceWorker<R>, layer: Layer.Layer<R, E>) => {
  const self = new EventTarget();
  const pending: Array<Promise<unknown>> = [];
  const logs: Array<string> = [];
  const logger = Logger.make(({ message }) => {
    logs.push(String(message));
  });
  listen(self, worker, Layer.provideMerge(layer, Logger.layer([logger])));
  return {
    pending,
    logs,
    dispatch: (type: string, fields: Readonly<Record<string, unknown>> = {}): void => {
      self.dispatchEvent(
        Object.assign(new Event(type), fields, {
          waitUntil: (promise: Promise<unknown>) => {
            pending.push(promise);
          },
        }),
      );
    },
    settled: Effect.tryPromise({ try: () => Promise.allSettled(pending), catch: String }),
  };
};

/** What a buggy handler does before it returns an effect. */
export const buggy = (): never => {
  throw new TypeError("handler bug");
};
