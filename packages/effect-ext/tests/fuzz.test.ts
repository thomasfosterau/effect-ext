/**
 * Mutation fuzzing: each parser, given seeded mutations of valid input,
 * succeeds or fails as its type says, promptly and without a defect, and
 * reads back what its formatter writes.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Signature from "effect/crypto/Signature";
import * as Etag from "effect/http/Etag";
import * as CronExpression from "@thomasfosterau/effect-ext/CronExpression";
import { Color, Font, Syntax } from "@thomasfosterau/effect-ext/Css";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as EmailAddress from "@thomasfosterau/effect-ext/EmailAddress";
import * as EncodedBytes from "@thomasfosterau/effect-ext/EncodedBytes";
import * as EntityTag from "@thomasfosterau/effect-ext/EntityTag";
import * as Feed from "@thomasfosterau/effect-ext/Feed";
import * as Integrity from "@thomasfosterau/effect-ext/Integrity";
import { AcceptLanguage } from "@thomasfosterau/effect-ext/Langtag";
import { DataUrl, MediaType, MimeType } from "@thomasfosterau/effect-ext/Mime";
import * as Locale from "@thomasfosterau/effect-ext/Locale";
import * as Opml from "@thomasfosterau/effect-ext/Opml";
import * as Origin from "@thomasfosterau/effect-ext/Origin";
import * as PhoneNumber from "@thomasfosterau/effect-ext/PhoneNumber";
import * as PosixTz from "@thomasfosterau/effect-ext/PosixTz";
import * as RationalExt from "@thomasfosterau/effect-ext/RationalExt";
import * as Rfc9557 from "@thomasfosterau/effect-ext/Rfc9557";
import * as Robots from "@thomasfosterau/effect-ext/Robots";
import * as RRule from "@thomasfosterau/effect-ext/RRule";
import * as SshServer from "@thomasfosterau/effect-ext/SshServer";
import * as StructuredField from "@thomasfosterau/effect-ext/StructuredField";
import * as UrlPath from "@thomasfosterau/effect-ext/UrlPath";
import { LinkHeader, UriTemplate } from "@thomasfosterau/effect-ext/UriTemplate";
import { imagePixels } from "../src/internal/image-size.ts";
import * as Messages from "../src/internal/ssh/messages.ts";
import * as Wire from "../src/internal/ssh/wire.ts";
import { mutate } from "./mutate.ts";
import { type Client, connect, defaultOffer } from "./ssh/client.ts";

/** Inputs per parser; set `FUZZ_RUNS` for a longer run. */
const fuzzRuns = Config.Int("FUZZ_RUNS").pipe(Config.withDefault(400));

/** Far above what 20,000 characters take, far below exponential time. */
const SLOW_MS = 3000;

type Samples = Array.NonEmptyReadonlyArray<string>;

/**
 * Runs `check` on mutations of `samples` and fails with the seeds it returns
 * `false` for or takes too long on. A defect fails the test by itself.
 */
const fuzz = <E, R>(samples: Samples, check: (text: string) => Effect.Effect<boolean, E, R>) =>
  Effect.gen(function* () {
    const seeds = Array.range(1, yield* fuzzRuns);
    const failing = yield* Effect.filter(seeds, (seed) =>
      Effect.suspend(() => {
        const start = performance.now();
        // A typed failure is a right answer to broken input.
        return Effect.orElseSucceed(check(mutate(samples, seed)), () => true).pipe(
          Effect.map((ok) => !ok || performance.now() - start > SLOW_MS),
        );
      }),
    );
    expect(failing).toEqual([]);
  });

/** Checks that what `format` writes parses, and formats the same again. */
const readsBack =
  <A, E>(parse: (text: string) => Effect.Effect<A, E>, format: (value: A) => string) =>
  (text: string) =>
    Effect.gen(function* () {
      const written = format(yield* parse(text));

      return format(yield* Effect.orDie(parse(written))) === written;
    });

