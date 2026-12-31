/**
 * Reading RSS, RSS 1.0, Atom and JSON Feed into the one model: each format's
 * extensions, URL resolution (`xml:base` included), lenient dates and the
 * diagnostics, and the errors.
 */
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { detect, parse, parseDate } from "@thomasfosterau/effect-ext/Feed";

/** The value, failing the test when it is missing. */
const some = <A>(value?: A): A => value ?? expect.unreachable("missing value");

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const read = (content: string, base = "https://example.com/feed") => parse(content, { base });

const iso = (date: Option.Option<DateTime.Utc>) =>
  Option.getOrNull(Option.map(date, DateTime.formatIso));

const failure = (content: string, mimeType?: string) => {
  const parsed = parse(content, mimeType === undefined ? {} : { mimeType });
  return Effect.map(Effect.exit(parsed), (exit) =>
    Option.getOrNull(Option.map(Exit.findErrorOption(exit), (error) => error.reason)),
  );
};

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom"
  xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Example Cast</title>
    <link>/</link>
    <description>&lt;p&gt;All about examples&lt;/p&gt;</description>
    <language>en-au</language>
    <managingEditor>editor@example.com (Ed Itor)</managingEditor>
    <lastBuildDate>Mon, 01 Dec 2025 09:30:00 +1100</lastBuildDate>
    <atom:link rel="self" href="https://example.com/feed"/>
    <image><url>/logo.png</url></image>
    <category>Tech</category>
    <itunes:category text="Technology"><itunes:category text="Podcasting"/></itunes:category>
    <item>
      <title>Episode 1</title>
      <link>/episodes/1</link>
      <guid isPermaLink="false">ep-1</guid>
      <description>Short</description>
      <content:encoded><![CDATA[<p>Long <b>notes</b></p>]]></content:encoded>
      <dc:creator>Ada</dc:creator>
      <author>Grace Hopper &lt;grace@example.com&gt;</author>
      <pubDate>Tue, 02 Dec 25 10:00 EST</pubDate>
      <enclosure url="/audio/1.mp3" type="audio/mpeg" length="12345"/>
      <media:content url="/audio/1.mp3" type="audio/mpeg"/>
      <media:group><media:content url="/video/1.mp4" type="video/mp4" fileSize="99"/></media:group>
      <itunes:duration>1:02:03</itunes:duration>
      <itunes:image href="/art/1.jpg"/>
    </item>
    <item>
      <guid>https://example.com/permalink/2</guid>
      <description>No title</description>
      <pubDate>yesterday</pubDate>
      <enclosure type="audio/mpeg"/>
      <media:thumbnail url="/thumb/2.jpg"/>
      <itunes:duration>95</itunes:duration>
      <author>someone@example.com</author>
    </item>
    <item><link>/three</link></item>
  </channel>
