/**
 * `@thomasfosterau/effect-ext/Robots` — the Robots Exclusion Protocol
 * (RFC 9309) for Effect.
 *
 * Three layers, in one entry:
 *
 * 1. **The library**, its API and behaviour held fixed by the verbatim
 *    suite in `tests/library.test.ts`: the `Rule` / `RobotGroup` /
 *    `RobotsTxt` data classes, the `RobotsTxtFromString` schema,
 *    `parse` / `encode`, and the matcher `isAllowed` / `getCrawlDelay` /
 *    `getSitemaps`.
 * 2. **The consumer side** a crawler needs: {@link evaluateRobots} (the
 *    decision with its diagnostics), {@link fetchRobots} (RFC 9309 §2.3.1's
 *    failure posture over an `HttpClient`), {@link RobotsCache} (the
 *    pluggable per-origin cache; a persistent adapter, such as Workers KV,
 *    lives in the consuming application) and
 *    {@link makeRobotsChecker} (the cached `checkRobots` decision).
 * 3. **The serving side**: {@link robotsBody}, the stage-aware `robots.txt`
 *    a site serves.
 *
 * Peers: `effect`, and `@thomasfosterau/effect-parse` for the line grammar.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Parser from "@thomasfosterau/effect-parse/Parser";
import * as ParserSchema from "@thomasfosterau/effect-parse/ParserSchema";
import * as Token from "@thomasfosterau/effect-parse/Token";
import { parseUrl } from "./internal/url.ts";
import * as Origin from "./Origin.ts";
import type * as Url from "./Url.ts";

// ── Types (Effect Data structures) ─────────────────────────────────────

/**
 * A single rule in a robots.txt file: a path pattern and whether it allows.
 *
 * @example
 * ```ts
 * import { Rule } from "@thomasfosterau/effect-ext/Robots"
 *
 * const rule = new Rule({ path: "/admin", allow: false })
 * rule.path // "/admin"
 * ```
 *
 * @since 0.1.0
 * @category models
 */
export class Rule extends Data.Class<{
  readonly path: string;
  readonly allow: boolean;
}> {}

/**
 * A group of rules for one or more user agents.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { RobotGroup, Rule } from "@thomasfosterau/effect-ext/Robots"
 *
 * const group = new RobotGroup({ userAgents: ["*"], rules: [new Rule({ path: "/admin", allow: false })], crawlDelay: Option.none() })
 * group.crawlDelay // Option.none()
 * ```
 *
 * @since 0.1.0
 * @category models
 */
export class RobotGroup extends Data.Class<{
  readonly userAgents: ReadonlyArray<string>;
  readonly rules: ReadonlyArray<Rule>;
  readonly crawlDelay: Option.Option<number>;
}> {}

/**
 * A parsed robots.txt file: its groups and its `Sitemap:` URLs.
 *
 * @example
 * ```ts
 * import { RobotsTxt } from "@thomasfosterau/effect-ext/Robots"
 *
 * const robots = new RobotsTxt({ groups: [], sitemaps: ["https://example.com/sitemap.xml"] })
 * robots.sitemaps.length // 1
 * ```
 *
 * @since 0.1.0
 * @category models
 */
export class RobotsTxt extends Data.Class<{
  readonly groups: ReadonlyArray<RobotGroup>;
  readonly sitemaps: ReadonlyArray<string>;
}> {}

// ── Schemas ────────────────────────────────────────────────────────────

/*
 * The `*Schema` names are the library's published API, held fixed by its
 * acceptance suite (the domain names are taken by the `Data.Class`
 * constructors above, and each schema's `Type` IS that class, so a
 * same-named alias would add nothing).
 */
/* oxlint-disable effect/avoid-schema-suffix, effect/require-schema-type-alias */

/**
 * Validates that a value is a {@link Rule} instance (`Schema.instanceOf`).
 *
 * @since 0.1.0
 * @category schemas
 */
export const RuleSchema = Schema.instanceOf(Rule, { identifier: "Rule" });

/**
 * Validates that a value is a {@link RobotGroup} instance (`Schema.instanceOf`).
 *
 * @since 0.1.0
 * @category schemas
 */
export const RobotGroupSchema = Schema.instanceOf(RobotGroup, { identifier: "RobotGroup" });

/**
 * Validates that a value is a {@link RobotsTxt} instance (`Schema.instanceOf`); use {@link RobotsTxtFromString} to parse text.
 *
 * @since 0.1.0
 * @category schemas
 */
export const RobotsTxtSchema = Schema.instanceOf(RobotsTxt, { identifier: "RobotsTxt" });
/* oxlint-enable effect/avoid-schema-suffix, effect/require-schema-type-alias */

/** One `field: value` line, its comment removed and both sides trimmed; `field` keeps its case. */
interface DirectiveLine {
  readonly field: string;
  readonly value: string;
}

/** A line of robots.txt: its directive, or `None` for a blank, comment-only or colon-less line. */
type Line = Option.Option<DirectiveLine>;

/** The rest of a line up to its comment or line end. */
const lineContent = Token.takeTill("#\r\n");

/** `field: value`; the field ends at the first colon, so a colon in the value is kept. */
const directive: Parser.Parser<Line> = Parser.separatedPair(
  Token.takeTill(":#\r\n"),
  Token.literal(":"),
  lineContent,
).pipe(Parser.map(([field, value]) => Option.some({ field: field.trim(), value: value.trim() })));

/**
 * One line: a directive, or else anything at all (RFC 9309 §2.2 ignores a
 * malformed line rather than rejecting the file), then an optional `#`
 * comment. A line ends at CR, LF or CRLF ({@link lineEnd}).
 */
const line: Parser.Parser<Line> = Parser.terminated(
  Parser.alt(directive, Parser.as(lineContent, Option.none())),
  Parser.opt(Parser.preceded(Token.literal("#"), Token.takeTill("\r\n"))),
);

/** Prints a line back to text; `None` is a blank line. */
const printLine: (line: Line) => string = Option.match({
  onNone: () => "",
  onSome: ({ field, value }) => (String.isEmpty(value) ? `${field}:` : `${field}: ${value}`),
});

/**
 * RFC 9309 §2.2's `EOL = %x0A / %x0D / %x0D.0A`: CRLF, a bare CR or a bare
 * LF. CRLF is tried first, so it is one line end rather than two.
 */
const lineEnd = Parser.alt(Token.literal("\r\n"), Token.literal("\r"), Token.literal("\n"));

/**
 * robots.txt as its lines, one per line end. The grammar is total (every
 * string parses), which is what keeps `parse` from throwing.
 */
const RobotsTxtLines = ParserSchema.make(Parser.separated(line, lineEnd), {
  encode: (lines) => Array.map(lines, printLine).join("\n"),
});

