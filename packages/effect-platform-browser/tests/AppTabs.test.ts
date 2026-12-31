import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";
import { AppTabs } from "@thomasfosterau/effect-platform-browser";

const page = (url: string): AppTabs.PageInput => ({ url, title: url.toUpperCase() });

type Service = AppTabs.AppTabsService;

const push = (tabs: Service, url: string) =>
  tabs.navigated({ page: page(url), kind: "push", tag: Option.none() });

/** Reports a navigation, then the browser traversing back to `tag`. */
const traverse = (tabs: Service, url: string, tag: AppTabs.Tag) =>
  tabs.navigated({ page: page(url), kind: "traverse", tag: Option.some(tag) });

const urls = (tabs: AppTabs.Tabs) => tabs.tabs.map((tab) => tab.entries.map((entry) => entry.url));

const current = (tabs: AppTabs.Tabs) =>
  Option.map(
    Option.flatMap(tabs.current, (id) =>
      Option.fromUndefinedOr(tabs.tabs.find((tab) => tab.id === id)),
    ),
    (tab) => tab.entries[tab.index]?.url,
  );

const withTabs = <A, E>(
  body: (tabs: Service) => Effect.Effect<A, E, KeyValueStore.KeyValueStore>,
  options?: AppTabs.Options,
) => Effect.provide(Effect.flatMap(AppTabs.make(options), body), KeyValueStore.layerMemory);

describe("AppTabs histories", () => {
  it.effect("keeps a separate back and forward history per tab", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/a1");
        yield* push(tabs, "/a2");
        const opened = yield* tabs.open(page("/b1"), { newTab: true });
        expect(opened).toStrictEqual({ url: "/b1", replace: true });
        // The router replaces the browser entry with /b1 and reports it.
        yield* tabs.navigated({ page: page("/b1"), kind: "replace", tag: Option.none() });
        yield* push(tabs, "/b2");
        expect(yield* tabs.back).toStrictEqual(Option.some({ url: "/b1", replace: true }));
        expect(yield* tabs.back).toStrictEqual(Option.none());
        expect(yield* tabs.forward).toStrictEqual(Option.some({ url: "/b2", replace: true }));
        expect(yield* tabs.forward).toStrictEqual(Option.none());
        const state = yield* tabs.state;
        expect(urls(state)).toStrictEqual([
          ["/a1", "/a2"],
          ["/b1", "/b2"],
        ]);
        const [first] = state.tabs;
        expect(yield* tabs.switchTo(first?.id ?? 0)).toStrictEqual({ url: "/a2", replace: true });
        expect(yield* tabs.back).toStrictEqual(Option.some({ url: "/a1", replace: true }));
      }),
    ),
  );

  it.effect("drops the forward entries when a page opens from the middle of a history", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/1");
        yield* push(tabs, "/2");
        yield* push(tabs, "/3");
        yield* tabs.back;
        yield* tabs.back;
        yield* push(tabs, "/4");
        expect(urls(yield* tabs.state)).toStrictEqual([["/1", "/4"]]);
      }),
    ),
  );

  it.effect("opening in the current tab leaves the push to the router", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/1");
        const before = yield* tabs.state;
        expect(yield* tabs.open(page("/2"))).toStrictEqual({ url: "/2", replace: false });
        expect(yield* tabs.state).toStrictEqual(before);
      }),
    ),
  );

  it.effect("keeps an entry on a replace to the same URL and makes a new one for another", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const { tag } = yield* push(tabs, "/1");
        const same = yield* tabs.navigated({
          page: { url: "/1", title: "Renamed", description: "d", image: "/i.png" },
          kind: "reload",
          tag: Option.none(),
        });
        expect(same.tag).toStrictEqual(tag);
        const [tab] = (yield* tabs.state).tabs;
        expect(tab?.entries[0]?.title).toBe("Renamed");
        expect(tab?.entries[0]?.description).toStrictEqual(Option.some("d"));
        const other = yield* tabs.navigated({
          page: page("/2"),
          kind: "replace",
          tag: Option.none(),
        });
        expect(other.tag.entry).not.toBe(tag.entry);
        expect(other.tag.seq).toBe(tag.seq);
        expect(urls(yield* tabs.state)).toStrictEqual([["/2"]]);
      }),
    ),
  );

  it.effect("replaces only the shown entry", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/1");
        yield* push(tabs, "/2");
        yield* tabs.navigated({ page: page("/3"), kind: "replace", tag: Option.none() });
        expect(urls(yield* tabs.state)).toStrictEqual([["/1", "/3"]]);
      }),
    ),
  );

  it.effect("back and forward do nothing with no tab open", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        expect(yield* tabs.back).toStrictEqual(Option.none());
        yield* tabs.scroll(10);
        expect(yield* tabs.state).toStrictEqual(
          yield* Effect.provide(
            Effect.flatMap(AppTabs.make(), (appTabsService) => appTabsService.state),
            KeyValueStore.layerMemory,
          ),
        );
      }),
    ),
  );
});