const fromOption =
  <A>(parse: (text: string) => Option.Option<A>) =>
  (text: string) =>
    Effect.suspend(() => Effect.fromOption(parse(text)));

/** Only that `run` returns. */
const returns = (run: (text: string) => void) => (text: string) =>
  Effect.sync(() => {
    run(text);
    return true;
  });

const FEEDS: Samples = [
  '<?xml version="1.0"?><!-- c --><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>T</title><link>http://x</link><item><title>a &amp; b</title><guid isPermaLink="false">1</guid><pubDate>Tue, 10 Jun 2003 04:00:00 GMT</pubDate><content:encoded><![CDATA[<p>x</p>]]></content:encoded><enclosure url="u" length="1" type="a/b"/></item></channel></rss>',
  '<feed xmlns="http://www.w3.org/2005/Atom"><title type="html">a&lt;b</title><id>i</id><updated>2003-12-13T18:30:02Z</updated><entry><id>e</id><link rel="alternate" href="x"/><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">z</div></content></entry></feed>',
  '{"version":"https://jsonfeed.org/version/1.1","title":"t","items":[{"id":1,"date_published":"2020-01-01T00:00:00Z","attachments":[{"url":"u","mime_type":"a/b"}]}]}',
];
const OUTLINES: Samples = [
  '<opml version="2.0"><head><title>t</title></head><body><outline text="a" xmlUrl="u"><outline text="b"/></outline></body></opml>',
];
const EDTF: Samples = [
  "1985-04-12",
  "Y-17E7S3",
  "2004-06-~01/2004-06-20",
  "[1667,1668,1670..1672]",
  "{..1983-12-31,1984}",
  "1985-04-12T23:20:30+04:30",
  "156X-12-25",
];
const RULES: Samples = [
  "FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU,MO;BYMONTHDAY=-3;WKST=MO",
  "FREQ=YEARLY;UNTIL=20240101T000000Z;BYWEEKNO=20;BYSETPOS=-1;BYHOUR=1,2",
];
const TIME_ZONES: Samples = [
  "AEST-10AEDT,M10.1.0,M4.1.0/3",
  "<+03>-3",
  "EST5EDT4,J60/-2:30:15,300/167",
];
const INSTANTS: Samples = ["2022-07-08T00:14:07+01:00[Europe/Paris][!u-ca=hebrew]"];
const CRONS: Samples = ["*/5 0-23/2 1,15 * MON-FRI", "0 0 1 JAN 0", "1 2 3 4 5 6"];
const MIME_TYPES: Samples = ['text/html; charset="u\\"x";q=1', "a/b;c=d;c=e"];
const DATA_URLS: Samples = ['data:text/plain;charset="utf-8";base64,aGk=', "data:,a%20b#c"];
const STYLES: Samples = [
  '@media screen and (min-width:1px){a>b:hover::before{color:rgb(1 2 3/50%)!important;margin:-1.5e3px auto;background:url( x\\)y );--v:{a:b}}}/*c*/ .x\\31 23 #id[a="q"]{}',
];
const COLORS: Samples = [
  "rgb(1 2 3/50%)",
  "hsl(120deg,50%,50%)",
  "color(display-p3 1 0 none)",
  "color-mix(in oklch, red 20%, blue)",
];
const FONTS: Samples = ["italic bold 12px/1.5 'A B', serif", "oblique 10deg", "larger"];
const LINKS: Samples = [
  '<http://x>; rel="next last"; title*=UTF-8\'en\'%e2%82%ac; anchor="#a", </y>;rel=prev',
];
const FIELDS: Samples = [
  'a=1;x;y=-2.5, b=("s \\"q" to/ken;q=0.5 :aGk=:);z=?0, c=@1659578233, d=%"f%c3%bc", *e',
];
const TEMPLATES: Samples = ["http://x/{a,b:3}{?c*,d}{&e}{#f}{;g}{.h}{/i*}{+j}"];
const ROBOTS: Samples = [
  "User-agent: a*\nDisallow: /x*y$\nAllow: /%7ez\nCrawl-delay: 1.5\n# c\nSitemap: http://x\n\nuser-agent:*\ndisallow:",
];

