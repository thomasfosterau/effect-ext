/**
 * Other windows: popups and iframes that belong to a scope, messages to and
 * from them that check who is speaking, and the Storage Access API.
 *
 * Any page can post a message to any window it can reach, so a listener must
 * check both the origin and the window a message came from. {@link endpoint}
 * and {@link connect} do, and drop everything else.
 *
 * @since 0.15.0
 */
import * as PlatformAdapter from "@thomasfosterau/effect-platform-worker-shared/PlatformAdapter";
import * as WorkerMessaging from "@thomasfosterau/effect-platform-worker-shared/WorkerMessaging";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ambientWindows } from "./internal/globals.ts";

/**
 * Another window as this module posts to it: an iframe's `contentWindow`, a
 * popup, `window.opener` or `window.parent`.
 *
 * @since 0.15.0
 * @category models
 */
export interface PeerLike {
  postMessage(
    message: unknown,
    targetOrigin: string,
    transfer?: Array<globalThis.Transferable>,
  ): void;
}

/**
 * A popup: a {@link PeerLike} that can be closed, by either side or the user.
 *
 * @since 0.15.0
 * @category models
 */
export interface PopupLike extends PeerLike {
  readonly closed: boolean;
  close(): void;
}

/**
 * The slice of this page's `window` the service calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface WindowLike extends PlatformAdapter.EventTargetLike {
  open(url: string, name: string, features?: string): PopupLike | null;
}

/**
 * The slice of this page's `document` the service calls.
 *
 * @since 0.15.0
 * @category models
 */
export interface StorageAccessLike {
  hasStorageAccess?(): Promise<boolean>;
  requestStorageAccess?(): Promise<void>;
}

/**
 * What {@link make} is built over.
 *
 * @since 0.15.0
 * @category models
 */
export interface WindowsEnvironment {
  readonly window: WindowLike;
  readonly document: StorageAccessLike;
}

/**
 * Why a call on a window failed.
 *
 * - `Unsupported` — there is no window here, or no Storage Access API.
 * - `NotAllowed` — the popup was blocked, or storage access was refused.
 *   Both want a user gesture: call from a click.
 * - `InvalidOrigin` — `targetOrigin` is not an origin, or is `"*"` without
 *   `allowAnyOrigin`.
 * - `DataClone` — the port could not be transferred.
 * - `Failed` — anything else; `cause` carries it.
 *
 * @since 0.15.0
 * @category errors
 */
export type WindowErrorReason =
  | "Unsupported"
  | "NotAllowed"
  | "InvalidOrigin"
  | "DataClone"
  | "Failed";

/**
 * A call on a window that failed; `operation` names it.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 * import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const blocked = TestWindows.layer({
 *   self: "https://app.example",
 *   other: "https://auth.example",
 *   popups: "blocked",
 * })
 * const program = Effect.flip(Effect.scoped(Windows.popup("https://auth.example/sign-in")))
 * Effect.runPromise(Effect.provide(program, blocked)).then((error) => console.log(error.message))
 * // "open: NotAllowed"
 * ```
 *
 * @since 0.15.0
 * @category errors
 */
export class WindowError extends Schema.TaggedError<
  WindowError,
  { readonly brand: unique symbol }
