/** Reading OPML subscription lists: the head, nested outlines, URL resolution and the errors. */
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { parse, subscriptions } from "@thomasfosterau/effect-ext/Opml";

/** The value, failing the test when it is missing. */
const some = <A>(value?: A): A => value ?? expect.unreachable("missing value");

const reason = (content: string) =>
  Effect.map(Effect.exit(parse(content)), (exit) =>
    Option.map(Exit.findErrorOption(exit), (error) => error.reason),
  );

const OPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>My feeds</title>
    <dateCreated>Mon, 31 Oct 2005 19:23:00 GMT</dateCreated>
    <dateModified>sometime</dateModified>
    <ownerName>Ada</ownerName>
    <ownerEmail>ada@example.com</ownerEmail>
    <ownerId>https://example.com/ada</ownerId>
  </head>
  <body>
    <outline text="Tech" category="/a, /b,">
      <outline type="RSS" text="Example" title="Example blog" xmlUrl="/feed.xml" htmlUrl="/"/>
      <outline type="rss" text="Duplicate" xmlUrl="https://lists.test/feed.xml"/>
    </outline>
    <outline type="link" text="A page" url="page.html"/>
    <outline type="rss" text="Bad" xmlUrl="http://[" />
  </body>
</opml>`;

const read = (content: string) => parse(content, { base: "https://lists.test/subs.opml" });

describe("Opml.parse", () => {
  it.effect("reads the head", () =>
    Effect.gen(function* () {
      const opml = yield* read(OPML);
      expect(Option.getOrNull(opml.version)).toBe("2.0");
      expect(Option.getOrNull(opml.title)).toBe("My feeds");
      expect(Option.getOrNull(Option.map(opml.dateCreated, DateTime.formatIso))).toBe(
        "2005-10-31T19:23:00.000Z",
      );
      expect(Option.isNone(opml.dateModified)).toBe(true);
      expect(Option.getOrNull(opml.ownerName)).toBe("Ada");
      expect(Option.getOrNull(opml.ownerEmail)).toBe("ada@example.com");
      expect(Option.getOrNull(opml.ownerId)).toBe("https://example.com/ada");
    }),
  );

  it.effect("reads nested outlines, resolving their URLs", () =>
    Effect.gen(function* () {
      const opml = yield* read(OPML);
      const [tech, link, bad] = opml.outlines;
      expect(some(tech).categories).toEqual(["/a", "/b"]);
      const [example] = some(tech).children;
      expect(Option.getOrNull(some(example).type)).toBe("rss");
      expect(Option.getOrNull(some(example).title)).toBe("Example blog");
      expect(Option.getOrNull(some(example).xmlUrl)).toBe("https://lists.test/feed.xml");
      expect(Option.getOrNull(some(example).htmlUrl)).toBe("https://lists.test/");
      expect(some(example).attributes["xmlUrl"]).toBe("/feed.xml");
      expect(Option.getOrNull(some(link).htmlUrl)).toBe("https://lists.test/page.html");
      expect(Option.isNone(some(bad).xmlUrl)).toBe(true);
    }),
  );

  it.effect("lists every subscription once", () =>
    Effect.gen(function* () {
      const opml = yield* read(OPML);
      expect(
        subscriptions(opml).map((subscription) => Option.getOrNull(subscription.text)),
      ).toEqual(["Example"]);
    }),
  );

  it.effect("fails on XML that is not OPML, or not XML", () =>
    Effect.gen(function* () {
      expect(yield* reason("<rss/>")).toEqual(Option.some("NotOpml"));
      expect(yield* reason("<opml>")).toEqual(Option.some("InvalidXml"));
      expect(yield* reason("<opml/>")).toEqual(Option.none());
    }),
  );
});