const EMAILS: Samples = ["Ada.L+x@Exa-mple.com", "a@bücher.example", `${"a".repeat(64)}@b.co`];
const ORIGINS: Samples = ["https://Example.com:443/", "http://[::1]:80", "wss://bücher.example"];
const PHONES: Samples = ["+1 (202) 555-0123", "+61 491 570 006"];
const LOCALES: Samples = ["zh-hant-tw", "ar-EG-u-ca-islamic-nu-latn", "iw", "de-1996-x-a"];
const PATHS: Samples = ["/a/../b%20c?d=é&e#f", "/.//x", "/\\\\host"];
const ENTITY_TAGS: Samples = ['W/"a,b"', '"x"', ',"a" , W/"",'];
const HASHES: Samples = [
  `sha256-${"A".repeat(43)}= SHA384-${"-_".repeat(32)}?opt`,
  `sha512-${"/".repeat(85)}w==`,
];
const BASE64: Samples = ["aGVs bG8=", "+/8", "-_8="];

/** Image headers, a byte a character: PNG, JPEG (an APP0 segment, then the frame), GIF and lossy WebP. */
const IMAGES: Samples = [
  "\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x02\0\0\0\x03",
  "\xff\xd8\xff\xe0\0\x04\0\0\xff\xc0\0\x11\x08\0\x03\0\x02\0\0",
  "GIF89a\x02\0\x03\0",
  "RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x9d\x01\x2a\x02\0\x03\0",
];

const bytesOf = (text: string): Uint8Array =>
  Uint8Array.from(text, (character) => character.charCodeAt(0));
const textOf = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

const noBytes = new Uint8Array(0);

/** SSH messages a client sends, a byte a character. */
const SSH_MESSAGES: Samples = Array.map(
  Array.make(
    Messages.encode(Messages.KexInit, defaultOffer),
    Messages.encode(Messages.ServiceRequest, { service: "ssh-userauth" }),
    Messages.encode(Messages.UserAuthRequest, {
      username: "alice",
      service: "ssh-connection",
      method: "none",
      fields: noBytes,
    }),
    Messages.encode(Messages.GlobalRequest, {
      name: Wire.encodeText("x"),
      wantReply: true,
      fields: noBytes,
    }),
    Messages.encode(Messages.ChannelOpen, {
      type: "session",
      sender: 1,
      window: 9,
      maxPacket: 5,
      fields: noBytes,
    }),
    Messages.encode(Messages.ChannelWindowAdjust, { recipient: 0, bytes: 9 }),
    Messages.encode(Messages.ChannelData, { recipient: 0, data: Wire.encodeText("hello") }),
    Messages.encode(Messages.ChannelEof, { recipient: 0 }),
    Messages.encode(Messages.ChannelClose, { recipient: 0 }),
    Messages.encode(Messages.ChannelRequest, {
      recipient: 0,
      type: "pty-req",
      wantReply: true,
      fields: Wire.encode(Messages.PtyFields, {
        type: "xterm",
        columns: 80,
        rows: 24,
        width: 0,
        height: 0,
        modes: Uint8Array.of(0),
      }),
    }),
    Messages.encode(Messages.ChannelRequest, {
      recipient: 0,
      type: "exec",
      wantReply: false,
      fields: Wire.encode(Messages.ExecFields, { command: "cat" }),
    }),
  ),
  textOf,
);

/** A packet as it is before there are keys. */
const plainPacket = (payload: Uint8Array): string => {
  const padding = 16 - ((5 + payload.length) % 8);
  const size = Wire.uint32Bytes(1 + payload.length + padding);
  return textOf(Wire.concat([size, Uint8Array.of(padding), payload, new Uint8Array(padding)]));
};