/** The accumulator the parser threads through the lines. */
interface ParserState {
  readonly groups: Array<RobotGroup>;
  readonly sitemaps: Array<string>;
  userAgents: Array<string>;
  rules: Array<Rule>;
  crawlDelay: Option.Option<number>;
  /** Whether a non-`User-agent` directive has been seen for the current group. */
  hasDirectives: boolean;
}

/** Closes the group being accumulated, if it has any directive. */
const finishGroup = (state: ParserState): void => {
  if (Array.isReadonlyArrayNonEmpty(state.userAgents) && state.hasDirectives) {
    state.groups.push(
      new RobotGroup({
        userAgents: state.userAgents,
        rules: state.rules,
        crawlDelay: state.crawlDelay,
      }),
    );
  }
  if (state.hasDirectives) {
    state.userAgents = [];
    state.rules = [];
    state.crawlDelay = Option.none();
    state.hasDirectives = false;
  }
};

/** Applies one directive to the parser state (RFC 9309 group rules; fields are case-insensitive). */
const applyDirective = (state: ParserState, { field: rawField, value }: DirectiveLine): void => {
  const field = rawField.toLowerCase();
  if (field === "disallow" || field === "allow") {
    // An empty pattern is still a rule line (RFC 9309 §2.2): it ends the
    // group's run of `User-agent` lines, and matches nothing.
    if (String.isNonEmpty(value))
      state.rules.push(new Rule({ path: value, allow: field === "allow" }));
    state.hasDirectives = true;
    return;
  }
  if (String.isEmpty(value)) return;
  if (field === "user-agent") {
    // A `User-agent` after any directive starts a new group.
    if (state.hasDirectives) finishGroup(state);
    state.userAgents.push(value);
    return;
  }
  if (field === "sitemap") {
    state.sitemaps.push(value);
    return;
  }
  if (field === "crawl-delay") {
    const delay = Number.parseFloat(value);
    if (!Number.isNaN(delay) && delay >= 0) {
      state.crawlDelay = Option.some(delay);
      state.hasDirectives = true;
    }
  }
};

/**
 * Groups parsed lines per RFC 9309: consecutive `User-agent:` lines share
 * one group; rules belong to the most recent group; unknown directives are
 * ignored; a group with no directive is dropped.
 */
const groupLines = (lines: ReadonlyArray<Line>): RobotsTxt => {
  const state: ParserState = {
    groups: [],
    sitemaps: [],
    userAgents: [],
    rules: [],
    crawlDelay: Option.none(),
    hasDirectives: false,
  };
  Array.forEach(Array.getSomes(lines), (parsed) => applyDirective(state, parsed));
  finishGroup(state);
  return new RobotsTxt({ groups: state.groups, sitemaps: state.sitemaps });
};

/** A canonical directive line for the encoder. */
const directiveLine = (field: string, value: string): Line => Option.some({ field, value });

/**
 * Encodes a group as its `User-agent` / rule / `Crawl-delay` lines and a
 * closing blank line. A group with neither a rule nor a delay is written
 * with an empty `Disallow:`, so it still parses back as a group of its own.
 */
const encodeGroup = (group: RobotGroup): Array<Line> => [
  ...Array.map(group.userAgents, (userAgent) => directiveLine("User-agent", userAgent)),
  ...(Array.isReadonlyArrayEmpty(group.rules) && Option.isNone(group.crawlDelay)
    ? [directiveLine("Disallow", "")]
    : Array.map(group.rules, (rule) =>
        directiveLine(rule.allow ? "Allow" : "Disallow", rule.path),
      )),
  ...Array.fromOption(
    Option.map(group.crawlDelay, (delay) => directiveLine("Crawl-delay", `${delay}`)),
  ),
  Option.none(),
];

/** Encodes a `RobotsTxt` as lines: each group, a blank line, then the sitemaps. */
const ungroupLines = (robotsTxt: RobotsTxt): Array<Line> => [
  ...Array.flatMap(robotsTxt.groups, encodeGroup),
  ...Array.map(robotsTxt.sitemaps, (sitemap) => directiveLine("Sitemap", sitemap)),
];

/**
 * The schema between robots.txt text and {@link RobotsTxt}: decoding parses
 * (RFC 9309 grouping, comments, unknown directives ignored), encoding
 * serialises. Typed as a plain `Codec` so the line layer underneath (an
 * `@thomasfosterau/effect-parse` `ParserSchema`) stays an implementation
 * detail.
 *
 * @example
 * ```ts
 * import * as Schema from "effect/Schema"
 * import { RobotsTxtFromString } from "@thomasfosterau/effect-ext/Robots"
 *
 * const robots = Schema.decodeUnknownSync(RobotsTxtFromString)("User-agent: *\nDisallow: /admin")
 * robots.groups.length // 1
 * Schema.encodeSync(RobotsTxtFromString)(robots) // "User-agent: *\nDisallow: /admin\n"
 * ```
 *
 * @since 0.1.0
 * @category schemas
 */
export const RobotsTxtFromString: Schema.Codec<RobotsTxt, string> = RobotsTxtLines.pipe(
  Schema.decodeTo(
    RobotsTxtSchema,
    SchemaTransformation.transform({ decode: groupLines, encode: ungroupLines }),
  ),
);

/**
 * The decoded side of {@link RobotsTxtFromString}: a {@link RobotsTxt}.
 *
 * @since 0.1.0
 * @category schemas
 */
export type RobotsTxtFromString = typeof RobotsTxtFromString.Type;

/**
 * Parses robots.txt content into a {@link RobotsTxt} (synchronous).
 *
 * @example
 * ```ts
 * import { parse } from "@thomasfosterau/effect-ext/Robots"
 *
 * const robots = parse("User-agent: *\nDisallow: /admin\nAllow: /admin/public\n\nSitemap: https://example.com/sitemap.xml")
 * robots.groups[0]?.rules.length // 2
 * robots.sitemaps // ["https://example.com/sitemap.xml"]
 * ```
 *
 * @since 0.1.0
 * @category parsing
 */
export const parse = (content: string): RobotsTxt =>
  Schema.decodeSync(RobotsTxtFromString)(content);

/**
 * Encodes a {@link RobotsTxt} back to robots.txt text (synchronous).
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { encode, RobotGroup, RobotsTxt, Rule } from "@thomasfosterau/effect-ext/Robots"
 *
 * encode(new RobotsTxt({
 *   groups: [new RobotGroup({ userAgents: ["*"], rules: [new Rule({ path: "/admin", allow: false })], crawlDelay: Option.none() })],
 *   sitemaps: ["https://example.com/sitemap.xml"],
 * }))
 * // "User-agent: *\nDisallow: /admin\n\nSitemap: https://example.com/sitemap.xml"
 * ```
 *
 * @since 0.1.0
 * @category parsing
 */
