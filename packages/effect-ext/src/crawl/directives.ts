/**
 * Page-level robots directives: the `X-Robots-Tag` response header and the
 * `<meta name="robots">` element. Unlike robots.txt they do not forbid the
 * fetch; they govern what a crawler may do with what it fetched (index it,
 * follow its links, archive it, train on it).
 *
 * @since 0.7.0
 */
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as Headers from "effect/http/Headers";

/**
 * What a page allows a crawler to do with it. Every flag is `false` when the
 * page says nothing; `none` sets `noindex` and `nofollow`.
 *
 * @since 0.7.0
 * @category models
 */
export interface Directives {
  /** Do not index the page or show it in results. */
  readonly noindex: boolean;
  /** Do not follow the page's links. */
  readonly nofollow: boolean;
  /** Do not keep or serve a copy (a cache or an archive). */
  readonly noarchive: boolean;
  /** Do not show a snippet or preview. */
  readonly nosnippet: boolean;
  /** Do not index the page's images. */
  readonly noimageindex: boolean;
  /** Do not offer a translation. */
  readonly notranslate: boolean;
  /** Do not use the page's text to train or ground AI models. */
  readonly noai: boolean;
  /** Do not use the page's images to train AI models. */
  readonly noimageai: boolean;
  /** The `unavailable_after` date, as the page wrote it, if any. */
  readonly unavailableAfter: Option.Option<string>;
}

/**
 * The directives of a page that says nothing: everything is allowed.
 *
 * @example
 * ```ts
 * import { Directives } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(Directives.empty.noindex) // false
 * ```
 *
 * @since 0.7.0
 * @category constructors
 */
export const empty: Directives = {
  noindex: false,
  nofollow: false,
  noarchive: false,
  nosnippet: false,
  noimageindex: false,
  notranslate: false,
  noai: false,
  noimageai: false,
  unavailableAfter: Option.none(),
};

type Flag = Exclude<keyof Directives, "unavailableAfter">;

const FLAGS = HashMap.fromIterable<string, ReadonlyArray<Flag>>([
  ["noindex", ["noindex"]],
  ["nofollow", ["nofollow"]],
  ["none", ["noindex", "nofollow"]],
  ["noarchive", ["noarchive"]],
  ["nocache", ["noarchive"]],
  ["nosnippet", ["nosnippet"]],
  ["noimageindex", ["noimageindex"]],
  ["notranslate", ["notranslate"]],
  ["noai", ["noai"]],
  ["noimageai", ["noimageai"]],
]);

/** Directives that take a value after a colon, so their name is never a user agent. */
const VALUED = HashSet.make(
  "unavailable_after",
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
);

/** `name: rest`, where `name` could be a product token or a valued directive. */
const PREFIXED = /^([A-Za-z_-][\w./-]*)\s*:\s*(.*)$/s;

interface Scoped {
  /** The user agent the directive is addressed to; `None` addresses every crawler. */
  readonly agent: Option.Option<string>;
  readonly name: string;
  readonly value: Option.Option<string>;
}

interface ParseState {
  readonly agent: Option.Option<string>;
  readonly entries: ReadonlyArray<Scoped>;
}

const directiveOf = (agent: Option.Option<string>, text: string): Option.Option<Scoped> => {
  const trimmed = String.trim(text);
  if (trimmed === "") return Option.none();
  const prefixed = PREFIXED.exec(trimmed);
  const name = String.toLowerCase(prefixed?.[1] ?? trimmed);
  return Option.some({
    agent,
    name,
    value: Option.fromNullishOr(prefixed?.[2]).pipe(Option.map(String.trim)),
  });
};

/**
 * One comma-separated part. A `token: …` prefix whose token is not a valued
 * directive names the user agent the rest of the value addresses; a part
 * that is no known directive after `unavailable_after` is the rest of its
 * date (`Wednesday, 25-Jun-2025 …`).
 */
const step = (state: ParseState, part: string): ParseState => {
  const trimmed = String.trim(part);
  const prefixed = PREFIXED.exec(trimmed);
  const head = prefixed?.[1];
  if (head !== undefined && !HashSet.has(VALUED, String.toLowerCase(head))) {
    const agent = Option.some(head);
    return {
      agent,
      entries: Option.match(directiveOf(agent, prefixed?.[2] ?? ""), {
        onNone: () => state.entries,
        onSome: (entry) => Array.append(state.entries, entry),
      }),
    };
  }
  const last = Array.last(state.entries);
  const lowered = String.toLowerCase(trimmed);
  if (
    Option.isSome(last) &&
    last.value.name === "unavailable_after" &&
    !HashMap.has(FLAGS, lowered) &&
    !HashSet.has(VALUED, String.toLowerCase(String.split(lowered, ":")[0] ?? ""))
  ) {
    const joined = Option.map(last.value.value, (date) => `${date}, ${trimmed}`);
    return {
      ...state,
      entries: Array.append(Array.dropRight(state.entries, 1), { ...last.value, value: joined }),
    };
  }
  return Option.match(directiveOf(state.agent, trimmed), {
    onNone: () => state,
    onSome: (entry) => ({ ...state, entries: Array.append(state.entries, entry) }),
  });
};