>()("WindowError", {
  operation: Schema.String,
  reason: Schema.Literals(["Unsupported", "NotAllowed", "InvalidOrigin", "DataClone", "Failed"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

/**
 * Whom a conversation is with.
 *
 * - `targetOrigin` — the origin the other window must have to be sent a
 *   message; the browser drops it otherwise. `"*"` sends to whatever page is
 *   there, so it takes `allowAnyOrigin: true` as well. A sandboxed iframe
 *   without `allow-same-origin` can only be reached that way.
 * - `acceptOrigins` — the origins whose messages are taken, or a test of one.
 *   A sandboxed iframe's is the string `"null"`.
 *
 * @since 0.15.0
 * @category models
 */
export type Origins<Target extends string> = {
  readonly acceptOrigins: ReadonlyArray<string> | ((origin: string) => boolean);
} & (
  | {
      readonly targetOrigin: Target & (Target extends "*" ? never : unknown);
      readonly allowAnyOrigin?: false;
    }
  | { readonly targetOrigin: string; readonly allowAnyOrigin: true }
);

/**
 * How to open a popup: the `name` and `features` of `window.open`. The same
 * name reuses the window that has it. Without `features`, most browsers open
 * a tab; `"popup"` asks for a window. `noopener` and `noreferrer` hide the
 * window from its opener, so with them {@link popup} fails.
 *
 * @since 0.15.0
 * @category models
 */
export interface PopupOptions {
  readonly name?: string;
  readonly features?: string;
}

/**
 * The windows service. Provide {@link layer} in a page, or `TestWindows.layer`
 * from `@thomasfosterau/effect-platform-browser/BrowserTesting` in tests.
 *
 * - `connect` / `accept` — see {@link connect} and {@link accept}.
 * - `popup` — see {@link popup}.
 * - `storageAccess` — see {@link storageAccess}.
 *
 * @since 0.15.0
 * @category services
 */
export class Windows extends Context.Service<
  Windows,
  {
    readonly connect: <Target extends string>(
      peer: PeerLike,
      options: Origins<Target>,
    ) => Effect.Effect<MessagePort, WindowError, Scope.Scope>;
    readonly accept: <Target extends string>(
      peer: PeerLike,
      options: Origins<Target>,
    ) => Effect.Effect<MessagePort, WindowError, Scope.Scope>;
    readonly popup: (
      url: string | URL,
      options?: PopupOptions,
    ) => Effect.Effect<PopupLike, WindowError, Scope.Scope>;
    readonly storageAccess: {
      readonly has: Effect.Effect<boolean, WindowError>;
      readonly request: Effect.Effect<void, WindowError>;
    };
  }
>()("@thomasfosterau/effect-platform-browser/Windows") {}

const REJECTIONS = {
  NotAllowedError: "NotAllowed",
  SyntaxError: "InvalidOrigin",
  DataCloneError: "DataClone",
} as const satisfies Record<string, WindowErrorReason>;

const failure =
  (operation: string) =>
  (reason: WindowErrorReason, cause?: unknown): WindowError =>
    new WindowError({ operation, reason, cause, message: `${operation}: ${reason}` });

const attempt = <A>(
  operation: string,
  run: () => A,
  table: Readonly<Partial<Record<string, WindowErrorReason>>> = REJECTIONS,
): Effect.Effect<A, WindowError> =>
  Effect.try({
    try: run,
    catch: (cause) => failure(operation)(PlatformAdapter.reasonOf(cause, table, "Failed"), cause),
  });

/** Posts to `peer`, as the browser would if it refused `"*"`: with a `SyntaxError`. */
const postTo =
  <Target extends string>(peer: PeerLike, options: Origins<Target>) =>
  (message: unknown, transfer: Array<globalThis.Transferable>): void => {
    if (options.targetOrigin === "*" && options.allowAnyOrigin !== true) {
      throw new DOMException('targetOrigin "*" needs allowAnyOrigin', "SyntaxError");
    }
    peer.postMessage(message, options.targetOrigin, transfer);
  };

/** `https://a.example/` and `https://a.example/path` as the origin they are of; `"null"` as it is. */
const originOf = (origin: string): string =>
  Option.match(Option.liftThrowable((href: string) => new URL(href))(origin), {
    onNone: () => origin,
    onSome: (url) => url.origin,
  });

/** Whether a message came from `peer` itself, on an origin that `options` accepts. */
const isFrom = <Target extends string>(
  peer: PeerLike,
  { acceptOrigins }: Origins<Target>,
): ((event: MessageEvent) => boolean) => {
  const accepts = Predicate.isFunction(acceptOrigins)
    ? acceptOrigins
    : (origin: string) => Array.contains(Array.map(acceptOrigins, originOf), origin);
  return (event) => event.source === peer && accepts(event.origin);
};

/**
 * A schema-typed conversation with `peer`, over `self`'s `message` events:
 * the `WorkerMessaging.Endpoint` that workers and ports have. It takes
 * messages only from `peer` itself and only on an accepted origin; the
 * others are ignored, and one that does not decode is dropped and logged.
 *
 * A message sent before the other page listens is lost. To start a
 * conversation with a page that is still loading, use {@link connect}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import * as Stream from "effect/Stream"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 * import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { self, other } = TestWindows.make({
 *   self: "https://app.example",
 *   other: "https://auth.example",
 * })
 * const program = Effect.gen(function* () {
 *   const code = Windows.endpoint(self.window, self.peer, {
 *     send: Schema.Never,
 *     receive: Schema.Struct({ code: Schema.String }),
 *     targetOrigin: "https://auth.example",
 *     acceptOrigins: ["https://auth.example"],
 *   })
 *   const messages = yield* code.subscribe
 *   other.peer.postMessage({ code: "abc" }, "https://app.example")
 *   return yield* Stream.runHead(messages)
 * })
 * Effect.runPromise(Effect.scoped(program)).then(console.log) // Some({ code: "abc" })
 * ```
 *
 * @since 0.15.0
 * @category messaging
 */
export const endpoint = <Send, SendEncoded, Receive, ReceiveEncoded, Target extends string>(
  self: PlatformAdapter.EventTargetLike,
  peer: PeerLike,
  options: WorkerMessaging.Protocol<Send, SendEncoded, Receive, ReceiveEncoded> & Origins<Target>,
): WorkerMessaging.Endpoint<Send, Receive> => {
  const accepted = isFrom(peer, options);
  const filtered = MutableHashMap.empty<EventListener, EventListener>();
  return WorkerMessaging.endpoint(
    {
      addEventListener: (type: string, listener: EventListener) => {
        const onEvent = (event: MessageEvent): void => {
          if (accepted(event)) listener(event);
        };
        MutableHashMap.set(filtered, listener, onEvent);
        self.addEventListener(type, onEvent);
      },
      removeEventListener: (type: string, listener: EventListener) => {
        Option.map(MutableHashMap.get(filtered, listener), (onEvent) =>
          self.removeEventListener(type, onEvent),
        );
        MutableHashMap.remove(filtered, listener);
      },
      postMessage: postTo(peer, options),
    },
    options,
  );
};

/**
 * The handshake. Either page may be ready first, and what is posted to a page
 * that is not listening is lost: so `connect` asks `ping`, `accept` says
 * `ready` when it starts and to each `ping`, and the first `ready` is
 * answered with the `port`.
 */
type Step = "ping" | "ready" | "port";

const STEP = "@thomasfosterau/effect-platform-browser/Windows/connect";

const isStep =
  (step: Step, accepted: (event: MessageEvent) => boolean) =>
  (event: MessageEvent): boolean =>
    accepted(event) && Predicate.hasProperty(event.data, STEP) && event.data[STEP] === step;

/** One side of a handshake: its messages, and the steps it hears. */
const handshake = <Target extends string>(
  operation: string,
  self: WindowLike,
  peer: PeerLike,
  options: Origins<Target>,
) => {
  const send = postTo(peer, options);
  const isAccepted = isFrom(peer, options);
  // A `port` posted to any other origin would be dropped without a word, so
  // a page there has not taken part.
  const accepted = (event: MessageEvent): boolean =>
    isAccepted(event) &&
    (options.allowAnyOrigin === true || event.origin === originOf(options.targetOrigin));
  return {
    say: (step: Step, transfer: Array<globalThis.Transferable> = []) =>
      attempt(operation, () => send({ [STEP]: step }, transfer)),
    hear: (step: Step) =>
      PlatformAdapter.once<MessageEvent>(self, "message", { filter: isStep(step, accepted) }),
    hearAll: (step: Step) =>
      PlatformAdapter.listen<MessageEvent>(self, "message", { filter: isStep(step, accepted) }),
  };
};

const connectFrom =
  (self: WindowLike): Windows["Service"]["connect"] =>
  (peer, options) =>
    Effect.gen(function* () {
      const { say, hear } = handshake("connect", self, peer, options);
      const [port, handed] = yield* WorkerMessaging.channel;
      yield* Effect.all([hear("ready"), say("ping")], { concurrency: "unbounded" });
      yield* say("port", [handed]);

      return port;
    });

const acceptFrom =
  (self: WindowLike): Windows["Service"]["accept"] =>
  (peer, options) => {
    const { say, hear, hearAll } = handshake("accept", self, peer, options);
    const answer = Stream.runForEach(hearAll("ping"), () => say("ready"));
    const received = Effect.raceFirst(
      hear("port"),
      Effect.andThen(
        Effect.all([answer, say("ready")], { concurrency: "unbounded" }),
        Effect.never,
      ),
    );
    return Effect.acquireRelease(
      Effect.flatMap(received, (event) =>
        Effect.mapError(Effect.fromOption(Array.head(event.ports)), () =>
          failure("accept")("DataClone"),
        ),
      ),
      (port) => Effect.sync(() => port.close()),
      { interruptible: true },
    );
  };

const popupFrom =
  (self: WindowLike): Windows["Service"]["popup"] =>
  (url, { name = "_blank", features } = {}) =>
    Effect.acquireRelease(
      attempt("open", () => self.open(String(url), name, features), {}).pipe(
        Effect.flatMap((popup) => Effect.fromNullishOr(popup)),
        Effect.catchTag("NoSuchElementError", () => Effect.fail(failure("open")("NotAllowed"))),
      ),
      (popup) => Effect.sync(() => popup.close()),
    );

const storageAccessOf = (document: StorageAccessLike): Windows["Service"]["storageAccess"] => {
  const call = <A>(operation: keyof StorageAccessLike, run: () => Promise<A> | undefined) =>
    PlatformAdapter.tryPlatform(
      () => run() ?? Promise.reject(new DOMException(operation, "NotSupportedError")),
      { NotAllowedError: "NotAllowed", NotSupportedError: "Unsupported" },
      "Failed",
      failure(operation),
    );
  return {
    has: call("hasStorageAccess", () => document.hasStorageAccess?.()),
    request: call("requestStorageAccess", () => document.requestStorageAccess?.()),
  };
};

/**
 * Builds the {@link Windows} service over a window and its document; without
 * them, each call fails `Unsupported`. {@link layer} passes the ambient ones.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * const windows = Windows.make()
 * Effect.runPromise(Effect.flip(windows.storageAccess.has)).then((error) => console.log(error.reason))
 * // "Unsupported"
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (environment?: WindowsEnvironment): Windows["Service"] => {
  if (environment === undefined) {
    const unsupported = (operation: string) => Effect.fail(failure(operation)("Unsupported"));
    return Windows.of({
      connect: () => unsupported("connect"),
      accept: () => unsupported("accept"),
      popup: () => unsupported("open"),
      storageAccess: storageAccessOf({}),
    });
  }
  const { window, document } = environment;
  return Windows.of({
    connect: connectFrom(window),
    accept: acceptFrom(window),
    popup: popupFrom(window),
    storageAccess: storageAccessOf(document),
  });
};

/**
 * The {@link Windows} service over the ambient window; every call fails
 * `Unsupported` where there is none.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.flip(Effect.scoped(Windows.popup("/sign-in")))
 * Effect.runPromise(Effect.provide(program, Windows.layer)).then((error) => console.log(error.reason))
 * // "Unsupported" under Node
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layer: Layer.Layer<Windows> = Layer.sync(Windows, () =>
  make(Option.getOrUndefined(ambientWindows())),
);

/**
 * Hands `peer` one end of a `MessageChannel` and returns the other, once the
 * page there has called {@link accept}. Origins are checked during this
 * handshake; afterwards only the two pages can use the port, so
 * `WorkerMessaging.endpoint(port, protocol)` needs no checks of its own. The
 * port closes with the scope.
 *
 * The other page must be on `targetOrigin` and on an accepted origin; one
 * that is not is never answered. It waits for as long as the other page takes. For a popup, race it with
 * {@link closed}. Two pages can hold one handshake at a time.
 *
 * @example
 * ```ts
 * import * as WorkerMessaging from "@thomasfosterau/effect-platform-worker-shared/WorkerMessaging"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import * as Stream from "effect/Stream"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * const User = Schema.Struct({ name: Schema.String })
 *
 * // The page that `openSignIn` opens calls `Windows.accept(window.opener, …)` and sends a `User`.
 * const openSignIn = Effect.scoped(
 *   Effect.gen(function* () {
 *     const popup = yield* Windows.popup("https://auth.example/sign-in", { features: "popup" })
 *     const port = yield* Windows.connect(popup, {
 *       targetOrigin: "https://auth.example",
 *       acceptOrigins: ["https://auth.example"],
 *     })
 *     const session = WorkerMessaging.endpoint(port, { send: Schema.Never, receive: User })
 *     return yield* Stream.runHead(session.messages)
 *   }),
 * )
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(openSignIn, Windows.layer))
 * ```
 *
 * @since 0.15.0
 * @category messaging
 */
export const connect = <Target extends string>(
  peer: PeerLike,
  options: Origins<Target>,
): Effect.Effect<MessagePort, WindowError, Windows | Scope.Scope> =>
  Windows.use((windows) => windows.connect(peer, options));

/**
 * The other side of {@link connect}: waits for `peer` to hand over a port. It
 * does not matter which page starts first.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 * import { TestWindows } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const { self, other } = TestWindows.make({
 *   self: "https://app.example",
 *   other: "https://auth.example",
 * })
 * const program = Effect.all(
 *   [
 *     self.windows.connect(self.peer, {
 *       targetOrigin: "https://auth.example",
 *       acceptOrigins: ["https://auth.example"],
 *     }),
 *     other.windows.accept(other.peer, {
 *       targetOrigin: "https://app.example",
 *       acceptOrigins: ["https://app.example"],
 *     }),
 *   ],
 *   { concurrency: "unbounded" },
 * )
 * Effect.runPromise(Effect.scoped(program)).then((ports) => console.log(ports.length)) // 2
 * ```
 *
 * @since 0.15.0
 * @category messaging
 */
export const accept = <Target extends string>(
  peer: PeerLike,
  options: Origins<Target>,
): Effect.Effect<MessagePort, WindowError, Windows | Scope.Scope> =>
  Windows.use((windows) => windows.accept(peer, options));

/**
 * Opens a window, closed with the scope. Fails `NotAllowed` when the browser
 * blocks it, as it does outside a user gesture.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * // Opens the page and waits for the user to close it.
 * const showTerms = Effect.scoped(
 *   Effect.flatMap(Windows.popup("/terms", { features: "popup,width=480,height=640" }), Windows.closed),
 * )
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(showTerms, Windows.layer))
 * ```
 *
 * @since 0.15.0
 * @category windows
 */
export const popup = (
  url: string | URL,
  options?: PopupOptions,
): Effect.Effect<PopupLike, WindowError, Windows | Scope.Scope> =>
  Windows.use((windows) => windows.popup(url, options));

/**
 * Waits until the popup is closed, by the user or anyone else. No event
 * tells of it, so this looks four times a second. A popup that goes to a page
 * with a `Cross-Origin-Opener-Policy` looks closed from then on.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * const popup = { closed: true, close: () => {}, postMessage: () => {} }
 * Effect.runPromise(Windows.closed(popup)).then(() => console.log("closed")) // "closed"
 * ```
 *
 * @since 0.15.0
 * @category windows
 */
export const closed = (window: Pick<PopupLike, "closed">): Effect.Effect<void> =>
  Effect.sync(() => window.closed).pipe(
    Effect.repeat({ until: (isClosed) => isClosed, schedule: Schedule.spaced("250 millis") }),
    Effect.asVoid,
  );

/**
 * Adds an iframe to `parent`, waits for it to load, and removes it with the
 * scope. `attributes` are set as HTML spells them: `sandbox`, `allow`,
 * `title`, `srcdoc`, `referrerpolicy`. A page that fails to load counts as
 * loaded, since the browser does not say; to know that it is the page you
 * expect, {@link connect} to its `contentWindow`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * const withPreview = (parent: Element) =>
 *   Effect.scoped(
 *     Effect.gen(function* () {
 *       yield* Windows.frame("/preview", parent, { title: "Preview", sandbox: "allow-scripts" })
 *       yield* Effect.sleep("5 seconds")
 *     }),
 *   )
 * if ("document" in globalThis) Effect.runPromise(withPreview(document.body))
 * ```
 *
 * @since 0.15.0
 * @category windows
 */
export const frame = (
  src: string | URL,
  parent: Element,
  attributes: Readonly<Record<string, string>> = {},
): Effect.Effect<HTMLIFrameElement, WindowError, Scope.Scope> =>
  Effect.gen(function* () {
    const loaded = yield* Deferred.make<void>();
    const element = yield* Effect.acquireRelease(
      attempt(
        "frame",
        () => {
          const iframe = parent.ownerDocument.createElement("iframe");
          Record.toEntries({ ...attributes, src: String(src) }).forEach(([name, value]) =>
            iframe.setAttribute(name, value),
          );
          // Before it is added, since an empty page loads at once.
          iframe.addEventListener("load", () => Deferred.doneUnsafe(loaded, Effect.void), {
            once: true,
          });
          parent.append(iframe);
          return iframe;
        },
        {},
      ),
      (iframe) => Effect.sync(() => iframe.remove()),
    );
    yield* Deferred.await(loaded);

    return element;
  });

interface StorageAccess {
  readonly has: Effect.Effect<boolean, WindowError, Windows>;
  readonly request: Effect.Effect<void, WindowError, Windows>;
}

/**
 * Whether this page, in an iframe on another site, sees its own cookies and
 * storage, and asking for that. `request` must come from a user gesture, and
 * fails `NotAllowed` when the user or the browser refuses. In a page that is
 * not in an iframe, both simply succeed.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Windows } from "@thomasfosterau/effect-platform-browser"
 *
 * // From a click handler, in the embedded page.
 * const ensureCookies = Effect.gen(function* () {
 *   if (!(yield* Windows.storageAccess.has)) yield* Windows.storageAccess.request
 * })
 * if ("document" in globalThis) Effect.runPromise(Effect.provide(ensureCookies, Windows.layer))
 * ```
 *
 * @since 0.15.0
 * @category storage access
 */
export const storageAccess: StorageAccess = {
  has: Windows.use((windows) => windows.storageAccess.has),
  request: Windows.use((windows) => windows.storageAccess.request),
};