export const encode = (robotsTxt: RobotsTxt): string =>
  Schema.encodeSync(RobotsTxtFromString)(robotsTxt);

// ── Matching ───────────────────────────────────────────────────────────

/**
 * A rule path compiled for matching: the literal text before the first
 * `*`, the literal runs between wildcards (runs of `*` collapsed), the text
 * after the last `*` (`None` without one), and whether a trailing `$`
 * anchors the end.
 */
interface PathPattern {
  /** The normalised pattern's length, which ranks rules (longest match wins). */
  readonly length: number;
  readonly prefix: string;
  readonly middle: ReadonlyArray<string>;
  readonly suffix: Option.Option<string>;
  readonly anchored: boolean;
}

/** RFC 3986 §2.3's unreserved characters, which a percent-encoding never needs. */
const isUnreserved = (code: number): boolean =>
  (code >= 0x30 && code <= 0x39) ||
  (code >= 0x41 && code <= 0x5a) ||
  (code >= 0x61 && code <= 0x7a) ||
  code === 0x2d ||
  code === 0x2e ||
  code === 0x5f ||
  code === 0x7e;

const utf8 = new TextEncoder();

/** `%XX` with upper-case hex. */
const percentByte = (byte: number): string =>
  `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * A path or rule pattern in the one form RFC 9309 §2.2.2 compares: non-ASCII
 * characters percent-encoded as UTF-8, percent-encoded unreserved characters
 * decoded, and every remaining escape in upper-case hex. `*` and `$` are
 * ASCII and kept, so an escaped `%2A` stays a literal rather than becoming a
 * wildcard.
 */
const normalizeEncoding = (value: string): string =>
  /[%\u0080-\uffff]/.test(value)
    ? value.replace(/%[0-9A-Fa-f]{2}|[\u0080-\uffff]+/g, (match: string) => {
        if (!match.startsWith("%")) {
          return Array.map(Array.fromIterable(utf8.encode(match)), percentByte).join("");
        }
        const byte = Number.parseInt(match.slice(1), 16);
        return isUnreserved(byte) ? globalThis.String.fromCharCode(byte) : percentByte(byte);
      })
    : value;

const compilePattern = (rawPath: string): PathPattern => {
  const rulePath = normalizeEncoding(rawPath);
  const length = rulePath.length;
  const anchored = rulePath.endsWith("$");
  const segments = (anchored ? rulePath.slice(0, -1) : rulePath).split("*");
  const prefix = segments[0] ?? "";
  if (segments.length === 1) return { length, prefix, middle: [], suffix: Option.none(), anchored };
  return {
    length,
    prefix,
    middle: Array.filter(segments.slice(1, -1), String.isNonEmpty),
    suffix: Option.some(segments.at(-1) ?? ""),
    anchored,
  };
};

// oxlint-disable-next-line effect/avoid-native-object-helpers -- an identity-keyed memo that must not keep its rules alive; no Effect structure is weak.
const compiled = new WeakMap<Rule, PathPattern>();

/** The rule's compiled pattern, built once per `Rule` instance. */
const patternOf = (rule: Rule): PathPattern => {
  const cached = compiled.get(rule);
  if (cached !== undefined) return cached;
  const pattern = compilePattern(rule.path);
  compiled.set(rule, pattern);
  return pattern;
};

/**
 * Whether a rule path matches a URL path: `*` matches any sequence, a
 * trailing `$` anchors the end (RFC 9309 §2.2.3). An empty path and `/`
 * match everything.
 *
 * No regular expression: the literal runs are found left to right, each at
 * its earliest position after the last, which finds a match whenever one
 * exists. The work is bounded by the URL length times the pattern length,
 * however many wildcards a hostile robots.txt writes, where a backtracking
 * `.*` regex grows with the URL length to the power of the wildcard count.
 */
const matchesPath = (rule: Rule, urlPath: string): boolean => {
  if (rule.path === "" || rule.path === "/") return true;
  const { prefix, middle, suffix, anchored } = patternOf(rule);
  if (!urlPath.startsWith(prefix)) return false;
  if (Option.isNone(suffix)) return anchored ? urlPath.length === prefix.length : true;
  const end = Array.reduce(middle, Option.some(prefix.length), (position, literal) =>
    Option.flatMap(position, (from) => {
      const found = urlPath.indexOf(literal, from);
      return found === -1 ? Option.none() : Option.some(found + literal.length);
    }),
  );
  if (Option.isNone(end)) return false;
  const last = suffix.value;
  return anchored
    ? urlPath.length - last.length >= end.value && urlPath.endsWith(last)
    : urlPath.indexOf(last, end.value) !== -1;
};

/**
 * The product token of a `User-agent:` value or a crawler's name: its
 * leading run of letters, `_` and `-` (RFC 9309 §2.2.1's token alphabet),
 * lower-cased. A version or comment after it (`ExampleBot/1.0 (+https://…)`)
 * is not part of the token, so `User-agent: ExampleBot/1.0` binds the
 * `ExampleBot` crawler and a crawler that passes its versioned name still
 * finds its `User-agent: ExampleBot` group (as Google's parser reads both).
 */
const productToken = (value: string): string =>
  (/^[A-Za-z_-]*/.exec(value.trim())?.[0] ?? "").toLowerCase();

/**
 * A group's claim on a crawler's product token (RFC 9309 §2.2.1): `1` when
 * one of its product tokens equals the crawler's (case-insensitive, the
 * whole token: `Google` does not bind `googlebot`), `0` for the `*`
 * wildcard, `-1` for no match. A line whose value has no product token
 * matches nothing.
 */
const groupSpecificity = (group: RobotGroup, crawlerToken: string): number =>
  Array.reduce(group.userAgents, -1, (specificity, userAgent) => {
    if (userAgent.trim() === "*") return Math.max(specificity, 0);
    const pattern = productToken(userAgent);
    return pattern !== "" && pattern === crawlerToken ? 1 : specificity;
  });

/** The groups that tie for a crawler so far, and how specifically they match it. */
interface Matching {
  readonly groups: ReadonlyArray<RobotGroup>;
  readonly specificity: number;
}

const matchingNone: Matching = { groups: [], specificity: -1 };

/**
 * The group that applies to a crawler: every group naming its product token,
 * else every `*` group, combined into one (RFC 9309 §2.2.1: "the matching
 * groups' rules MUST be combined"). The combined group's crawl delay is the
 * first one declared. `None` when no group matches.
 */
const findMatchingGroup = (robotsTxt: RobotsTxt, userAgent: string): Option.Option<RobotGroup> => {
  const crawlerToken = productToken(userAgent);
  const { groups } = Array.reduce(robotsTxt.groups, matchingNone, (best, group) => {
    const specificity = groupSpecificity(group, crawlerToken);
    if (specificity < 0 || specificity < best.specificity) return best;
    return specificity > best.specificity
      ? { groups: [group], specificity }
      : { groups: [...best.groups, group], specificity };
  });
  if (!Array.isReadonlyArrayNonEmpty(groups)) return Option.none();
  if (groups.length === 1) return Option.some(groups[0]);
  return Option.some(
    new RobotGroup({
      userAgents: Array.flatMap(groups, (group) => group.userAgents),
      rules: Array.flatMap(groups, (group) => group.rules),
      crawlDelay: Array.findFirst(groups, (group) => group.crawlDelay),
    }),
  );
};

/** True when `rule` takes precedence over `incumbent` for the same path. */
const outranks = (rule: Rule, incumbent: Option.Option<Rule>): boolean => {
  if (Option.isNone(incumbent)) return true;
  const length = patternOf(rule).length;
  const incumbentLength = patternOf(incumbent.value).length;
  return (
    length > incumbentLength || (length === incumbentLength && rule.allow && !incumbent.value.allow)
  );
};

/**
 * The winning rule for `path`: longest match wins, Allow wins ties (RFC
 * 9309 §2.2.2). The path and the patterns are compared percent-encoded the
 * same way ({@link normalizeEncoding}).
 */
const findMostSpecificRule = (rules: ReadonlyArray<Rule>, rawPath: string): Option.Option<Rule> => {
  const path = normalizeEncoding(rawPath);
  return Array.reduce(rules, Option.none<Rule>(), (best, rule) =>
    matchesPath(rule, path) && outranks(rule, best) ? Option.some(rule) : best,
  );
};

/** The path without query or fragment, made absolute. */
const normalizePath = (path: string): string => {
  const bare = path.split("?")[0]?.split("#")[0] ?? "";
  return bare.startsWith("/") ? bare : `/${bare}`;
};

/**
 * Whether `userAgent` may access `urlPath` under the rules: the most
 * specific matching group, then its longest matching rule, Allow winning
 * ties; no matching group or rule means allowed. The query string and
 * fragment are stripped before matching (the library's documented
 * behaviour; {@link evaluateRobots} matches the query too, as RFC 9309
 * §2.2.2 does).
 *
 * @example
 * ```ts
 * import { isAllowed, parse } from "@thomasfosterau/effect-ext/Robots"
 *
 * const robots = parse("User-agent: *\nDisallow: /admin\nAllow: /admin/public")
 * isAllowed(robots, "MyBot", "/admin") // false
 * isAllowed(robots, "MyBot", "/admin/public") // true
 * isAllowed(robots, "MyBot", "/public") // true
 * ```
 *
 * @since 0.1.0
 * @category matching
 */
export const isAllowed = (robotsTxt: RobotsTxt, userAgent: string, urlPath: string): boolean => {
  const group = findMatchingGroup(robotsTxt, userAgent);
  if (Option.isNone(group)) return true;
  const rule = findMostSpecificRule(group.value.rules, normalizePath(urlPath));
  return Option.isNone(rule) ? true : rule.value.allow;
};

/**
 * The crawl delay (seconds) for `userAgent`, from its matching group.
 *
 * @example
 * ```ts
 * import { getCrawlDelay, parse } from "@thomasfosterau/effect-ext/Robots"
 *
 * const robots = parse("User-agent: Googlebot\nCrawl-delay: 5\nDisallow: /x\n\nUser-agent: *\nCrawl-delay: 10\nDisallow: /y")
 * getCrawlDelay(robots, "Googlebot") // Option.some(5)
 * getCrawlDelay(robots, "OtherBot") // Option.some(10)
 * ```
 *
 * @since 0.1.0
 * @category matching
 */
export const getCrawlDelay = (robotsTxt: RobotsTxt, userAgent: string): Option.Option<number> =>
  Option.flatMap(findMatchingGroup(robotsTxt, userAgent), (group) => group.crawlDelay);

/**
 * Every `Sitemap:` URL in the file.
 *
 * @example
 * ```ts
 * import { getSitemaps, parse } from "@thomasfosterau/effect-ext/Robots"
 *
 * getSitemaps(parse("Sitemap: https://example.com/sitemap.xml")) // ["https://example.com/sitemap.xml"]
 * ```
 *
 * @since 0.1.0
 * @category matching
 */
export const getSitemaps = (robotsTxt: RobotsTxt): ReadonlyArray<string> => robotsTxt.sitemaps;

// ── Evaluation (the crawlers' decision) ────────────────────────────────

/**
 * Upper bound applied to `Crawl-delay` so a hostile value cannot stall a
 * batch.
 *
 * @since 0.1.0
 * @category constants
 */
export const MAX_CRAWL_DELAY_SECONDS = 30;

/**
 * The result of evaluating robots.txt rules for one URL.
 *
 * @since 0.1.0
 * @category models
 */
export interface RobotsEvaluation {
  readonly allowed: boolean;
  /** The matched rule's path pattern (diagnostics), if any rule matched. */
  readonly matchedPattern: Option.Option<string>;
  /** The selected group's crawl delay, capped; `None` when it declares none. */
  readonly crawlDelaySeconds: Option.Option<number>;
}

/**
 * Options for {@link evaluateRobots}.
 *
 * @since 0.1.0
 * @category models
 */
export interface EvaluateOptions {
  /** The cap on a reported `Crawl-delay`. Defaults to {@link MAX_CRAWL_DELAY_SECONDS}. */
  readonly maxCrawlDelaySeconds?: number;
}

/**
 * Evaluates a parsed robots.txt for a user-agent token and a path — the
 * crawlers' decision, with its diagnostics. Group selection: every group
 * naming the crawler's product token, else every `*` group, combined; none
 * means allowed. Rule precedence: longest matching pattern wins, Allow wins ties.
 * Unlike {@link isAllowed}, the path is matched as given, query included
 * (RFC 9309 §2.2.2), and only a fragment is stripped. The crawl delay is
 * capped and a non-positive one is dropped.
 *
 * @example
 * ```ts
 * import * as Option from "effect/Option"
 * import { evaluateRobots, parse } from "@thomasfosterau/effect-ext/Robots"
 *
 * const robots = parse("User-agent: *\nCrawl-delay: 3600\nDisallow: /private/\nAllow: /private/public/")
 * evaluateRobots(robots, "mybot", "/private/secret")
 * // { allowed: false, matchedPattern: Option.some("/private/"), crawlDelaySeconds: Option.some(30) }
 * evaluateRobots(robots, "mybot", "/private/public/page").allowed // true
 * ```
 *
 * @since 0.1.0
 * @category evaluation
 */
export const evaluateRobots = (
  robotsTxt: RobotsTxt,
  userAgentToken: string,
  path: string,
  options: EvaluateOptions = {},
): RobotsEvaluation => {
  const group = findMatchingGroup(robotsTxt, userAgentToken);
  if (Option.isNone(group)) {
    return { allowed: true, matchedPattern: Option.none(), crawlDelaySeconds: Option.none() };
  }
  const cap = options.maxCrawlDelaySeconds ?? MAX_CRAWL_DELAY_SECONDS;
  const rule = findMostSpecificRule(group.value.rules, path.split("#")[0] ?? "");
  return {
    allowed: Option.isNone(rule) ? true : rule.value.allow,
    matchedPattern: Option.map(rule, (matched) => matched.path),
    crawlDelaySeconds: Option.filter(group.value.crawlDelay, (delay) => delay > 0).pipe(
      Option.map((delay) => Math.min(delay, cap)),
    ),
  };
};

// ── The fetch, the cache and the checker ───────────────────────────────

/**
 * robots.txt responses are capped at this many bytes (RFC 9309 §2.5).
 *
 * @since 0.1.0
 * @category constants
 */
export const MAX_ROBOTS_BYTES = 500 * 1024;

/**
 * Per-origin cache TTL for a fetched body or a 4xx (24 hours): a directive
 * change is honoured within a day.
 *
 * @since 0.1.0
 * @category constants
 */
export const ROBOTS_CACHE_TTL_SECONDS = 24 * 60 * 60;

/**
 * Cache TTL for an unavailable robots.txt (one hour), so a misbehaving
 * origin is not probed on every capture.
 *
 * @since 0.1.0
 * @category constants
 */
export const ROBOTS_UNAVAILABLE_TTL_SECONDS = 60 * 60;

/**
 * The cache value for a robots.txt that could not be read (5xx, transport
 * failure, timeout). The leading character is a deliberate literal NUL
 * byte — it can never collide with a real body. Written as the `\0` escape
 * rather than an embedded raw NUL byte: same runtime string, but a raw NUL
 * in the source makes tools that binary-sniff stop treating the file as
 * text. Changing the value orphans entries already in a persistent cache.
 *
 * @since 0.1.0
 * @category constants
 */
export const ROBOTS_UNAVAILABLE_SENTINEL = "\0__robots_unavailable__";

/**
 * What {@link fetchRobots} returns when the request never reached the
 * origin because the caller's own client refused it (an SSRF guard, or a
 * DNS lookup inside that guard that failed), as identified by
 * {@link FetchRobotsOptions.isRefusal}. Unlike
 * {@link ROBOTS_UNAVAILABLE_SENTINEL} it says nothing about the origin, so
 * {@link makeRobotsChecker} disallows the one check and never caches it.
 * Like that sentinel, it starts with a NUL byte so it can never collide
 * with a real body.
 *
 * @since 0.2.0
 * @category constants
 */
export const ROBOTS_REFUSED_SENTINEL = "\0__robots_refused__";

/**
 * The cache value for an origin with no restrictions (a 4xx, 404 included).
 *
 * @since 0.1.0
 * @category constants
 */
export const ROBOTS_NO_RESTRICTIONS = "";

/**
 * The pluggable per-origin cache the checker reads through. Both methods
 * are infallible by contract: a cache that can fail degrades to a miss / a
 * dropped write inside its adapter. A persistent adapter, such as Workers
 * KV, lives in the consuming application.
 *
 * @since 0.1.0
 * @category models
 */
export interface RobotsCache<R = never> {
  /** The cached value for an origin (`https://host`), or `None`. */
  readonly get: (origin: Origin.Origin) => Effect.Effect<Option.Option<string>, never, R>;
  /** Stores the value with a TTL in seconds. */
  readonly put: (
    origin: Origin.Origin,
    value: string,
    ttlSeconds: number,
  ) => Effect.Effect<void, never, R>;
}

/**
 * A cache that stores nothing: every check fetches. The default cache of
 * {@link makeRobotsChecker}.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 * import { noRobotsCache } from "@thomasfosterau/effect-ext/Robots"
 *
 * const origin = Origin.make("https://example.com")
 * await Effect.runPromise(noRobotsCache.put(origin, "User-agent: *", 60))
 * Option.isNone(await Effect.runPromise(noRobotsCache.get(origin))) // true
 * ```
 *
 * @since 0.1.0
 * @category caches
 */
export const noRobotsCache: RobotsCache = {
  get: () => Effect.succeedNone,
  put: () => Effect.void,
};

/**
 * An in-memory cache (a `Map`), for tests and single-process crawlers. TTLs
 * are recorded, not enforced.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 * import { memoryRobotsCache } from "@thomasfosterau/effect-ext/Robots"
 *
 * const cache = memoryRobotsCache()
 * await Effect.runPromise(cache.put(Origin.make("https://example.com"), "User-agent: *\nDisallow: /", 60))
 * cache.entries.get("https://example.com")?.ttlSeconds // 60
 * ```
 *
 * @since 0.1.0
 * @category caches
 */
export const memoryRobotsCache = (): RobotsCache & {
  readonly entries: Map<string, { readonly value: string; readonly ttlSeconds: number }>;
} => {
  // oxlint-disable-next-line effect/avoid-native-object-helpers -- a mutable in-memory store a test inspects by key; structural equality buys nothing here.
  const entries = new Map<string, { readonly value: string; readonly ttlSeconds: number }>();
  return {
    entries,
    get: (origin) =>
      Effect.sync(() =>
        Option.map(Option.fromNullishOr(entries.get(origin)), (entry) => entry.value),
      ),
    put: (origin, value, ttlSeconds) =>
      Effect.sync(() => {
        entries.set(origin, { value, ttlSeconds });
      }),
  };
};

/**
 * Options for {@link fetchRobots} / {@link makeRobotsChecker}.
 *
 * @since 0.1.0
 * @category models
 */
export interface FetchRobotsOptions {
  /** The full `User-Agent` header sent with the request. */
  readonly userAgent: string;
  /** Wall-clock bound on the request. Defaults to 10 seconds. */
  readonly timeout?: Duration.Input;
  /** The body cap. Defaults to {@link MAX_ROBOTS_BYTES}. */
  readonly maxBytes?: number;
  /**
   * Whether a failed request was refused by the caller's own client (an
   * SSRF guard, or a DNS failure inside it) rather than by the origin or
   * the network. A refusal yields {@link ROBOTS_REFUSED_SENTINEL}, which
   * {@link makeRobotsChecker} does not cache; every other failure stays
   * {@link ROBOTS_UNAVAILABLE_SENTINEL}. Defaults to treating no failure as
   * a refusal, which is the behaviour without this option.
   */
  readonly isRefusal?: (error: HttpClientError.HttpClientError) => boolean;
}

type FetchOptions<E> = Omit<FetchRobotsOptions, "isRefusal"> & {
  readonly isRefusal?: (error: E | HttpClientError.HttpClientError) => boolean;
};

/** One body chunk cut to the bytes still under the cap, and whether the cap is reached. */
interface CappedChunk {
  readonly bytes: Uint8Array;
  readonly full: boolean;
}

/**
 * Reads at most `maxBytes` of a body as UTF-8 text, cancelling the rest of
 * the stream once the cap is reached: a body over the cap is truncated, not
 * refused (RFC 9309 §2.5), and never held in memory whole.
 */
const readCapped = (
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
): Effect.Effect<string, HttpClientError.HttpClientError> =>
  response.stream.pipe(
    Stream.mapAccum(
      () => 0,
      (seen: number, chunk: Uint8Array): readonly [number, ReadonlyArray<CappedChunk>] => {
        const bytes = chunk.subarray(0, Math.max(0, maxBytes - seen));
        const total = seen + bytes.byteLength;
        return [total, [{ bytes, full: total >= maxBytes }]];
      },
    ),
    Stream.takeUntil((chunk) => chunk.full),
    Stream.map((chunk) => chunk.bytes),
    Stream.decodeText,
    Stream.mkString,
    Effect.catchIf(
      (error) => error.reason._tag === "EmptyBodyError",
      () => Effect.succeed(""),
    ),
  );

/**
 * Fetches `<origin>/robots.txt` through the `HttpClient` in context and
 * folds the outcome into the cache value with RFC 9309 §2.3.1's posture: a
 * 2xx body (its first `maxBytes` bytes; the rest is never read), {@link ROBOTS_NO_RESTRICTIONS} for a 4xx (404
 * included), and {@link ROBOTS_UNAVAILABLE_SENTINEL} for a 5xx, a transport
 * failure, a timeout or a body that cannot be read — the crawler must
 * assume it is not permitted until it can read the rules. A failure the
 * `isRefusal` option identifies as the caller's own client refusing the
 * request yields {@link ROBOTS_REFUSED_SENTINEL} instead. Never fails.
 *
 * Redirect policy is the client's: provide one whose redirects are
 * revalidated against the SSRF block list (`@thomasfosterau/effect-ext/Net`).
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { Origin } from "@thomasfosterau/effect-ext/Origin"
 * import { fetchRobots, ROBOTS_NO_RESTRICTIONS } from "@thomasfosterau/effect-ext/Robots"
 *
 * const notFound = HttpClient.make((request) =>
 *   Effect.succeed(HttpClientResponse.fromWeb(request, new Response("nope", { status: 404 }))),
 * )
 * await Effect.runPromise(
 *   fetchRobots(Origin.make("https://example.com"), { userAgent: "mybot/1.0" }).pipe(
 *     Effect.provideService(HttpClient.HttpClient, notFound),
 *   ),
 * ) === ROBOTS_NO_RESTRICTIONS // true
 * ```
 *
 * @since 0.1.0
 * @category fetching
 */
export const fetchRobots = (
  origin: Origin.Origin,
  options: FetchRobotsOptions,
): Effect.Effect<string, never, HttpClient.HttpClient> =>
  Effect.flatMap(HttpClient.HttpClient, (client) => fetchRobotsWithClient(client, origin, options));

const fetchRobotsWithClient = <E, R>(
  client: HttpClient.HttpClient.With<E, R>,
  origin: Origin.Origin,
  options: FetchOptions<E>,
): Effect.Effect<string, never, R> =>
  Effect.gen(function* () {
    const response = yield* client.get(`${origin}/robots.txt`, {
      headers: { "user-agent": options.userAgent, accept: "text/plain,*/*;q=0.5" },
    });
    if (response.status >= 200 && response.status < 300) {
      return yield* readCapped(response, options.maxBytes ?? MAX_ROBOTS_BYTES);
    }

    return response.status >= 500 ? ROBOTS_UNAVAILABLE_SENTINEL : ROBOTS_NO_RESTRICTIONS;
  }).pipe(
    // The caller's client refused the request: the origin was never asked.
    Effect.catchIf(
      (error) => options.isRefusal?.(error) === true,
      () => Effect.succeed(ROBOTS_REFUSED_SENTINEL),
    ),
    Effect.timeout(options.timeout ?? Duration.seconds(10)),
    // Transport failure, timeout, a redirect the client refused, an
    // unreadable body: the same posture as a 5xx.
    Effect.orElseSucceed(() => ROBOTS_UNAVAILABLE_SENTINEL),
  );

/**
 * The decision {@link makeRobotsChecker}'s `checkRobots` returns.
 *
 * @since 0.1.0
 * @category models
 */
export type RobotsDecision =
  | { readonly allowed: true; readonly crawlDelaySeconds: Option.Option<number> }
  | { readonly allowed: false; readonly reason: string };

/**
 * What one crawler's checker is built from.
 *
 * @since 0.1.0
 * @category models
 */
export interface RobotsCheckerOptions<R = never> extends FetchRobotsOptions, EvaluateOptions {
  /** The product token matched against `User-agent:` lines. */
  readonly userAgentToken: string;
  /** The per-origin cache. Defaults to {@link noRobotsCache}. */
  readonly cache?: RobotsCache<R>;
  /** TTL for a body or a 4xx. Defaults to {@link ROBOTS_CACHE_TTL_SECONDS}. */
  readonly cacheTtlSeconds?: number;
  /** TTL for an unavailable outcome. Defaults to {@link ROBOTS_UNAVAILABLE_TTL_SECONDS}. */
  readonly unavailableTtlSeconds?: number;
  /**
   * Whether the query string takes part in matching. Defaults to `true`
   * (`pathname + search`, as RFC 9309 §2.2.2 matches); `false` matches the
   * pathname alone.
   */
  readonly matchQuery?: boolean;
  /**
   * How many parsed robots.txt bodies the checker keeps, least recently used
   * first out. Defaults to {@link PARSED_ROBOTS_CACHE_SIZE}.
   */
  readonly parsedCacheSize?: number;
}

type CheckerOptions<E, R> = Omit<RobotsCheckerOptions<R>, "isRefusal"> & {
  readonly isRefusal?: (error: E | HttpClientError.HttpClientError) => boolean;
};

/**
 * The default {@link RobotsCheckerOptions.parsedCacheSize}: enough for a
 * broad crawl rotating among many origins to parse each body once.
 *
 * @since 0.11.0
 * @category constants
 */
export const PARSED_ROBOTS_CACHE_SIZE = 1024;

/**
 * The reason a disallowed decision carries for a URL that does not parse.
 *
 * @since 0.11.0
 * @category constants
 */
export const ROBOTS_INVALID_URL_REASON = "invalid URL";

/**
 * The reason a disallowed decision carries for an unavailable robots.txt.
 *
 * @since 0.1.0
 * @category constants
 */
export const ROBOTS_UNAVAILABLE_REASON =
  "robots.txt unavailable (server error) — treating as disallow";

/**
 * The reason a disallowed decision carries when the caller's own client
 * refused the robots.txt request ({@link ROBOTS_REFUSED_SENTINEL}).
 *
 * @since 0.2.0
 * @category constants
 */
export const ROBOTS_REFUSED_REASON =
  "robots.txt request refused by the client — treating as disallow, not cached";

/**
 * Builds a crawler's `checkRobots`: whether it may fetch `url` under the
 * origin's robots.txt, reading the origin's body through the cache and
 * fetching on a miss ({@link fetchRobots}), then {@link evaluateRobots}
 * for the crawler's token. Never fails — robots problems, and a URL that
 * does not parse ({@link ROBOTS_INVALID_URL_REASON}), surface as
 * `allowed: false` decisions, and cache problems are the adapter's to
 * degrade. The fetch outcome is cached with the TTL its posture warrants
 * (unavailability shorter), and a failed cache write is not a failed
 * decision. A refusal by the caller's own client
 * ({@link FetchRobotsOptions.isRefusal}) disallows that check and is never
 * cached, so the next check asks again.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as HttpClient from "effect/http/HttpClient"
 * import * as HttpClientResponse from "effect/http/HttpClientResponse"
 * import { makeRobotsChecker, memoryRobotsCache } from "@thomasfosterau/effect-ext/Robots"
 *
 * const site = HttpClient.make((request) =>
 *   Effect.succeed(HttpClientResponse.fromWeb(request, new Response("User-agent: *\nDisallow: /secret/", { status: 200 }))),
 * )
 * const checkRobots = makeRobotsChecker({
 *   userAgent: "mybot/1.0 (+https://example.com)",
 *   userAgentToken: "mybot",
 *   cache: memoryRobotsCache(),
 * })
 * const decision = await Effect.runPromise(
 *   checkRobots("https://origin.example/secret/x").pipe(Effect.provideService(HttpClient.HttpClient, site)),
 * )
 * decision // { allowed: false, reason: "disallowed by robots.txt rule '/secret/'" }
 * ```
 *
 * @since 0.1.0
 * @category checking
 */
export const makeRobotsChecker = <R = never>(
  options: RobotsCheckerOptions<R>,
): ((url: string) => Effect.Effect<RobotsDecision, never, HttpClient.HttpClient | R>) =>
  makeChecker<HttpClientError.HttpClientError, R, HttpClient.HttpClient>(
    options,
    (origin, fetchOptions) =>
      Effect.flatMap(HttpClient.HttpClient, (client) =>
        fetchRobotsWithClient(client, origin, fetchOptions),
      ),
  );

const makeChecker = <E, RCache, RClient>(
  options: CheckerOptions<E, RCache>,
  fetchOrigin: (
    origin: Origin.Origin,
    options: FetchOptions<E>,
  ) => Effect.Effect<string, never, RClient>,
): ((url: string) => Effect.Effect<RobotsDecision, never, RCache | RClient>) => {
  const cache: RobotsCache<RCache> = options.cache ?? noRobotsCache;
  const loadRobots = (origin: Origin.Origin): Effect.Effect<string, never, RCache | RClient> =>
    Effect.gen(function* () {
      const cached = yield* cache.get(origin);
      if (Option.isSome(cached)) return cached.value;
      const fetched = yield* fetchOrigin(origin, options);
      if (fetched === ROBOTS_REFUSED_SENTINEL) return fetched;
      const ttl =
        fetched === ROBOTS_UNAVAILABLE_SENTINEL
          ? (options.unavailableTtlSeconds ?? ROBOTS_UNAVAILABLE_TTL_SECONDS)
          : (options.cacheTtlSeconds ?? ROBOTS_CACHE_TTL_SECONDS);
      yield* cache.put(origin, fetched, ttl);

      return fetched;
    });

  // Concurrent checks on one origin share one load: the first runs it in a
  // detached fiber (so interrupting that caller strands no one), the rest
  // wait for its result. The entry goes once the load ends, so a refusal,
  // which is never cached, is asked again by the next check.
  const inFlight = MutableHashMap.empty<string, Deferred.Deferred<string>>();
  const loadShared = (origin: Origin.Origin): Effect.Effect<string, never, RCache | RClient> =>
    Effect.suspend(() => {
      const existing = MutableHashMap.get(inFlight, origin);
      if (Option.isSome(existing)) return Deferred.await(existing.value);
      const deferred = Deferred.makeUnsafe<string>();
      MutableHashMap.set(inFlight, origin, deferred);
      return loadRobots(origin).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => MutableHashMap.remove(inFlight, origin)).pipe(
            Effect.andThen(Deferred.done(deferred, exit)),
          ),
        ),
        Effect.forkDetach,
        Effect.andThen(Deferred.await(deferred)),
      );
    });

  // Each body is parsed once, and its rules compiled once, rather than on
  // every check of a URL on its origin; the least recently used goes first.
  const capacity = Math.max(1, options.parsedCacheSize ?? PARSED_ROBOTS_CACHE_SIZE);
  // oxlint-disable-next-line effect/avoid-native-object-helpers -- an LRU needs insertion order and delete-and-reinsert, which a native Map gives.
  const parsedBodies = new Map<string, RobotsTxt>();
  const parseOnce = (body: string): RobotsTxt => {
    const hit = parsedBodies.get(body);
    if (hit !== undefined) {
      parsedBodies.delete(body);
      parsedBodies.set(body, hit);
      return hit;
    }
    if (parsedBodies.size >= capacity) {
      const oldest = parsedBodies.keys().next();
      if (oldest.done !== true) parsedBodies.delete(oldest.value);
    }
    const robots = parse(body);
    parsedBodies.set(body, robots);
    return robots;
  };

  const decide = (
    parsed: URL,
    origin: Origin.Origin,
  ): Effect.Effect<RobotsDecision, never, RCache | RClient> =>
    Effect.gen(function* () {
      const body = yield* loadShared(origin);

      if (body === ROBOTS_UNAVAILABLE_SENTINEL) {
        return { allowed: false, reason: ROBOTS_UNAVAILABLE_REASON } as const;
      }
      if (body === ROBOTS_REFUSED_SENTINEL) {
        return { allowed: false, reason: ROBOTS_REFUSED_REASON } as const;
      }
      if (body === ROBOTS_NO_RESTRICTIONS) {
        return { allowed: true, crawlDelaySeconds: Option.none() } as const;
      }
      const path = options.matchQuery === false ? parsed.pathname : parsed.pathname + parsed.search;
      const evaluation = evaluateRobots(parseOnce(body), options.userAgentToken, path, options);
      if (!evaluation.allowed) {
        return {
          allowed: false,
          reason: `disallowed by robots.txt rule '${Option.getOrElse(evaluation.matchedPattern, () => "")}'`,
        } as const;
      }
      return { allowed: true, crawlDelaySeconds: evaluation.crawlDelaySeconds } as const;
    });

  return (url) =>
    Option.match(Option.all([parseUrl(url), Origin.of(url)]), {
      onNone: () => Effect.succeed({ allowed: false, reason: ROBOTS_INVALID_URL_REASON } as const),
      onSome: ([parsed, origin]) => decide(parsed, origin),
    });
};