describe("AppTabs and the browser history", () => {
  it.effect("follows Back and Forward within the current tab", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const one = yield* push(tabs, "/1");
        const two = yield* push(tabs, "/2");
        expect(two.tag.seq).toBe(one.tag.seq + 1);
        const back = yield* traverse(tabs, "/1", one.tag);
        expect(back.go).toStrictEqual(Option.none());
        expect(back.tag).toStrictEqual(one.tag);
        expect(current(yield* tabs.state)).toStrictEqual(Option.some("/1"));
        yield* traverse(tabs, "/2", two.tag);
        expect(current(yield* tabs.state)).toStrictEqual(Option.some("/2"));
      }),
    ),
  );

  it.effect("keeps Back inside the current tab after a switch", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const a1 = yield* push(tabs, "/a1");
        yield* push(tabs, "/a2");
        yield* tabs.open(page("/b1"), { newTab: true });
        yield* tabs.navigated({ page: page("/b1"), kind: "replace", tag: Option.none() });
        const b2 = yield* push(tabs, "/b2");
        // Browser history: a1, b1 (replaced a2), b2. Back lands on b1's entry: same tab.
        // Then Back again lands on a1's entry, which belongs to tab A, while B is at b1.
        yield* tabs.back;
        const left = yield* traverse(tabs, "/a1", a1.tag);
        expect(left.go).toStrictEqual(Option.none());
        expect(current(yield* tabs.state)).toStrictEqual(Option.some("/a1"));
        // Forward into B's entry while A has nowhere forward... A has /a2 ahead.
        const forward = yield* traverse(tabs, "/b2", b2.tag);
        expect(forward.go).toStrictEqual(Option.some({ url: "/a2", replace: true }));
        expect(current(yield* tabs.state)).toStrictEqual(Option.some("/a2"));
      }),
    ),
  );

  it.effect("redirects Back to the current tab's previous page while it has one", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const a1 = yield* push(tabs, "/a1");
        yield* tabs.open(page("/b1"), { newTab: true });
        yield* tabs.navigated({ page: page("/b1"), kind: "replace", tag: Option.none() });
        yield* push(tabs, "/b2");
        // Browser: b1 (replaced a1), b2; an older a1 entry sits further back with seq 0.
        const old = { ...a1.tag, seq: -1 };
        const landed = yield* traverse(tabs, "/a1", old);
        expect(landed.go).toStrictEqual(Option.some({ url: "/b1", replace: true }));
        expect(current(yield* tabs.state)).toStrictEqual(Option.some("/b1"));
      }),
    ),
  );

  it.effect("treats a tag for a tab that is gone as a new page", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/1");
        const arrived = yield* traverse(tabs, "/x", { tab: 99, entry: 1, seq: 0 });
        expect(arrived.go).toStrictEqual(Option.none());
        expect(urls(yield* tabs.state)).toStrictEqual([["/x"]]);
        const missingEntry = yield* traverse(tabs, "/y", { ...arrived.tag, entry: 99 });
        expect(missingEntry.tag.entry).not.toBe(arrived.tag.entry);
      }),
    ),
  );
});

const three = (tabs: Service) =>
  Effect.gen(function* () {
    yield* push(tabs, "/a");
    yield* tabs.open(page("/b"), { newTab: true });
    yield* tabs.open(page("/c"), { newTab: true });

    return (yield* tabs.state).tabs.map((tab) => tab.id);
  });

