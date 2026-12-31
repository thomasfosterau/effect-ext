/**
 * App-level tabs, as a Safari-style tab switcher inside a web app needs
 * them: an ordered list of tabs that each keep their own back and forward
 * history, captured page state per entry, and persistence, so the tabs
 * survive a reload and a closed browser.
 *
 * The browser gives a page one linear session history, so the router keeps
 * reporting what it did ({@link AppTabsService.navigated}) and writes the
 * {@link Tag} it gets back into the entry's state; a switch replaces the
 * browser's current entry with the other tab's page ({@link Go}). When the
 * browser's Back lands on an entry that belongs to another tab, the
 * current tab steps back within its own history instead, so Back never
 * leaves the tab while the tab has somewhere to go.
 *
 * @since 0.11.0
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

/**
 * A page as the tab overview shows it: its URL and title, and the optional
 * description and image a card shows beside them.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Schema.decodeUnknownSync(AppTabs.Page)({ url: "/notes/a", title: "A" }).title) // "A"
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const Page = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  description: Schema.OptionFromOptionalKey(Schema.String),
  image: Schema.OptionFromOptionalKey(Schema.String),
});

/**
 * @since 0.11.0
 * @category models
 */
export type Page = typeof Page.Type;

/**
 * A {@link Page} as a caller passes it: description and image may be left out.
 *
 * @since 0.11.0
 * @category models
 */
export interface PageInput {
  readonly url: string;
  readonly title: string;
  readonly description?: string;
  readonly image?: string;
}

/**
 * One entry of a tab's history: the page, when it was last shown (epoch
 * milliseconds) and where it was scrolled to.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * const entry = Schema.decodeUnknownSync(AppTabs.Entry)({
 *   id: 1, url: "/", title: "Home", shownAt: 0, scrollY: 0,
 * })
 * console.log(entry.id) // 1
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const Entry = Schema.Struct({
  ...Page.fields,
  id: Schema.Int,
  shownAt: Schema.Finite,
  scrollY: Schema.Finite,
});

/**
 * @since 0.11.0
 * @category models
 */
export type Entry = typeof Entry.Type;

/**
 * A tab: its entries, oldest first, and the index of the one it shows.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * const tab = Schema.decodeUnknownSync(AppTabs.Tab)({
 *   id: 1, index: 0, entries: [{ id: 2, url: "/", title: "Home", shownAt: 0, scrollY: 0 }],
 * })
 * console.log(tab.entries.length) // 1
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const Tab = Schema.Struct({
  id: Schema.Int,
  entries: Schema.NonEmptyArray(Entry),
  index: Schema.Int,
});

/**
 * @since 0.11.0
 * @category models
 */
export type Tab = typeof Tab.Type;

/**
 * Every tab, in order; the current one (`None` after closing them all);
 * recently closed tabs, newest last, for {@link AppTabsService.restore};
 * the next id to hand out; and the browser history position of the
 * current entry, which tells Back from Forward.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Schema.decodeUnknownSync(AppTabs.Tabs)({ tabs: [], closed: [], nextId: 1, seq: 0 }).current)
 * // None
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const Tabs = Schema.Struct({
  tabs: Schema.Array(Tab),
  current: Schema.OptionFromOptionalKey(Schema.Int),
  closed: Schema.Array(Tab),
  nextId: Schema.Int,
  seq: Schema.Int,
});

/**
 * @since 0.11.0
 * @category models
 */
export type Tabs = typeof Tabs.Type;

/**
 * What a router stores in a browser history entry's state: the tab and
 * entry it shows, and its position in the browser history.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * console.log(Schema.is(AppTabs.Tag)({ tab: 1, entry: 2, seq: 0 })) // true
 * ```
 *
 * @since 0.11.0
 * @category schemas
 */
export const Tag = Schema.Struct({ tab: Schema.Int, entry: Schema.Int, seq: Schema.Int });

/**
 * @since 0.11.0
 * @category models
 */
export type Tag = typeof Tag.Type;

/**
 * Where the app must now navigate: `replace` the browser's current entry
 * (a switch, a close, a redirect within the tab) or push a new one.
 *
 * @since 0.11.0
 * @category models
 */
export interface Go {
  readonly url: string;
  readonly replace: boolean;
}