/** What a client sends before its packets are encrypted. */
const SSH_GREETING: Samples = [
  `SSH-2.0-x\r\n${plainPacket(Messages.encode(Messages.KexInit, defaultOffer))}${plainPacket(
    Messages.encode(Messages.KexEcdhInit, { publicKey: new Uint8Array(32).fill(9) }),
  )}`,
];

/** Whether what decodes encodes to what decodes the same. */
const keepsMessage =
  <A>(type: Messages.Message<A>) =>
  (payload: Uint8Array): boolean => {
    const value = Messages.decode(type, payload);
    return Equal.equals(
      value,
      Option.flatMap(value, (decoded) => Messages.decode(type, Messages.encode(type, decoded))),
    );
  };
const KEEPS_MESSAGE = [
  keepsMessage(Messages.KexInit),
  keepsMessage(Messages.ServiceRequest),
  keepsMessage(Messages.UserAuthRequest),
  keepsMessage(Messages.GlobalRequest),
  keepsMessage(Messages.ChannelOpen),
  keepsMessage(Messages.ChannelWindowAdjust),
  keepsMessage(Messages.ChannelData),
  keepsMessage(Messages.ChannelRequest),
];

/** Lets `attack` loose on an SSH server, which must then end by itself or when the client hangs up. */
const attackSsh = <E, R>(attack: (client: Client) => Effect.Effect<unknown, E, R>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const hostKey = yield* Signature.privateKey(Signature.ed25519, new Uint8Array(32));
      const server = yield* SshServer.make({ hostKey });
      const client = yield* connect(server, (session) =>
        Effect.as(Stream.runForEach(session.input, session.write), 0),
      );
      yield* attack(client);
      yield* client.hangUp;
      yield* Fiber.join(client.served);

      return true;
    }),
  );

/** A connection takes milliseconds, so a longer run of them needs longer than a test usually gets. */
const CONNECTIONS_TIMEOUT = 600_000;

