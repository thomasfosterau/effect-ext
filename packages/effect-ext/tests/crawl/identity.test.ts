import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Identity } from "@thomasfosterau/effect-ext/Crawl";

const reasonOf = (options: Parameters<typeof Identity.make>[0]) =>
  Effect.map(Effect.flip(Identity.make(options)), (error) => error.reason);

describe("Identity.make", () => {
  it.effect("accepts a User-Agent with a contact URL or mailbox", () =>
    Effect.gen(function* () {
      const url = yield* Identity.make({
        token: "ExampleBot",
        userAgent: "ExampleBot/1.0 (+https://example.com/bot)",
      });
      expect(url.from).toStrictEqual(Option.none());
      const mailbox = yield* Identity.make({
        token: "ExampleBot",
        userAgent: "ExampleBot/1.0 (bots@example.com)",
      });
      expect(mailbox.token).toBe("ExampleBot");
    }),
  );

  it.effect("accepts a bare User-Agent when From names the operator", () =>
    Effect.gen(function* () {
      const identity = yield* Identity.make({
        token: "ExampleBot",
        userAgent: "examplebot/2",
        from: "ops@example.com",
      });
      expect(identity.from).toStrictEqual(Option.some("ops@example.com"));
    }),
  );

  it.effect("refuses an unidentifiable crawler", () =>
    Effect.gen(function* () {
      expect(
        yield* reasonOf({ token: "Example Bot", userAgent: "Example Bot (+https://x.example)" }),
      ).toBe("token");
      expect(
        yield* reasonOf({
          token: "ExampleBot",
          userAgent: "Mozilla/5.0 ExampleBot (+https://x.example)",
        }),
      ).toBe("user-agent-prefix");
      expect(yield* reasonOf({ token: "ExampleBot", userAgent: "ExampleBot/1.0" })).toBe(
        "no-contact",
      );
      expect(
        yield* reasonOf({ token: "ExampleBot", userAgent: "ExampleBot/1.0", from: "nobody" }),
      ).toBe("from");
    }),
  );
});

const withConfig = (values: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(values));

describe("Identity.fromConfig", () => {
  it.effect("reads the prefixed keys", () =>
    Effect.gen(function* () {
      const identity = yield* Identity.fromConfig("BOT_").pipe(
        withConfig({
          BOT_TOKEN: "ExampleBot",
          BOT_USER_AGENT: "ExampleBot/1 (+https://example.com)",
        }),
      );
      expect(identity.userAgent).toBe("ExampleBot/1 (+https://example.com)");
      const withFrom = yield* Identity.fromConfig().pipe(
        withConfig({
          CRAWLER_TOKEN: "ExampleBot",
          CRAWLER_USER_AGENT: "ExampleBot/1",
          CRAWLER_FROM: "ops@example.com",
        }),
      );
      expect(withFrom.from).toStrictEqual(Option.some("ops@example.com"));
    }),
  );

  it.effect("fails on a missing key and on an identity make refuses", () =>
    Effect.gen(function* () {
      const missing = yield* Effect.flip(
        Identity.fromConfig().pipe(withConfig({ CRAWLER_TOKEN: "ExampleBot" })),
      );
      expect(missing._tag).toBe("ConfigError");
      const refused = yield* Effect.flip(
        Identity.fromConfig().pipe(
          withConfig({ CRAWLER_TOKEN: "ExampleBot", CRAWLER_USER_AGENT: "ExampleBot/1" }),
        ),
      );
      expect(refused._tag).toBe("InvalidIdentity");
    }),
  );
});