describe("AppTabs tab operations", () => {
  it.effect("moves a tab, clamping the position", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const [first, second, third] = yield* three(tabs);
        yield* tabs.move(first ?? 0, 10);
        expect(urls(yield* tabs.state)).toStrictEqual([["/b"], ["/c"], ["/a"]]);
        yield* tabs.move(third ?? 0, -3);
        expect(urls(yield* tabs.state)).toStrictEqual([["/c"], ["/b"], ["/a"]]);
        expect(second).toBeDefined();
      }),
    ),
  );

  it.effect("closes tabs, moving to a neighbour, and restores them", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const [first, second, third] = yield* three(tabs);
        // Current is c, the last: closing it moves to b.
        expect(yield* tabs.close(third ?? 0)).toStrictEqual(
          Option.some({ url: "/b", replace: true }),
        );
        yield* tabs.switchTo(first ?? 0);
        // a is first: its neighbour is the next one, b.
        expect(yield* tabs.close(first ?? 0)).toStrictEqual(
          Option.some({ url: "/b", replace: true }),
        );
        expect(yield* tabs.restore).toStrictEqual({ url: "/a", replace: true });
        // Closing a tab that is not current goes nowhere.
        expect(yield* tabs.close(second ?? 0)).toStrictEqual(Option.none());
        yield* tabs.close(first ?? 0);
        const state = yield* tabs.state;
        expect(state.tabs).toStrictEqual([]);
        expect(state.current).toStrictEqual(Option.none());
        expect(state.closed.map((tab) => tab.entries[0]?.url)).toStrictEqual(["/c", "/b", "/a"]);
      }),
    ),
  );

  it.effect("closes all tabs, and a navigation then opens a new one", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* three(tabs);
        yield* tabs.closeAll;
        expect((yield* tabs.state).tabs).toStrictEqual([]);
        yield* push(tabs, "/d");
        expect(urls(yield* tabs.state)).toStrictEqual([["/d"]]);
      }),
    ),
  );

  it.effect("fails NotFound for an unknown tab or nothing to restore", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const reasons = yield* Effect.forEach(
          [tabs.switchTo(1), tabs.move(1, 0), tabs.close(1), tabs.restore],
          (op) => Effect.map(Effect.flip(op), (error) => error.reason),
          { concurrency: 1 },
        );
        expect(reasons).toStrictEqual(["NotFound", "NotFound", "NotFound", "NotFound"]);
      }),
    ),
  );

  it.effect("describes the current entry and records its scroll position", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/a");
        yield* tabs.describe({ title: "A", description: "about a", image: "/a.png" });
        yield* tabs.scroll(240);
        const entry = (yield* tabs.state).tabs[0]?.entries[0];
        expect(entry?.title).toBe("A");
        expect(entry?.image).toStrictEqual(Option.some("/a.png"));
        expect(entry?.scrollY).toBe(240);
      }),
    ),
  );

  it.effect("stamps each entry with the time it was last shown", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        yield* push(tabs, "/a");
        yield* TestClock.adjust("1 minute");
        yield* push(tabs, "/b");
        const entries = (yield* tabs.state).tabs[0]?.entries.map((entry) => entry.shownAt);
        expect(entries).toStrictEqual([0, 60_000]);
      }),
    ),
  );

  it.effect("emits the current tabs first, then each change", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const seen = yield* Effect.forkChild(Stream.runCollect(Stream.take(tabs.changes, 2)));
        yield* Effect.yieldNow;
        yield* push(tabs, "/a");
        const states = yield* Fiber.join(seen);
        expect(states.map(urls)).toStrictEqual([[], [["/a"]]]);
      }),
    ),
  );
});

describe("AppTabs limits", () => {
  it.effect("drops the oldest entries, the least recently shown tabs and old closed tabs", () =>
    withTabs(
      (tabs) =>
        Effect.gen(function* () {
          yield* push(tabs, "/1");
          yield* push(tabs, "/2");
          yield* push(tabs, "/3");
          expect(urls(yield* tabs.state)).toStrictEqual([["/2", "/3"]]);
          yield* TestClock.adjust("1 second");
          yield* tabs.open(page("/b"), { newTab: true });
          yield* TestClock.adjust("1 second");
          yield* tabs.open(page("/c"), { newTab: true });
          yield* TestClock.adjust("1 second");
          yield* tabs.open(page("/d"), { newTab: true });
          // Three tabs at most: the least recently shown, the first, went.
          expect(urls(yield* tabs.state)).toStrictEqual([["/b"], ["/c"], ["/d"]]);
          yield* tabs.closeAll;
          expect((yield* tabs.state).closed.map((tab) => tab.entries[0]?.url)).toStrictEqual([
            "/c",
            "/d",
          ]);
        }),
      { maxEntries: 2, maxTabs: 3, maxClosed: 2, prefix: "test" },
    ),
  );
});

const fail = (method: string) =>
  Effect.fail(new KeyValueStore.KeyValueStoreError({ method, message: `${method} failed` }));