const INITIAL: ParseState = { agent: Option.none(), entries: [] };

const parseValue = (value: string): ReadonlyArray<Scoped> =>
  Array.reduce(String.split(value, ","), INITIAL, step).entries;

/** Product-token equality, both sides reduced to their leading `[A-Za-z_-]` run. */
const tokenOf = (agent: string): string =>
  String.toLowerCase(/^[A-Za-z_-]*/.exec(agent)?.[0] ?? "");

const applies =
  (token: string) =>
  (entry: Scoped): boolean =>
    Option.match(entry.agent, {
      onNone: () => true,
      onSome: (agent) => tokenOf(agent) !== "" && tokenOf(agent) === tokenOf(token),
    });

const apply = (directives: Directives, entry: Scoped): Directives => {
  if (entry.name === "unavailable_after") {
    return Option.isSome(entry.value) && Option.isNone(directives.unavailableAfter)
      ? { ...directives, unavailableAfter: entry.value }
      : directives;
  }
  const flags: ReadonlyArray<Flag> = Option.getOrElse(HashMap.get(FLAGS, entry.name), () => []);
  return Array.reduce(flags, directives, (acc, flag) => ({ ...acc, [flag]: true }));
};

const collect = (entries: ReadonlyArray<Scoped>, token: string, base: Directives): Directives =>
  Array.reduce(Array.filter(entries, applies(token)), base, apply);

/**
 * The most restrictive reading of two sets of directives: a flag either
 * sets holds, and the first `unavailable_after`.
 *
 * @example
 * ```ts
 * import { Directives } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const both = Directives.combine(Directives.fromHeaderValue("noindex", "ExampleBot"), Directives.fromMeta("robots", "nofollow", "ExampleBot"))
 * console.log(both.noindex, both.nofollow) // true true
 * ```
 *
 * @since 0.7.0
 * @category combinators
 */
export const combine = (self: Directives, that: Directives): Directives => ({
  noindex: self.noindex || that.noindex,
  nofollow: self.nofollow || that.nofollow,
  noarchive: self.noarchive || that.noarchive,
  nosnippet: self.nosnippet || that.nosnippet,
  noimageindex: self.noimageindex || that.noimageindex,
  notranslate: self.notranslate || that.notranslate,
  noai: self.noai || that.noai,
  noimageai: self.noimageai || that.noimageai,
  unavailableAfter: Option.orElse(self.unavailableAfter, () => that.unavailableAfter),
});

/**
 * The directives an `X-Robots-Tag` value gives the crawler whose product
 * token is `token`: those addressed to every crawler and those addressed to
 * it (`ExampleBot: noindex`), never another crawler's. A `token:` prefix
 * scopes the rest of the value; names are case-insensitive; unknown
 * directives are ignored.
 *
 * @example
 * ```ts
 * import { Directives } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const value = "noarchive, otherbot: noindex, ExampleBot: nofollow"
 * const mine = Directives.fromHeaderValue(value, "ExampleBot")
 * console.log(mine.noarchive, mine.noindex, mine.nofollow) // true false true
 * ```
 *
 * @since 0.7.0
 * @category parsing
 */
export const fromHeaderValue = (value: string, token: string): Directives =>
  collect(parseValue(value), token, empty);

/**
 * The directives a response's `X-Robots-Tag` header gives the crawler. A
 * `Headers` value joins repeated headers with `, `, so a `token:` prefix in
 * one header scopes what follows it in the next as well.
 *
 * @example
 * ```ts
 * import * as Headers from "effect/http/Headers"
 * import { Directives } from "@thomasfosterau/effect-ext/Crawl"
 *
 * const headers = Headers.fromInput({ "x-robots-tag": "none" })
 * console.log(Directives.fromHeaders(headers, "ExampleBot").nofollow) // true
 * ```
 *
 * @since 0.7.0
 * @category parsing
 */
export const fromHeaders = (headers: Headers.Headers, token: string): Directives =>
  Option.match(Headers.get(headers, "x-robots-tag"), {
    onNone: () => empty,
    onSome: (value) => fromHeaderValue(value, token),
  });

/**
 * The directives one `<meta name content>` element gives the crawler: a
 * `robots` element addresses every crawler and one named for the crawler's
 * token (`<meta name="ExampleBot">`) addresses it; any other name gives
 * nothing. Extracting the elements from HTML is the caller's.
 *
 * @example
 * ```ts
 * import { Directives } from "@thomasfosterau/effect-ext/Crawl"
 *
 * console.log(Directives.fromMeta("robots", "noindex, nofollow", "ExampleBot").noindex) // true
 * console.log(Directives.fromMeta("otherbot", "noindex", "ExampleBot").noindex) // false
 * ```
 *
 * @since 0.7.0
 * @category parsing
 */
export const fromMeta = (name: string, content: string, token: string): Directives => {
  const lowered = String.toLowerCase(String.trim(name));
  if (lowered !== "robots" && tokenOf(lowered) !== tokenOf(token)) return empty;
  return collect(parseValue(content), token, empty);
};