/**
 * A navigation the router reports: the page it arrived at, how it got there
 * and the {@link Tag} it read from the arrived-at entry's state (`None` for
 * a new entry, or one written before tabs existed).
 *
 * @since 0.11.0
 * @category models
 */
export interface Navigated {
  readonly page: PageInput;
  readonly kind: "push" | "replace" | "traverse" | "reload";
  readonly tag: Option.Option<Tag>;
}

/**
 * What {@link AppTabsService.navigated} answers: the {@link Tag} to write
 * into the current browser entry's state, and where to go instead, when
 * the browser's Back or Forward left the current tab.
 *
 * @since 0.11.0
 * @category models
 */
export interface Arrival {
  readonly tag: Tag;
  readonly go: Option.Option<Go>;
}

/**
 * How much {@link make} keeps: tabs (the least recently shown beyond it are
 * dropped), entries per tab (the oldest dropped), recently closed tabs, and
 * the characters of JSON one entry's captured state may take. The storage
 * key prefix keeps two apps on one origin apart.
 *
 * @since 0.11.0
 * @category models
 */
export interface Options {
  readonly maxTabs?: number;
  readonly maxEntries?: number;
  readonly maxClosed?: number;
  readonly maxCapturedLength?: number;
  readonly prefix?: string;
}

/**
 * Why a tab operation failed: `NotFound` (no tab with that id, or no closed
 * tab to restore), `TooLarge` (captured state past the limit, or not JSON),
 * `Storage` (the key-value store failed).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as KeyValueStore from "effect/persistence/KeyValueStore"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.flip(Effect.flatMap(AppTabs.make(), (tabs) => tabs.switchTo(42)))
 * Effect.runPromise(Effect.provide(program, KeyValueStore.layerMemory)).then((error) =>
 *   console.log(error.reason), // "NotFound"
 * )
 * ```
 *
 * @since 0.11.0
 * @category errors
 */
export class AppTabsError extends Schema.TaggedError<
  AppTabsError,
  { readonly brand: unique symbol }