</rss>`;

describe("RSS 2.0", () => {
  it.effect("reads the channel", () =>
    Effect.gen(function* () {
      const feed = yield* read(RSS);
      expect(feed.format).toBe("rss");
      expect(Option.getOrNull(feed.version)).toBe("2.0");
      expect(Option.getOrNull(feed.title)).toBe("Example Cast");
      expect(Option.getOrNull(feed.description)).toEqual({
        type: "html",
        value: "<p>All about examples</p>",
        src: Option.none(),
      });
      expect(Option.getOrNull(feed.url)).toBe("https://example.com/");
      expect(Option.getOrNull(feed.feedUrl)).toBe("https://example.com/feed");
      expect(feed.links.map((link) => link.rel)).toEqual(["alternate", "self"]);
      expect(Option.getOrNull(feed.language)).toBe("en-au");
      expect(iso(feed.updated)).toBe("2025-11-30T22:30:00.000Z");
      expect(Option.getOrNull(feed.image)).toBe("https://example.com/logo.png");
      expect(feed.categories).toEqual(["Tech", "Technology", "Podcasting"]);
      expect(feed.authors).toEqual([
        {
          name: Option.some("Ed Itor"),
          email: Option.some("editor@example.com"),
          url: Option.none(),
        },
      ]);
    }),
  );

  it.effect("reads an item with its extensions", () =>
    Effect.gen(function* () {
      const feed = yield* read(RSS);
      const [first] = feed.entries;
      expect(Option.getOrNull(some(first).id)).toBe("ep-1");
      expect(Option.getOrNull(some(first).url)).toBe("https://example.com/episodes/1");
      expect(Option.getOrNull(Option.map(some(first).summary, (feedText) => feedText.value))).toBe(
        "Short",
      );
      expect(Option.getOrNull(some(first).content)).toEqual({
        type: "html",
        value: "<p>Long <b>notes</b></p>",
        src: Option.none(),
      });
      expect(some(first).authors).toEqual([
        {
          name: Option.some("Grace Hopper"),
          email: Option.some("grace@example.com"),
          url: Option.none(),
        },
        { name: Option.some("Ada"), email: Option.none(), url: Option.none() },
      ]);
      expect(iso(some(first).published)).toBe("2025-12-02T15:00:00.000Z");
      expect(some(first).enclosures).toEqual([
        {
          url: "https://example.com/audio/1.mp3",
          type: Option.some("audio/mpeg"),
          length: Option.some(12345),
        },
        {
          url: "https://example.com/video/1.mp4",
          type: Option.some("video/mp4"),
          length: Option.some(99),
        },
      ]);
      expect(Option.getOrNull(some(first).duration)).toBe(3723);
      expect(Option.getOrNull(some(first).image)).toBe("https://example.com/art/1.jpg");
    }),
  );

  it.effect("falls back to a permalink guid, and reports what it drops", () =>
    Effect.gen(function* () {
      const feed = yield* read(RSS);
      const [, second, third] = feed.entries;
      expect(Option.getOrNull(some(second).url)).toBe("https://example.com/permalink/2");
      expect(Option.getOrNull(some(second).id)).toBe("https://example.com/permalink/2");
      expect(Option.isNone(some(second).title)).toBe(true);
      expect(Option.isNone(some(second).published)).toBe(true);
      expect(Option.getOrNull(some(second).duration)).toBe(95);
      expect(Option.getOrNull(some(second).image)).toBe("https://example.com/thumb/2.jpg");
      expect(some(second).authors).toEqual([
        { name: Option.none(), email: Option.some("someone@example.com"), url: Option.none() },
      ]);
      expect(Option.getOrNull(some(third).id)).toBe("https://example.com/three");
      expect(feed.diagnostics).toEqual([
        { path: "/rss/channel/item[2]/enclosure", message: "no url; dropped" },
        { path: "/rss/channel/item[2]/pubDate", message: 'unreadable date "yesterday"; dropped' },
        { path: "/rss/channel/item[3]", message: "neither a title nor a description" },
      ]);
    }),
  );

  it.effect("reads RSS 0.91 with items beside the channel", () =>
    Effect.gen(function* () {
      const old = yield* read(
        `<!DOCTYPE rss SYSTEM "http://my.netscape.com/publish/formats/rss-0.91.dtd">
       <rss version="0.91"><channel><title>Old</title></channel><item><title>Loose</title></item></rss>`,
      );
      expect(Option.getOrNull(old.version)).toBe("0.91");
      expect(old.entries.map((entry) => Option.getOrNull(entry.title))).toEqual(["Loose"]);
    }),
  );

  it.effect("refuses an RSS document with no channel", () =>
    Effect.gen(function* () {
      expect(yield* failure("<rss/>")).toBe("UnknownFormat");
    }),
  );
});

describe("RSS 1.0 and 0.90", () => {
  it.effect("reads RSS 1.0 (RDF)", () =>
    Effect.gen(function* () {
      const feed = yield* read(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
      xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel rdf:about="https://example.com/rss">
        <title>RDF</title><link>https://example.com/</link><description>Plain</description>
        <dc:language>en</dc:language><dc:date>2024-01-02</dc:date><dc:creator>Ada</dc:creator>
        <dc:subject>History</dc:subject>
      </channel>
      <image><url>/i.png</url></image>
      <item rdf:about="https://example.com/a">
        <title>A</title><link>/a</link><description>About A</description>
        <dc:date>2024-01-02T03:04:05+01:00</dc:date><dc:creator>Grace</dc:creator><dc:subject>B</dc:subject>
      </item>
      <item><title>B</title><dc:date>not a date</dc:date></item>
    </rdf:RDF>`);
      expect(feed.format).toBe("rdf");
      expect(Option.getOrNull(feed.version)).toBe("1.0");
      expect(Option.getOrNull(feed.url)).toBe("https://example.com/");
      expect(Option.getOrNull(Option.map(feed.description, (feedText) => feedText.type))).toBe(
        "text",
      );
      expect(Option.getOrNull(feed.language)).toBe("en");
      expect(iso(feed.updated)).toBe("2024-01-02T00:00:00.000Z");
      expect(Option.getOrNull(feed.image)).toBe("https://example.com/i.png");
      expect(feed.categories).toEqual(["History"]);
      expect(feed.authors.map((author) => Option.getOrNull(author.name))).toEqual(["Ada"]);
      const [firstFeedEntry, secondFeedEntry] = feed.entries;
      expect(Option.getOrNull(some(firstFeedEntry).id)).toBe("https://example.com/a");
      expect(Option.getOrNull(some(firstFeedEntry).url)).toBe("https://example.com/a");
      expect(iso(some(firstFeedEntry).published)).toBe("2024-01-02T02:04:05.000Z");
      expect(some(firstFeedEntry).categories).toEqual(["B"]);
      expect(Option.isNone(some(secondFeedEntry).id)).toBe(true);
      expect(feed.diagnostics).toEqual([
        { path: "/RDF/item[2]/dc:date", message: 'unreadable date "not a date"; dropped' },
      ]);
    }),
  );

  it.effect("reads RSS 0.90", () =>
    Effect.gen(function* () {
      const feed = yield* read(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
      xmlns="http://my.netscape.com/rdf/simple/0.9/">
      <channel><title>Ninety</title></channel><item><title>One</title><link>/one</link></item>
    </rdf:RDF>`);
      expect(Option.getOrNull(feed.version)).toBe("0.90");
      expect(feed.entries.map((entry) => Option.getOrNull(entry.url))).toEqual([
        "https://example.com/one",
      ]);
    }),
  );

  it.effect("refuses RDF with no RSS channel", () =>
    Effect.gen(function* () {
      expect(
        yield* failure('<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>'),
      ).toBe("UnknownFormat");
    }),
  );
});

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom" xml:base="https://example.org/blog/" xml:lang="en">
  <title type="html">A &lt;b&gt;bold&lt;/b&gt; feed</title>
  <subtitle>Plain subtitle</subtitle>
  <link href="./"/>
  <link rel="self" href="atom.xml" type="application/atom+xml"/>
  <updated>2005-07-31T12:29:29Z</updated>
  <logo>logo.png</logo>
  <author><name>Mark</name><uri>/mark</uri><email>m@example.org</email></author>
  <category term="tech" label="Technology"/>
  <entry xml:base="posts/">
    <id>tag:example.org,2003:3.2397</id>
    <title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">An <em>xhtml</em> title</div></title>
    <link href="one"/>
    <link rel="enclosure" type="audio/mpeg" length="1337" href="one.mp3"/>
    <published>2003-12-13T08:29:29-04:00</published>
    <updated>2005-07-31T12:29:29Z</updated>
    <summary>Summary</summary>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hello <a href="x">there</a></p></div></content>
    <category term="news"/>
  </entry>
  <entry>
    <id>urn:2</id>
    <title>Second</title>
    <author><name>Guest</name></author>
    <content src="two.html" type="text/html"/>
  </entry>
  <entry>
    <content type="image/svg+xml"><svg xmlns="http://www.w3.org/2000/svg"/></content>
    <updated>whenever</updated>
  </entry>
  <entry><content type="application/octet-stream">AAEC</content></entry>
</feed>`;

describe("Atom", () => {
  it.effect("reads the feed, resolving against xml:base", () =>
    Effect.gen(function* () {
      const feed = yield* read(ATOM);
      expect(feed.format).toBe("atom");
      expect(Option.getOrNull(feed.title)).toBe("A <b>bold</b> feed");
      expect(Option.getOrNull(Option.map(feed.description, (feedText) => feedText.type))).toBe(
        "text",
      );
      expect(Option.getOrNull(feed.url)).toBe("https://example.org/blog/");
      expect(Option.getOrNull(feed.feedUrl)).toBe("https://example.org/blog/atom.xml");
      expect(Option.getOrNull(feed.language)).toBe("en");
      expect(iso(feed.updated)).toBe("2005-07-31T12:29:29.000Z");
      expect(Option.getOrNull(feed.image)).toBe("https://example.org/blog/logo.png");
      expect(feed.categories).toEqual(["Technology"]);
      expect(feed.authors).toEqual([
        {
          name: Option.some("Mark"),
          email: Option.some("m@example.org"),
          url: Option.some("https://example.org/mark"),
        },
      ]);
    }),
  );

  it.effect("reads an entry: xhtml constructs, nested xml:base, enclosures", () =>
    Effect.gen(function* () {
      const feed = yield* read(ATOM);
      const [first] = feed.entries;
      expect(Option.getOrNull(some(first).title)).toBe("An <em>xhtml</em> title");
      expect(Option.getOrNull(some(first).url)).toBe("https://example.org/blog/posts/one");
      expect(some(first).enclosures).toEqual([
        {
          url: "https://example.org/blog/posts/one.mp3",
          type: Option.some("audio/mpeg"),
          length: Option.some(1337),
        },
      ]);
      expect(iso(some(first).published)).toBe("2003-12-13T12:29:29.000Z");
      expect(Option.getOrNull(some(first).content)?.type).toBe("xhtml");
      expect(Option.getOrNull(some(first).content)?.value).toContain("<p>Hello");
      expect(some(first).categories).toEqual(["news"]);
      expect(some(first).authors.map((author) => Option.getOrNull(author.name))).toEqual(["Mark"]);
    }),
  );

  it.effect("keeps out-of-line and other-type content, and its own authors", () =>
    Effect.gen(function* () {
      const feed = yield* read(ATOM);
      const [, second, third, fourth] = feed.entries;
      expect(Option.getOrNull(some(second).content)).toEqual({
        type: "text/html",
        value: "",
        src: Option.some("https://example.org/blog/two.html"),
      });
      expect(some(second).authors.map((author) => Option.getOrNull(author.name))).toEqual([
        "Guest",
      ]);
      expect(Option.getOrNull(some(third).content)?.value).toContain("<svg");
      expect(Option.getOrNull(some(fourth).content)?.value).toBe("AAEC");
      expect(feed.diagnostics).toEqual([
        { path: "/feed/entry[3]/id", message: "missing" },
        { path: "/feed/entry[3]/title", message: "missing" },
        { path: "/feed/entry[3]/updated", message: 'unreadable date "whenever"; dropped' },
        { path: "/feed/entry[4]/id", message: "missing" },
        { path: "/feed/entry[4]/title", message: "missing" },
      ]);
    }),
  );

  it.effect("refuses an Atom-named root in another namespace", () =>
    Effect.gen(function* () {
      expect(yield* failure("<feed/>")).toBe("UnknownFormat");
    }),
  );
});

describe("JSON Feed", () => {
  it.effect("normalises the JSON Feed shape", () =>
    Effect.gen(function* () {
      const feed = yield* read(
        toJson({
          version: "https://jsonfeed.org/version/1",
          title: "JSON",
          home_page_url: "https://example.net/",
          feed_url: "https://example.net/feed.json",
          next_url: "page2.json",
          description: "About",
          icon: "icon.png",
          language: "en",
          author: { name: "Ada", url: "/ada" },
          items: [
            {
              id: 1,
              url: "/one",
              external_url: "https://elsewhere.test/",
              title: "One",
              content_html: "<p>One</p>",
              summary: "First",
              image: "/one.png",
              date_published: "2020-01-02T03:04:05Z",
              date_modified: "garbage",
              tags: ["a", "a", "b"],
              attachments: [{ url: "/one.mp3", mime_type: "audio/mpeg", size_in_bytes: 10 }],
            },
            { id: "2", content_text: "Two", authors: [{ name: "Grace" }] },
          ],
        }),
      );
      expect(feed.format).toBe("json");
      expect(Option.getOrNull(feed.version)).toBe("https://jsonfeed.org/version/1");
      expect(feed.links.map((link) => [link.rel, link.href])).toEqual([
        ["alternate", "https://example.net/"],
        ["self", "https://example.net/feed.json"],
        ["next", "https://example.net/page2.json"],
      ]);
      expect(Option.getOrNull(feed.image)).toBe("https://example.net/icon.png");
      const [one, two] = feed.entries;
      expect(Option.getOrNull(some(one).id)).toBe("1");
      expect(some(one).links.map((link) => link.rel)).toEqual(["alternate", "related"]);
      expect(Option.getOrNull(some(one).content)?.type).toBe("html");
      expect(some(one).categories).toEqual(["a", "b"]);
      expect(some(one).enclosures).toEqual([
        {
          url: "https://example.net/one.mp3",
          type: Option.some("audio/mpeg"),
          length: Option.some(10),
        },
      ]);
      expect(some(one).authors.map((author) => Option.getOrNull(author.url))).toEqual([
        "https://example.net/ada",
      ]);
      expect(Option.getOrNull(some(two).content)?.type).toBe("text");
      expect(some(two).authors.map((author) => Option.getOrNull(author.name))).toEqual(["Grace"]);
      expect(feed.diagnostics.map((diagnostic) => diagnostic.path)).toEqual([
        "$.items[0].id",
        "$.items[0].date_modified",
      ]);
    }),
  );

  it.effect("fails on JSON that is not a JSON Feed, or not JSON", () =>
    Effect.gen(function* () {
      expect(yield* failure('{"title":"no version"}')).toBe("InvalidJson");
      expect(yield* failure("{not json")).toBe("InvalidJson");
    }),
  );
});

describe("parse errors", () => {
  it.effect("fails on what is not a feed", () =>
    Effect.gen(function* () {
      expect(yield* failure("<html><body/></html>")).toBe("UnknownFormat");
      expect(yield* failure("plain text")).toBe("UnknownFormat");
      expect(yield* failure("<rss><channel>", "application/rss+xml")).toBe("InvalidXml");
      expect(yield* failure("", "application/atom+xml")).toBe("InvalidXml");
    }),
  );

  it.effect("refuses a root detect matched but the parser does not know", () =>
    Effect.gen(function* () {
      expect(yield* failure('<x:feed xmlns:x="urn:other"/>')).toBe("UnknownFormat");
    }),
  );
});

describe("detect", () => {
  it("reads the root past the prolog, comments, a DOCTYPE and a BOM", () => {
    expect(Option.getOrNull(detect('\uFEFF<?xml version="1.0"?><!-- c --><rss/>'))).toBe("rss");
    expect(Option.getOrNull(detect('<!DOCTYPE feed [<!ENTITY a "b">]><feed/>'))).toBe("atom");
    expect(Option.getOrNull(detect("<rdf:RDF/>"))).toBe("rdf");
    expect(Option.getOrNull(detect('  {"version":""}'))).toBe("json");
    expect(Option.isNone(detect("<html/>", "application/rss+xml"))).toBe(true);
  });

  it("ends a comment and a processing instruction at the first terminator", () => {
    expect(Option.getOrNull(detect("<!-- a --- b --><?x ? > ??><feed/>"))).toBe("atom");
    expect(Option.isNone(detect("<!-- a --><html/><!-- b --><rss/>"))).toBe(true);
    expect(Option.isNone(detect("<?a?><html/><?b?><rss/>"))).toBe(true);
  });

  it("reads past an internal subset whose literals and comments hold `]>`", () => {
    const subset = `<!ENTITY a "]>"><!ENTITY b ']>'><!-- it's ]> --><?p "]> ?>%pe;`;
    expect(Option.getOrNull(detect(`<!DOCTYPE rss [${subset}] >\n<!-- c --><rss/>`))).toBe("rss");
    expect(Option.getOrNull(detect('<!DOCTYPE rss SYSTEM "rss.dtd"><rss/>'))).toBe("rss");
  });

  it("takes linear time on a body of prolog constructs with no root", () => {
    const bodies = [
      "<!---->".repeat(20_000),
      "<??>".repeat(20_000),
      `<!--${"-".repeat(100_000)}`,
      `<!DOCTYPE a [${'"]>"'.repeat(20_000)}`,
      `<!DOCTYPE a [${"<!---->".repeat(20_000)}`,
      "<!DOCTYPE a []>".repeat(20_000),
    ];
    expect(
      bodies.map((body) => Option.getOrNull(detect(body, "application/rss+xml"))),
    ).toStrictEqual(bodies.map(() => "rss"));
  });

  it("falls back to the media type when the body does not decide", () => {
    expect(Option.getOrNull(detect("", "Application/Feed+JSON; charset=utf-8"))).toBe("json");
    expect(Option.isNone(detect("", "text/html"))).toBe(true);
    expect(Option.isNone(detect(""))).toBe(true);
  });
});

describe("parseDate", () => {
  // An empty expectation: the input is not a date.
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["Sat, 07 Sep 2002 00:00:01 GMT", "2002-09-07T00:00:01.000Z"],
    ["07 Sep 2002 00:00 +0000", "2002-09-07T00:00:00.000Z"],
    ["Sat, 7 September 02 00:00:01 PDT", "2002-09-07T07:00:01.000Z"],
    ["Sat, 07 Sep 98 12:00:00 A", "1998-09-07T12:00:00.000Z"],
    ["Sat, 07 Sep 2002 00:00:01 -05:30", "2002-09-07T05:30:01.000Z"],
    ["Sat, 07 Sep 2002", "2002-09-07T00:00:00.000Z"],
    ["2002-09-07T10:20:30.123456Z", "2002-09-07T10:20:30.123Z"],
    ["2002-09-07 10:20+02:00", "2002-09-07T08:20:00.000Z"],
    ["2002-09", "2002-09-01T00:00:00.000Z"],
    ["2002", "2002-01-01T00:00:00.000Z"],
    ["31 Feb 2002 00:00 GMT", ""],
    ["2002-13-01", ""],
    ["Sat, 07 Sep 2002 00:00:01 XYZ", ""],
    ["Sat, 07 Foo 2002", ""],
    ["", ""],
  ];
  it.each(cases)("%s", (input, expected) => {
    expect(Option.getOrElse(Option.map(parseDate(input), DateTime.formatIso), () => "")).toBe(
      expected,
    );
  });
});

describe("fallbacks", () => {
  it.effect("reads dc:subject, an Atom icon, a media thumbnail and a bare xhtml construct", () =>
    Effect.gen(function* () {
      const rss =
        yield* read(`<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
      <title>T</title><item><title>I</title><dc:subject>topic</dc:subject></item></channel></rss>`);
      expect(rss.entries[0]?.categories).toEqual(["topic"]);

      const atom =
        yield* read(`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
      <title>F</title><icon>/icon.png</icon>
      <entry><id>e</id><title type="xhtml">plain</title>
        <media:thumbnail url="/thumb.png"/></entry></feed>`);
      expect(Option.getOrNull(atom.image)).toBe("https://example.com/icon.png");
      expect(Option.getOrNull(atom.entries[0]?.image ?? Option.none())).toBe(
        "https://example.com/thumb.png",
      );
      expect(Option.getOrNull(atom.entries[0]?.title ?? Option.none())).toBe("plain");
    }),
  );

  it.effect("takes a JSON Feed favicon when it has no icon", () =>
    Effect.gen(function* () {
      const feed = yield* read(
        `{"version":"https://jsonfeed.org/version/1.1","title":"J","favicon":"https://example.com/f.ico","items":[]}`,
      );
      expect(Option.getOrNull(feed.image)).toBe("https://example.com/f.ico");
    }),
  );

  it("reads an hour-only numeric offset", () => {
    expect(iso(parseDate("2002-09-07T09:42:31+05"))).toBe("2002-09-07T04:42:31.000Z");
  });
});
