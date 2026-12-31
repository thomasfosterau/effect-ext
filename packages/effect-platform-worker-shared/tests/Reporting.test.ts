import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Stream from "effect/Stream";
import * as Reporting from "@thomasfosterau/effect-platform-worker-shared/Reporting";

const PAGE = "https://example.com/";

/** An agent that already has these reports, and says how it was observed. */
const agent = (reports: ReadonlyArray<Reporting.ReportLike>) => {
  const calls: Array<unknown> = [];
  const service = Reporting.make(
    class {
      readonly #deliver: (reports: ReadonlyArray<Reporting.ReportLike>) => void;
      constructor(
        deliver: (reports: ReadonlyArray<Reporting.ReportLike>) => void,
        options: Reporting.ReportingObserverOptions,
      ) {
        this.#deliver = deliver;
        calls.push(options);
      }
      observe(): void {
        this.#deliver(reports);
      }
      disconnect(): void {
        calls.push("disconnect");
      }
    },
  );
  return { calls, service };
};

const violation = {
  type: "csp-violation",
  url: PAGE,
  body: {
    blockedURL: "https://ads.example/x.js",
    effectiveDirective: "script-src-elem",
    disposition: "enforce",
    originalPolicy: "script-src 'self'",
    sample: "",
    sourceFile: null,
    lineNumber: 3,
    columnNumber: null,
  },
};

describe("Reporting.reports", () => {
  it.effect("reads each body it knows, and leaves the others as they came", () =>
    Effect.gen(function* () {
      const other = { type: "document-policy-violation", url: PAGE, body: { policyId: "x" } };
      const { calls, service } = agent([
        violation,
        { type: "deprecation", url: PAGE, body: { id: "Old", message: "Old is old." } },
        { type: "intervention", url: PAGE, body: null },
        other,
      ]);
      const reports = yield* Reporting.reports().pipe(
        Stream.take(4),
        Stream.runCollect,
        Effect.provideService(Reporting.Reporting, service),
      );
      const place = {
        sourceFile: Option.none(),
        lineNumber: Option.none(),
        columnNumber: Option.none(),
      };
      expect(reports).toStrictEqual([
        {
          _tag: "CspViolation",
          type: "csp-violation",
          url: PAGE,
          body: {
            ...place,
            lineNumber: Option.some(3),
            blockedURL: Option.some("https://ads.example/x.js"),
            effectiveDirective: Option.some("script-src-elem"),
            disposition: Option.some("enforce"),
            originalPolicy: Option.some("script-src 'self'"),
            sample: Option.none(),
          },
        },
        {
          _tag: "Deprecation",
          type: "deprecation",
          url: PAGE,
          body: { ...place, id: Option.some("Old"), message: Option.some("Old is old.") },
        },
        {
          _tag: "Intervention",
          type: "intervention",
          url: PAGE,
          body: { ...place, id: Option.none(), message: Option.none() },
        },
        { _tag: "Other", ...other },
      ]);
      expect(calls).toStrictEqual([{ buffered: true }, "disconnect"]);
    }),
  );

  it.effect("takes a report with nothing in it", () =>
    Effect.gen(function* () {
      const { service } = agent([{}]);
      expect(yield* Stream.runHead(service.reports())).toStrictEqual(
        Option.some({ _tag: "Other", type: "", url: "", body: undefined }),
      );
    }),
  );

  it.effect("asks for the types it is given, and only new ones when told to", () =>
    Effect.gen(function* () {
      const { calls, service } = agent([violation]);
      yield* Stream.runHead(service.reports(["csp-violation"], { buffered: false }));
      expect(calls[0]).toStrictEqual({ buffered: false, types: ["csp-violation"] });
    }),
  );

  it.effect("has none without the API", () =>
    Effect.gen(function* () {
      expect(yield* Stream.runCollect(Reporting.make().reports())).toStrictEqual([]);
    }),
  );
});

/** What the layer logs of `reports` with `options`. */
const logged = (reports: ReadonlyArray<Reporting.ReportLike>, options?: Reporting.LoggerOptions) =>
  Effect.gen(function* () {
    const lines: Array<unknown> = [];
    const logger = Logger.make(({ message, logLevel, fiber }) => {
      lines.push([logLevel, message, fiber.getRef(References.CurrentLogAnnotations)]);
    });
    yield* Effect.yieldNow.pipe(
      Effect.provide(Reporting.layerLogger(options)),
      Effect.provideService(Reporting.Reporting, agent(reports).service),
      Effect.provide(Logger.layer([logger])),
    );

    return lines;
  });

describe("Reporting.layerLogger", () => {
  it.effect("annotates a violation with what was blocked, and where", () =>
    Effect.gen(function* () {
      expect(yield* logged([violation], { level: "Error" })).toStrictEqual([
        [
          "Error",
          ["content security policy violation"],
          {
            type: "csp-violation",
            url: PAGE,
            blockedURL: "https://ads.example/x.js",
            effectiveDirective: "script-src-elem",
            disposition: "enforce",
            lineNumber: 3,
          },
        ],
      ]);
    }),
  );

  it.effect("says what the agent said, or the report's type", () =>
    Effect.gen(function* () {
      const lines = yield* logged([
        { type: "deprecation", url: PAGE, body: { id: "Old", message: "Old is old." } },
        { type: "intervention", url: PAGE, body: null },
        { type: "coep", url: PAGE, body: { type: "corp" } },
      ]);
      expect(lines).toStrictEqual([
        ["Warn", ["Old is old."], { type: "deprecation", url: PAGE, id: "Old" }],
        ["Warn", ["intervention"], { type: "intervention", url: PAGE }],
        ["Warn", ["coep"], { type: "coep", url: PAGE, body: { type: "corp" } }],
      ]);
    }),
  );
});