>()("AppTabsError", {
  reason: Schema.Literals(["NotFound", "TooLarge", "Storage"]),
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

const tabsError = (reason: AppTabsError["reason"], message: string, cause?: unknown) =>
  new AppTabsError({ reason, message, cause });

/**
 * The operations {@link AppTabs} offers. Every operation that moves to
 * another page answers with the {@link Go} the app performs; the
 * navigation it makes is then reported to `navigated` like any other.
 *
 * @since 0.11.0
 * @category models
 */
export interface AppTabsService {
  /** The tabs now. */
  readonly state: Effect.Effect<Tabs>;
  /** The tabs now, then after each change. */
  readonly changes: Stream.Stream<Tabs>;
  /** Records a navigation the router made; write the answer's tag into the entry's state. */
  readonly navigated: (navigated: Navigated) => Effect.Effect<Arrival, AppTabsError>;
  /** Opens `page` in a new tab, or in the current one. */
  readonly open: (
    page: PageInput,
    options?: { readonly newTab?: boolean },
  ) => Effect.Effect<Go, AppTabsError>;
  /** Steps back within the current tab; `None` at its first entry. */
  readonly back: Effect.Effect<Option.Option<Go>, AppTabsError>;
  /** Steps forward within the current tab; `None` at its last entry. */
  readonly forward: Effect.Effect<Option.Option<Go>, AppTabsError>;
  /** Makes the tab with `id` current. */
  readonly switchTo: (id: number) => Effect.Effect<Go, AppTabsError>;
  /** Moves the tab with `id` to position `to` (clamped). */
  readonly move: (id: number, to: number) => Effect.Effect<void, AppTabsError>;
  /** Closes the tab with `id`; when it was current, a neighbour becomes current. */
  readonly close: (id: number) => Effect.Effect<Option.Option<Go>, AppTabsError>;
  /** Closes every tab. */
  readonly closeAll: Effect.Effect<void, AppTabsError>;
  /** Reopens the most recently closed tab and makes it current. */
  readonly restore: Effect.Effect<Go, AppTabsError>;
  /** Updates the current entry's title, description or image. */
  readonly describe: (page: Omit<PageInput, "url">) => Effect.Effect<void, AppTabsError>;
  /** Records the current entry's scroll position. */
  readonly scroll: (scrollY: number) => Effect.Effect<void, AppTabsError>;
  /** Stores state an entry's page captured (JSON), replacing what it stored before. */
  readonly capture: (tag: Tag, value: unknown) => Effect.Effect<void, AppTabsError>;
  /** What an entry's page captured; `None` if nothing, or it was dropped. */
  readonly captured: (tag: Tag) => Effect.Effect<Option.Option<unknown>, AppTabsError>;
}

/**
 * The app's tabs.
 *
 * @since 0.11.0
 * @category services
 */
export class AppTabs extends Context.Service<AppTabs, AppTabsService>()(
  "@thomasfosterau/effect-platform-browser/AppTabs",
) {}

const empty: Tabs = { tabs: [], current: Option.none(), closed: [], nextId: 1, seq: 0 };

const TabsJson = Schema.fromJsonString(Tabs);

const UnknownJson = Schema.fromJsonString(Schema.Unknown);

interface Limits {
  readonly maxTabs: number;
  readonly maxEntries: number;
  readonly maxClosed: number;
}

/** A step's answer and the tabs after it, or why it failed. */
type Step<A> = Effect.Effect<readonly [A, Tabs], AppTabsError>;

const toPage = (page: PageInput): Page => ({
  url: page.url,
  title: page.title,
  description: Option.fromUndefinedOr(page.description),
  image: Option.fromUndefinedOr(page.image),
});

const shown = (tab: Tab): Entry => Array.getUnsafe(tab.entries, tab.index);

const currentTab = (tabs: Tabs): Option.Option<Tab> =>
  Option.flatMap(tabs.current, (id) => Array.findFirst(tabs.tabs, (tab) => tab.id === id));

const findTab = (tabs: Tabs, id: number): Effect.Effect<Tab, AppTabsError> =>
  Effect.fromOption(Array.findFirst(tabs.tabs, (tab) => tab.id === id)).pipe(
    Effect.mapError(() => tabsError("NotFound", `no tab ${id}`)),
  );

const putTab = (tabs: Tabs, tab: Tab): Tabs => ({
  ...tabs,
  tabs: Array.map(tabs.tabs, (other) => (other.id === tab.id ? tab : other)),
});

/** `tab` showing its entry at `index`, that entry patched and stamped `now`. */
const showAt = (tab: Tab, index: number, now: number, patch: Partial<Entry>): Tab => ({
  ...tab,
  index,
  entries: Array.map(tab.entries, (entry, position) =>
    position === index ? { ...entry, ...patch, shownAt: now } : entry,
  ),
});

const freshEntry = (tabs: Tabs, page: Page, now: number): readonly [Entry, Tabs] => [
  { ...page, id: tabs.nextId, shownAt: now, scrollY: 0 },
  { ...tabs, nextId: tabs.nextId + 1 },
];

const goTo = (tab: Tab): Go => ({ url: shown(tab).url, replace: true });

/** A new tab showing `page`, made current. */
const addTab = (tabs: Tabs, page: Page, now: number): readonly [Tab, Tabs] => {
  const [entry, next] = freshEntry({ ...tabs, nextId: tabs.nextId + 1 }, page, now);
  const tab: Tab = { id: tabs.nextId, entries: [entry], index: 0 };
  return [tab, { ...next, tabs: Array.append(next.tabs, tab), current: Option.some(tab.id) }];
};

/** `page` after the shown entry of `tab`, dropping the entries after it. */
const pushEntry = (tabs: Tabs, tab: Tab, page: Page, now: number): readonly [Tab, Tabs] => {
  const [entry, next] = freshEntry(tabs, page, now);
  const pushed: Tab = {
    ...tab,
    entries: Array.append(Array.take(tab.entries, tab.index + 1), entry),
    index: tab.index + 1,
  };
  return [pushed, putTab(next, pushed)];
};

/** `page` in place of the shown entry of `tab`: the same entry when the URL is the same. */
const replaceEntry = (tabs: Tabs, tab: Tab, page: Page, now: number): readonly [Tab, Tabs] => {
  if (shown(tab).url === page.url) {
    const same = showAt(tab, tab.index, now, page);
    return [same, putTab(tabs, same)];
  }
  const [entry, next] = freshEntry(tabs, page, now);
  const replaced: Tab = {
    ...tab,
    entries: Array.map(tab.entries, (other, index) => (index === tab.index ? entry : other)),
  };
  return [replaced, putTab(next, replaced)];
};

/** Where a navigation left the tabs: where to go instead, the tab now current, and the tabs. */
type Landing = readonly [Option.Option<Go>, Tab, Tabs];

interface Located {
  readonly tag: Tag;
  readonly tab: Tab;
  readonly index: number;
}

const locate = (tabs: Tabs, tag: Tag): Option.Option<Located> =>
  Option.flatMap(
    Array.findFirst(tabs.tabs, (tab) => tab.id === tag.tab),
    (tab) =>
      Option.map(
        Array.findFirstIndex(tab.entries, (entry) => entry.id === tag.entry),
        (index) => ({ tag, tab, index }),
      ),
  );

/** Arriving at an entry the browser had tagged. */
const arrive = (tabs: Tabs, at: Located, page: Page, now: number): Landing => {
  const entered = showAt(at.tab, at.index, now, page);
  const enter: Landing = [
    Option.none(),
    entered,
    { ...putTab(tabs, entered), current: Option.some(entered.id), seq: at.tag.seq },
  ];
  return Option.match(
    Option.filter(currentTab(tabs), (tab) => tab.id !== at.tab.id),
    {
      onNone: () => enter,
      onSome: (tab): Landing => {
        // Back or Forward left the current tab: step within it instead, while it can.
        const index = tab.index + (at.tag.seq < tabs.seq ? -1 : 1);
        if (index < 0 || index >= tab.entries.length) return enter;
        const stepped = showAt(tab, index, now, {});
        return [Option.some(goTo(stepped)), stepped, { ...putTab(tabs, stepped), seq: at.tag.seq }];
      },
    },
  );
};

const navigatedStep = (tabs: Tabs, navigated: Navigated, now: number): Landing => {
  const page = toPage(navigated.page);
  const push = navigated.kind === "push";
  return Option.match(
    Option.flatMap(navigated.tag, (tag) => locate(tabs, tag)),
    {
      onSome: (at) => arrive(tabs, at, page, now),
      onNone: (): Landing => {
        const [tab, next] = Option.match(currentTab(tabs), {
          onNone: () => addTab(tabs, page, now),
          onSome: (shownTab) => (push ? pushEntry : replaceEntry)(tabs, shownTab, page, now),
        });
        return [Option.none(), tab, { ...next, seq: push ? tabs.seq + 1 : tabs.seq }];
      },
    },
  );
};

const byShownAt = Order.mapInput(Order.Number, (tab: Tab) => shown(tab).shownAt);

/** Drops the oldest entries, the least recently shown tabs and the oldest closed tabs past the limits. */
const enforce = (tabs: Tabs, limits: Limits): Tabs => {
  const capped = Array.map(tabs.tabs, (tab): Tab => {
    const excess = Math.max(0, tab.entries.length - limits.maxEntries);
    return {
      ...tab,
      // Only a push grows a tab, and it shows its last entry, which is kept.
      entries: Array.append(
        Array.drop(Array.dropRight(tab.entries, 1), excess),
        Array.lastNonEmpty(tab.entries),
      ),
      index: Math.max(0, tab.index - excess),
    };
  });
  const others = Array.filter(capped, (tab) => !Option.contains(tabs.current, tab.id));
  const dropped = Array.map(
    Array.take(Array.sort(others, byShownAt), capped.length - limits.maxTabs),
    (tab) => tab.id,
  );
  return {
    ...tabs,
    tabs: Array.filter(capped, (tab) => !Array.contains(dropped, tab.id)),
    closed: Array.takeRight(tabs.closed, limits.maxClosed),
  };
};

const entryKeys = (tabs: Tabs): ReadonlyArray<string> =>
  Array.flatMap(Array.appendAll(tabs.tabs, tabs.closed), (tab: Tab) =>
    Array.map(tab.entries, (entry) => `${tab.id}/${entry.id}`),
  );

const storageError = (cause: KeyValueStore.KeyValueStoreError) =>
  tabsError("Storage", cause.message, cause);

/**
 * Builds the {@link AppTabs} service over the `KeyValueStore` in the
 * environment (IndexedDB in a browser, through `@effect/platform-browser`'s
 * `BrowserKeyValueStore.layerIndexedDb`), loading the tabs it stored. Tabs
 * that no longer decode (stored by an older version) start over empty.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as KeyValueStore from "effect/persistence/KeyValueStore"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.gen(function* () {
 *   const tabs = yield* AppTabs.make()
 *   yield* tabs.navigated({ page: { url: "/a", title: "A" }, kind: "push", tag: Option.none() })
 *   yield* tabs.open({ url: "/b", title: "B" }, { newTab: true })
 *   return (yield* tabs.state).tabs.length
 * })
 * Effect.runPromise(Effect.provide(program, KeyValueStore.layerMemory)).then(console.log) // 2
 * ```
 *
 * @since 0.11.0
 * @category constructors
 */
export const make = (
  options: Options = {},
): Effect.Effect<AppTabsService, AppTabsError, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const prefix = options.prefix ?? "app-tabs";
    const limits: Limits = {
      maxTabs: options.maxTabs ?? 50,
      maxEntries: options.maxEntries ?? 50,
      maxClosed: options.maxClosed ?? 10,
    };
    const maxCapturedLength = options.maxCapturedLength ?? 65_536;
    const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, `${prefix}/`);
    const stored = yield* Effect.mapError(store.get("tabs"), storageError);
    const ref = yield* SubscriptionRef.make(
      Option.getOrElse(Schema.decodeUnknownOption(TabsJson)(stored), () => empty),
    );

    const run = <A>(step: (tabs: Tabs, now: number) => Step<A>): Effect.Effect<A, AppTabsError> =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        SubscriptionRef.modifyEffect(ref, (tabs) =>
          Effect.gen(function* () {
            const [answer, stepped] = yield* step(tabs, now);
            const next = enforce(stepped, limits);
            // The tabs always encode: every field is a plain number, string or array.
            const json = yield* Effect.orDie(Schema.encodeEffect(TabsJson)(next));
            yield* Effect.mapError(store.set("tabs", json), storageError);
            const kept = entryKeys(next);
            yield* Effect.forEach(
              Array.filter(entryKeys(tabs), (key) => !Array.contains(kept, key)),
              (key) => Effect.mapError(store.remove(`captured/${key}`), storageError),
              { concurrency: 1, discard: true },
            );

            return [answer, next] as const;
          }),
        ),
      );

    const pure = <A>(step: (tabs: Tabs, now: number) => readonly [A, Tabs]) =>
      run((tabs, now) => Effect.succeed(step(tabs, now)));

    const withCurrent = (
      transform: (tab: Tab, tabs: Tabs, now: number) => readonly [Option.Option<Go>, Tabs],
    ) =>
      pure((tabs, now) =>
        Option.match(currentTab(tabs), {
          onNone: () => [Option.none<Go>(), tabs] as const,
          onSome: (tab) => transform(tab, tabs, now),
        }),
      );

    const step = (by: -1 | 1) =>
      withCurrent((tab, tabs, now) => {
        const index = tab.index + by;
        if (index < 0 || index >= tab.entries.length) return [Option.none(), tabs];
        const moved = showAt(tab, index, now, {});
        return [Option.some(goTo(moved)), putTab(tabs, moved)];
      });

    const patchShown = (patch: Partial<Entry>) =>
      Effect.asVoid(
        withCurrent((tab, tabs) => [
          Option.none(),
          putTab(tabs, {
            ...tab,
            entries: Array.map(tab.entries, (entry, index) =>
              index === tab.index ? { ...entry, ...patch } : entry,
            ),
          }),
        ]),
      );

    const checkTag = (tag: Tag) =>
      Effect.flatMap(SubscriptionRef.get(ref), (tabs) =>
        Array.some(
          Array.appendAll(tabs.tabs, tabs.closed),
          (tab) => tab.id === tag.tab && Array.some(tab.entries, (entry) => entry.id === tag.entry),
        )
          ? Effect.void
          : Effect.fail(tabsError("NotFound", `no entry ${tag.tab}/${tag.entry}`)),
      );

    return {
      state: SubscriptionRef.get(ref),
      changes: SubscriptionRef.changes(ref),
      navigated: (navigated) =>
        pure((tabs, now) => {
          const [go, tab, next] = navigatedStep(tabs, navigated, now);
          return [{ go, tag: { tab: tab.id, entry: shown(tab).id, seq: next.seq } }, next];
        }),
      open: (page, openOptions) =>
        pure((tabs, now): readonly [Go, Tabs] =>
          openOptions?.newTab === true
            ? [{ url: page.url, replace: true }, addTab(tabs, toPage(page), now)[1]]
            : [{ url: page.url, replace: false }, tabs],
        ),
      back: step(-1),
      forward: step(1),
      switchTo: (id) =>
        run((tabs, now) =>
          Effect.map(findTab(tabs, id), (tab) => {
            const switched = showAt(tab, tab.index, now, {});
            return [
              goTo(switched),
              { ...putTab(tabs, switched), current: Option.some(id) },
            ] as const;
          }),
        ),
      move: (id, to) =>
        run((tabs) =>
          Effect.map(findTab(tabs, id), (tab) => {
            const others = Array.filter(tabs.tabs, (other) => other.id !== id);
            const at = Math.min(Math.max(0, to), others.length);
            return [
              undefined,
              { ...tabs, tabs: [...Array.take(others, at), tab, ...Array.drop(others, at)] },
            ] as const;
          }),
        ),
      close: (id) =>
        run((tabs) =>
          Effect.map(findTab(tabs, id), (tab) => {
            const position = tabs.tabs.indexOf(tab);
            const remaining = Array.remove(tabs.tabs, position);
            const closed: Tabs = {
              ...tabs,
              tabs: remaining,
              closed: Array.append(tabs.closed, tab),
            };
            if (!Option.contains(tabs.current, id)) return [Option.none<Go>(), closed] as const;
            const neighbour = Option.orElse(Array.get(remaining, position), () =>
              Array.get(remaining, position - 1),
            );
            return [
              Option.map(neighbour, goTo),
              { ...closed, current: Option.map(neighbour, (other) => other.id) },
            ] as const;
          }),
        ),
      closeAll: Effect.asVoid(
        pure((tabs) => [
          undefined,
          {
            ...tabs,
            tabs: [],
            closed: Array.appendAll(tabs.closed, tabs.tabs),
            current: Option.none(),
          },
        ]),
      ),
      restore: run((tabs, now) =>
        Effect.map(
          Effect.mapError(Effect.fromOption(Array.last(tabs.closed)), () =>
            tabsError("NotFound", "no closed tab to restore"),
          ),
          (tab) => {
            const restored = showAt(tab, tab.index, now, {});
            return [
              goTo(restored),
              {
                ...tabs,
                tabs: Array.append(tabs.tabs, restored),
                closed: Array.dropRight(tabs.closed, 1),
                current: Option.some(tab.id),
              },
            ] as const;
          },
        ),
      ),
      describe: (page) =>
        patchShown({
          title: page.title,
          description: Option.fromUndefinedOr(page.description),
          image: Option.fromUndefinedOr(page.image),
        }),
      scroll: (scrollY) => patchShown({ scrollY }),
      capture: (tag, value) =>
        Effect.gen(function* () {
          yield* checkTag(tag);
          const json = yield* Effect.mapError(Schema.encodeEffect(UnknownJson)(value), (cause) =>
            tabsError("TooLarge", "captured state is not JSON", cause),
          );
          if (json.length > maxCapturedLength) {
            return yield* tabsError(
              "TooLarge",
              `captured state is over ${maxCapturedLength} characters`,
            );
          }
          return yield* Effect.mapError(
            store.set(`captured/${tag.tab}/${tag.entry}`, json),
            storageError,
          );
        }),
      captured: (tag) =>
        Effect.map(
          Effect.mapError(store.get(`captured/${tag.tab}/${tag.entry}`), storageError),
          (json) =>
            Option.flatMap(Option.fromUndefinedOr(json), Schema.decodeUnknownOption(UnknownJson)),
        ),
    } satisfies AppTabsService;
  });

/**
 * {@link AppTabs} over the `KeyValueStore` in the environment.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as KeyValueStore from "effect/persistence/KeyValueStore"
 * import { AppTabs } from "@thomasfosterau/effect-platform-browser"
 *
 * const TabsLive = AppTabs.layer({ maxTabs: 20 }).pipe(Layer.provide(KeyValueStore.layerMemory))
 * const program = AppTabs.AppTabs.use((tabs) => tabs.state)
 * Effect.runPromise(Effect.provide(program, TabsLive)).then((tabs) => console.log(tabs.tabs)) // []
 * ```
 *
 * @since 0.11.0
 * @category layers
 */
export const layer = (
  options?: Options,
): Layer.Layer<AppTabs, AppTabsError, KeyValueStore.KeyValueStore> =>
  Layer.effect(AppTabs, make(options));
