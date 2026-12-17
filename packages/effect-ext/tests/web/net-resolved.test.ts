import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { checkUrlResolved, HostResolver } from "@thomasfosterau/effect-ext/Net";
import { layerResolver } from "@thomasfosterau/effect-ext/NetNode";

const answering = (answers: Record<string, ReadonlyArray<string>>) => {
  const asked: Array<string> = [];
  const resolver = HostResolver.of({
    resolve: (host) => {
      asked.push(host);
      return Effect.succeed(answers[host] ?? []);
    },
  });
  return { asked, resolver };
};

describe("checkUrlResolved", () => {
  it.effect("refuses a name when any address it resolves to is blocked", () =>
    Effect.gen(function* () {
      const { resolver } = answering({
        "mixed.example": ["93.184.216.34", "10.0.0.5"],
        "v6.example": ["2606:4700:4700::1111", "fe80::1"],
        "public.example": ["93.184.216.34", "2606:4700:4700::1111"],
      });
      const check = (url: string) =>
        checkUrlResolved(url).pipe(Effect.provideService(HostResolver, resolver));
      const mixed = yield* Effect.flip(check("https://mixed.example/"));
      expect(mixed.reason).toBe("blocked-host");
      expect(mixed.message).toBe("blocked host 'mixed.example' (resolves to 10.0.0.5)");
      expect((yield* Effect.flip(check("https://v6.example/"))).reason).toBe("blocked-host");
      expect((yield* check("https://public.example/a")).href).toBe("https://public.example/a");
      expect((yield* Effect.flip(check("https://nowhere.example/"))).reason).toBe("unresolved");
    }),
  );

  it.effect("runs the lexical check first and never resolves an IP literal", () =>
    Effect.gen(function* () {
      const { asked, resolver } = answering({});
      const check = (url: string) =>
        checkUrlResolved(url).pipe(Effect.provideService(HostResolver, resolver));
      expect((yield* Effect.flip(check("http://localhost/"))).reason).toBe("blocked-host");
      expect((yield* check("http://93.184.216.34/")).hostname).toBe("93.184.216.34");
      expect((yield* check("http://[2606:4700:4700::1111]/")).hostname).toBe(
        "[2606:4700:4700::1111]",
      );
      expect(asked).toStrictEqual([]);
    }),
  );
});

describe("NetNode.layerResolver", () => {
  it.effect("resolves through the system resolver", () =>
    Effect.gen(function* () {
      const resolver = yield* HostResolver;
      // `localhost` resolves locally, with no network.
      const addresses = yield* resolver.resolve("localhost");
      expect(addresses.length).toBeGreaterThan(0);
    }).pipe(Effect.provide(layerResolver)),
  );
});
