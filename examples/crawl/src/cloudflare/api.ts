/**
 * The Worker's HTTP surface, over the Fetch `Request` and `Response`:
 * register a newsroom (which starts its first run) and read its releases.
 * Put it behind Cloudflare Access or a token check before deploying; it has
 * no authentication of its own.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { startRun } from "./consumer.ts";
import { CrawlDb, type ReleaseRow } from "./d1.ts";
import type { Frontier } from "./queue.ts";

const HttpUrl = Schema.String.check(
  Schema.makeFilter((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol), {
    identifier: "HttpUrl",
    title: "http(s) URL",
    description: "An absolute http: or https: URL",
  }),
);

/** `POST /newsrooms`: the newsroom page, and the run's bounds. */
const Register = Schema.fromJsonString(
  Schema.Struct({
    url: HttpUrl,
    maxPages: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))),
    maxDepth: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
  }),
);

const Registered = Schema.fromJsonString(
  Schema.Struct({ url: Schema.String, maxPages: Schema.Finite, maxDepth: Schema.Finite }),
);

/** A release on the wire: `null` for what is unknown, dates as ISO 8601. */
const ReleaseJson = Schema.Struct({
  url: Schema.String,
  title: Schema.OptionFromNullOr(Schema.String),
  description: Schema.OptionFromNullOr(Schema.String),
  image: Schema.OptionFromNullOr(Schema.String),
  published: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString),
  schemaTypes: Schema.Array(Schema.String),
  source: Schema.Literals(["feed", "page"]),
});

/** `GET /releases`'s body. */
export const Releases = Schema.fromJsonString(
  Schema.Struct({ releases: Schema.Array(ReleaseJson) }),
);
// fallow-ignore-next-line unused-type
export type Releases = typeof Releases.Type;

const Problem = Schema.fromJsonString(
  Schema.Struct({ status: Schema.Finite, detail: Schema.String }),
);

const respond = (body: string, status: number) =>
  new Response(body, { status, headers: { "content-type": "application/json" } });

const problem = (status: number, detail: string) =>
  respond(Schema.encodeSync(Problem)({ status, detail }), status);

const register = (request: Request) =>
  Effect.gen(function* () {
    const text = yield* Effect.tryPromise({ try: () => request.text(), catch: () => "" }).pipe(
      Effect.orElseSucceed(() => ""),
    );
    const input = Schema.decodeOption(Register)(text);
    if (Option.isNone(input)) {
      return problem(400, "Send {url, maxPages?, maxDepth?} with an http(s) newsroom URL.");
    }
    const newsroom = {
      url: new URL(input.value.url).href,
      maxPages: input.value.maxPages ?? 50,
      maxDepth: input.value.maxDepth ?? 2,
    };
    yield* startRun(newsroom);

    return respond(yield* Schema.encodeEffect(Registered)(newsroom), 202);
  });

const releases = (url: URL) =>
  Effect.gen(function* () {
    const newsroom = Option.flatMap(
      Option.fromNullishOr(url.searchParams.get("newsroom")),
      Schema.decodeUnknownOption(HttpUrl),
    );
    if (Option.isNone(newsroom)) return problem(400, "Name the newsroom: ?newsroom=<url>.");
    const db = yield* CrawlDb;
    const rows = yield* db.releases(new URL(newsroom.value).href, 100);

    const body = {
      releases: Array.map(rows, ({ newsroom: _, ...release }: ReleaseRow) => release),
    };
    return respond(yield* Schema.encodeEffect(Releases)(body), 200);
  });

/** Routes a request. D1 or queue failures are a `503`, so a client may retry. */
export const handleRequest = (
  request: Request,
): Effect.Effect<Response, never, CrawlDb | Frontier> => {
  const url = new URL(request.url);
  const route =
    request.method === "POST" && url.pathname === "/newsrooms"
      ? register(request)
      : request.method === "GET" && url.pathname === "/releases"
        ? releases(url)
        : Effect.succeed(problem(404, "Not found."));
  return route.pipe(
    Effect.catch((error) =>
      Effect.as(Effect.logError("Request failed", error), problem(503, "Try again shortly.")),
    ),
  );
};