/** @internal */
export const makeRobotsCheckerWithClient = <E, RCache, RClient>(
  client: HttpClient.HttpClient.With<E, RClient>,
  options: CheckerOptions<E, RCache>,
): ((url: string) => Effect.Effect<RobotsDecision, never, RCache | RClient>) =>
  makeChecker(options, (origin, fetchOptions) =>
    fetchRobotsWithClient(client, origin, fetchOptions),
  );

// ── The served robots.txt ──────────────────────────────────────────────

/**
 * What a site's production `robots.txt` says.
 *
 * @since 0.1.0
 * @category models
 */
export interface RobotsPolicy {
  /**
   * Non-content URL spaces kept out of the crawl to preserve budget. A `*`
   * wildcard matches across path segments (RFC 9309 §2.2.3), so `/*\/edit`
   * covers `/posts/<uuid>/edit`.
   */
  readonly disallow: ReadonlyArray<string>;
  /** The absolute, production-canonical sitemap URL. */
  readonly sitemapUrl: Url.HttpUrl;
  /** Comment lines emitted first, without the `# ` prefix. */
  readonly comments?: ReadonlyArray<string>;
}

/**
 * The non-production body: a full disallow, no sitemap (ROBOTS-005), so a
 * `dev-<branch>` / `ci-<run>` / PR-preview deployment is never crawled.
 *
 * @since 0.1.0
 * @category serving
 */