describe("mutated input", () => {
  it.effect("SSH messages", () =>
    fuzz(SSH_MESSAGES, (text) =>
      Effect.sync(() => KEEPS_MESSAGE.every((keeps) => keeps(bytesOf(text)))),
    ),
  );
  it.effect(
    "an SSH connection before it is encrypted",
    () =>
      fuzz(SSH_GREETING, (text) => attackSsh((client) => client.raw(bytesOf(text)))).pipe(
        Effect.provide(Layer.merge(SshServer.layerWebCrypto, SshServer.layerAnonymous)),
      ),
    CONNECTIONS_TIMEOUT,
  );
  it.effect(
    "an SSH connection once it is",
    () =>
      fuzz(SSH_MESSAGES, (text) =>
        attackSsh((client) =>
          Effect.gen(function* () {
            yield* client.login();
            const id = yield* client.openChannel();
            yield* client.exec(id, "cat");
            yield* client.sendPayload(bytesOf(text || "\0"));
            yield* client.data(id, "x");
          }),
        ),
      ).pipe(Effect.provide(Layer.merge(SshServer.layerWebCrypto, SshServer.layerAnonymous))),
    CONNECTIONS_TIMEOUT,
  );
  it.effect("feeds", () => fuzz(FEEDS, (text) => Effect.as(Feed.parse(text), true)));
  it.effect("OPML", () => fuzz(OUTLINES, (text) => Effect.as(Opml.parse(text), true)));
  it.effect("EDTF", () =>
    fuzz(
      EDTF,
      readsBack((text) => Effect.suspend(() => Effect.fromResult(Edtf.parse(text))), Edtf.format),
    ),
  );
  it.effect("recurrence rules", () => fuzz(RULES, readsBack(RRule.parse, RRule.format)));
  it.effect("POSIX time zones", () => fuzz(TIME_ZONES, readsBack(PosixTz.parse, PosixTz.format)));
  it.effect("RFC 9557 instants", () => fuzz(INSTANTS, readsBack(Rfc9557.parse, Rfc9557.format)));
  it.effect("cron expressions", () =>
    fuzz(CRONS, readsBack(CronExpression.parse, CronExpression.format)),
  );
  it.effect("MIME types", () =>
    fuzz(MIME_TYPES, readsBack(fromOption(MimeType.parse), MimeType.serialize)),
  );
  it.effect("media types", () => fuzz(MIME_TYPES, readsBack(fromOption(MediaType.parse), String)));
  it.effect("email addresses", () =>
    fuzz(EMAILS, readsBack(fromOption(EmailAddress.parse), String)),
  );
  it.effect("origins", () => fuzz(ORIGINS, readsBack(fromOption(Origin.parse), String)));
  it.effect("phone numbers", () => fuzz(PHONES, readsBack(fromOption(PhoneNumber.parse), String)));
  it.effect("locales", () => fuzz(LOCALES, readsBack(fromOption(Locale.parse), String)));
  it.effect("URL paths stay on their origin", () =>
    fuzz(PATHS, (text) =>
      Effect.map(
        Effect.fromOption(UrlPath.parse(text)),
        (path) =>
          new URL(path, "https://a.test/b/").href === `https://a.test${path}` &&
          Option.contains(UrlPath.parse(path), path),
      ),
    ),
  );
  it.effect("entity tags", () =>
    fuzz(ENTITY_TAGS, readsBack(fromOption(EntityTag.parse), Etag.toString)),
  );
  it.effect("entity tag conditions", () =>
    fuzz(
      ENTITY_TAGS,
      readsBack(fromOption(EntityTag.parseCondition), (condition) =>
        condition === "*" ? condition : condition.map(Etag.toString).join(", "),
      ),
    ),
  );
  it.effect("integrity metadata", () =>
    fuzz(
      HASHES,
      readsBack(
        (text) => Effect.sync(() => Integrity.parseMetadata(text)),
        (hashes) => hashes.join(" "),
      ),
    ),
  );
  it.effect("base64", () =>
    fuzz(
      BASE64,
      readsBack(Schema.decodeEffect(EncodedBytes.Base64StringFromString), (value) =>
        EncodedBytes.encodeBase64(EncodedBytes.decodeBase64(value)),
      ),
    ),
  );
  it.effect("data URLs", () => fuzz(DATA_URLS, returns(DataUrl.process)));
  it.effect("style sheets", () => fuzz(STYLES, returns(Syntax.parseStylesheet)));
  it.effect("CSS colours", () => fuzz(COLORS, returns(Color.parse)));
  it.effect("CSS fonts", () => fuzz(FONTS, returns(Font.parseFamily)));
  it.effect("rationals", () => fuzz(["1/3", "-2.5e3", ".5E-2"], returns(RationalExt.parse)));
  it.effect("Link headers", () =>
    fuzz(
      LINKS,
      returns((text) => LinkHeader.parse(text)),
    ),
  );
  it.effect("structured fields", () =>
    fuzz(
      FIELDS,
      readsBack(
        (text) => Effect.suspend(() => Effect.fromResult(StructuredField.parseDictionary(text))),
        (value) =>
          Result.getOrElse(StructuredField.serializeDictionary(value), (error) => error.message),
      ),
    ),
  );
  it.effect("URI templates", () => fuzz(TEMPLATES, returns(UriTemplate.parse)));
  it.effect("Accept-Language", () =>
    fuzz(["en-AU,en;q=0.9,*;q=0.1", "fr;q=1.000"], returns(AcceptLanguage.parse)),
  );
  it.effect("image headers", () =>
    fuzz(
      IMAGES,
      returns((text) => imagePixels(Uint8Array.from(text, (byte) => byte.charCodeAt(0)))),
    ),
  );
  it.effect("robots.txt", () =>
    fuzz(
      ROBOTS,
      returns((text) => Robots.isAllowed(Robots.parse(text), "abot", "/xxxxxxxxxxxxxxxxxxxxy/~z")),
    ),
  );
});