const reasonOf = <A>(effect: Effect.Effect<A, AppTabs.AppTabsError>) =>
  Effect.map(Effect.flip(effect), (error) => error.reason);

describe("AppTabs persistence", () => {
  it.effect("restores the tabs a previous load stored", () =>
    Effect.gen(function* () {
      const first = yield* AppTabs.make();
      yield* push(first, "/a");
      yield* first.open(page("/b"), { newTab: true });
      const second = yield* AppTabs.make();
      expect(yield* second.state).toStrictEqual(yield* first.state);
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );

  it.effect("starts empty when the stored tabs no longer decode", () =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      yield* store.set("app-tabs/tabs", '{"version":0}');
      const tabs = yield* AppTabs.make();
      expect((yield* tabs.state).tabs).toStrictEqual([]);
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );

  it.effect("is a layer over the store in the environment", () =>
    Effect.gen(function* () {
      const tabs = yield* AppTabs.AppTabs;
      yield* push(tabs, "/a");
      expect(urls(yield* tabs.state)).toStrictEqual([["/a"]]);
    }).pipe(Effect.provide(AppTabs.layer().pipe(Layer.provide(KeyValueStore.layerMemory)))),
  );

  it.effect("fails Storage when the store fails", () =>
    Effect.gen(function* () {
      const memory = yield* KeyValueStore.KeyValueStore;
      const failing = { get: false, set: false, remove: false };
      const store = KeyValueStore.makeStringOnly({
        get: (key) => (failing.get ? fail("get") : memory.get(key)),
        set: (key, value) => (failing.set ? fail("set") : memory.set(key, value)),
        remove: (key) => (failing.remove ? fail("remove") : memory.remove(key)),
        clear: memory.clear,
        size: memory.size,
        keys: memory.keys,
      });
      const make = Effect.provideService(AppTabs.make(), KeyValueStore.KeyValueStore, store);
      const tabs = yield* make;
      const { tag } = yield* push(tabs, "/a");
      yield* push(tabs, "/b");
      failing.get = true;
      const onMake = yield* reasonOf(make);
      const onRead = yield* reasonOf(tabs.captured(tag));
      failing.get = false;
      failing.remove = true;
      yield* tabs.back;
      // The push from /a drops /b, whose captured state goes with it.
      const onRemove = yield* reasonOf(push(tabs, "/c"));
      failing.set = true;
      const onScroll = yield* reasonOf(tabs.scroll(1));
      const onCapture = yield* reasonOf(tabs.capture(tag, 1));
      expect([onMake, onRead, onRemove, onScroll, onCapture]).toStrictEqual([
        "Storage",
        "Storage",
        "Storage",
        "Storage",
        "Storage",
      ]);
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  );
});

describe("AppTabs captured state", () => {
  it.effect("stores state per entry and drops it with the entry", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const one = yield* push(tabs, "/1");
        const two = yield* push(tabs, "/2");
        yield* tabs.capture(one.tag, { draft: "hello" });
        yield* tabs.capture(two.tag, { open: ["intro"] });
        expect(yield* tabs.captured(one.tag)).toStrictEqual(Option.some({ draft: "hello" }));
        yield* tabs.back;
        yield* push(tabs, "/3");
        expect(yield* tabs.captured(two.tag)).toStrictEqual(Option.none());
        expect(yield* tabs.captured(one.tag)).toStrictEqual(Option.some({ draft: "hello" }));
      }),
    ),
  );

  it.effect("keeps a closed tab's state for when it is restored", () =>
    withTabs((tabs) =>
      Effect.gen(function* () {
        const one = yield* push(tabs, "/1");
        yield* tabs.capture(one.tag, 1);
        yield* tabs.close(one.tag.tab);
        expect(yield* tabs.captured(one.tag)).toStrictEqual(Option.some(1));
      }),
    ),
  );

  it.effect("refuses state past the limit, state that is not JSON, and unknown entries", () =>
    withTabs(
      (tabs) =>
        Effect.gen(function* () {
          const { tag } = yield* push(tabs, "/1");
          const reasons = yield* Effect.forEach(
            [
              tabs.capture(tag, "x".repeat(20)),
              tabs.capture(tag, 1n),
              tabs.capture({ ...tag, entry: 99 }, 1),
            ],
            (op) => Effect.map(Effect.flip(op), (error) => error.reason),
            { concurrency: 1 },
          );
          expect(reasons).toStrictEqual(["TooLarge", "TooLarge", "NotFound"]);
        }),
      { maxCapturedLength: 16 },
    ),
  );
});