export const NON_PRODUCTION_BODY = ["User-agent: *", "Disallow: /", ""].join("\n");

/**
 * The production body: open to all crawlers (`User-agent: *`, AI crawlers
 * included), the hygiene disallows, then the absolute sitemap URL
 * (ROBOTS-002 … -004).
 *
 * @example
 * ```ts
 * import { productionBody } from "@thomasfosterau/effect-ext/Robots"
 * import { HttpUrl } from "@thomasfosterau/effect-ext/Url"
 *
 * productionBody({ disallow: ["/login", "/*\/edit"], sitemapUrl: HttpUrl.make("https://example.com/sitemap.xml"), comments: ["All crawlers welcome."] })
 * // "# All crawlers welcome.\nUser-agent: *\nDisallow: /login\nDisallow: /*\/edit\n\nSitemap: https://example.com/sitemap.xml\n"
 * ```
 *
 * @since 0.1.0
 * @category serving
 */
export const productionBody = (policy: RobotsPolicy): string =>
  [
    ...Array.map(policy.comments ?? [], (comment) => `# ${comment}`),
    encode(
      new RobotsTxt({
        groups: [
          new RobotGroup({
            userAgents: ["*"],
            rules: Array.map(policy.disallow, (path) => new Rule({ path, allow: false })),
            crawlDelay: Option.none(),
          }),
        ],
        sitemaps: [policy.sitemapUrl],
      }),
    ),
    "",
  ].join("\n");

/**
 * The `robots.txt` body for a stage: the production policy when
 * `production`, else {@link NON_PRODUCTION_BODY} (ROBOTS-005). Pure, so the
 * stage branch is unit-testable without a runtime; the caller decides the
 * stage (`PUBLIC_STAGE === "production"`, say) and builds the sitemap URL
 * from the canonical base, never the request origin.
 *
 * @example
 * ```ts
 * import { NON_PRODUCTION_BODY, robotsBody } from "@thomasfosterau/effect-ext/Robots"
 * import { HttpUrl } from "@thomasfosterau/effect-ext/Url"
 *
 * robotsBody(false, { disallow: ["/login"], sitemapUrl: HttpUrl.make("https://example.com/sitemap.xml") }) === NON_PRODUCTION_BODY // true
 * robotsBody(true, { disallow: ["/login"], sitemapUrl: HttpUrl.make("https://example.com/sitemap.xml") }).includes("Sitemap: https://example.com/sitemap.xml") // true
 * ```
 *
 * @since 0.1.0
 * @category serving
 */
export const robotsBody = (production: boolean, policy: RobotsPolicy): string =>
  production ? productionBody(policy) : NON_PRODUCTION_BODY;

/**
 * The `Cache-Control` a low-churn generated document (`robots.txt`,
 * `sitemap.xml`, `feed.json`) is served with: the edge caches the whole
 * document, bounding any request-time enumeration behind it to at most one
 * per hour per edge (PERF-CACHE-002). A mutation that could change the
 * document purges its `Cache-Tag` rather than relying on the TTL alone.
 *
 * @since 0.1.0
 * @category serving
 */
export const LOW_CHURN_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400";

/**
 * A guard for the strings the checker treats as sentinels: a real body is
 * neither empty, nor the unavailable marker, nor the refused marker.
 *
 * @example
 * ```ts
 * import {
 *   isRobotsBody,
 *   ROBOTS_NO_RESTRICTIONS,
 *   ROBOTS_UNAVAILABLE_SENTINEL,
 * } from "@thomasfosterau/effect-ext/Robots"
 *
 * isRobotsBody("User-agent: *\nDisallow: /admin") // true
 * isRobotsBody(ROBOTS_NO_RESTRICTIONS) // false
 * isRobotsBody(ROBOTS_UNAVAILABLE_SENTINEL) // false
 * ```
 *
 * @since 0.1.0
 * @category predicates
 */
export const isRobotsBody = (value: string): boolean =>
  Predicate.isString(value) &&
  value !== ROBOTS_NO_RESTRICTIONS &&
  value !== ROBOTS_UNAVAILABLE_SENTINEL &&
  value !== ROBOTS_REFUSED_SENTINEL;
