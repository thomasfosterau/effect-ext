/**
 * What the browser reports about the page or worker, as a stream: content
 * security policy violations, deprecated features in use, and requests it
 * stepped in to block. {@link layerLogger} sends them to Effect's logger.
 *
 * {@link Reporting} is a context reference that defaults, on first read, to
 * the ambient `ReportingObserver`.
 *
 * @since 0.15.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import type * as LogLevel from "effect/LogLevel";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { observer } from "./PlatformAdapter.ts";

/**
 * The types of report a page can observe. An agent sends only some of them:
 * Firefox and WebKit were seen to send none for a policy set by a `<meta>`,
 * though they fire `securitypolicyviolation` events for it.
 *
 * @since 0.15.0
 * @category models
 */
export type ReportType =
  | "csp-violation"
  | "deprecation"
  | "intervention"
  | "coep"
  | "coop"
  | "permissions-policy-violation"
  | "integrity-violation";

/**
 * Where in the source it happened, where the agent knows.
 *
 * @since 0.15.0
 * @category models
 */
export interface SourceLocation {
  readonly sourceFile: Option.Option<string>;
  readonly lineNumber: Option.Option<number>;
  readonly columnNumber: Option.Option<number>;
}

/**
 * Something the page's content security policy blocked, or would have
 * (`disposition: "report"`). `blockedURL` is a URL, or a word such as
 * `"inline"` or `"eval"`.
 *
 * @since 0.15.0
 * @category models
 */
export interface CspViolationReport {
  readonly _tag: "CspViolation";
  readonly type: "csp-violation";
  readonly url: string;
  readonly body: SourceLocation & {
    readonly blockedURL: Option.Option<string>;
    readonly effectiveDirective: Option.Option<string>;
    readonly disposition: Option.Option<string>;
    readonly originalPolicy: Option.Option<string>;
    readonly sample: Option.Option<string>;
  };
}

/**
 * A feature in use that the agent will remove.
 *
 * @since 0.15.0
 * @category models
 */
export interface DeprecationReport {
  readonly _tag: "Deprecation";
  readonly type: "deprecation";
  readonly url: string;
  readonly body: SourceLocation & {
    readonly id: Option.Option<string>;
    readonly message: Option.Option<string>;
  };
}

/**
 * Something the agent refused to do for the page, to protect the user.
 *
 * @since 0.15.0
 * @category models
 */
export interface InterventionReport {
  readonly _tag: "Intervention";
  readonly type: "intervention";
  readonly url: string;
  readonly body: SourceLocation & {
    readonly id: Option.Option<string>;
    readonly message: Option.Option<string>;
  };
}

/**
 * A report of any other type, its body as the agent gave it.
 *
 * @since 0.15.0
 * @category models
 */
export interface OtherReport {
  readonly _tag: "Other";
  readonly type: string;
  readonly url: string;
  readonly body: unknown;
}

/**
 * One report.
 *
 * @since 0.15.0
 * @category models
 */
export type Report = CspViolationReport | DeprecationReport | InterventionReport | OtherReport;

/**
 * The fields of a platform report's body this module reads. Which of them it
 * has depends on the report's type.
 */
interface ReportBodyLike {
  readonly sourceFile?: string | null;
  readonly lineNumber?: number | null;
  readonly columnNumber?: number | null;
  readonly id?: string | null;
  readonly message?: string | null;
  readonly blockedURL?: string | null;
  readonly effectiveDirective?: string | null;
  readonly disposition?: string | null;
  readonly originalPolicy?: string | null;
  readonly sample?: string | null;
}

/**
 * The slice of a platform `Report` this module reads. The DOM types call
 * every field optional.
 *
 * @since 0.15.0
 * @category models
 */
export interface ReportLike {
  readonly type?: string;
  readonly url?: string;
  readonly body?: object | null;
}

/**
 * What a `ReportingObserver`'s constructor takes besides its callback.
 *
 * @since 0.15.0
 * @category models
 */
export interface ReportingObserverOptions {
  readonly types?: Array<string>;
  readonly buffered: boolean;
}

/**
 * The slice of the `ReportingObserver` constructor this module calls.
 *
 * @since 0.15.0
 * @category models
 */
export type ReportingObserverConstructorLike = new (
  callback: (reports: ReadonlyArray<ReportLike>) => void,
  options: ReportingObserverOptions,
) => { observe(): void; disconnect(): void };

/**
 * What {@link reports} takes: `buffered` (default `true`) starts with the
 * reports raised before the stream ran, as far back as the agent keeps them.
 *
 * @since 0.15.0
 * @category models
 */
export interface ReportsOptions {
  readonly buffered?: boolean;
}

/**
 * The operations {@link Reporting} offers.
 *
 * @since 0.15.0
 * @category services
 */
export interface ReportingService {
  /** Whether the agent has a `ReportingObserver`. */
  readonly supported: boolean;
  /** Each report of these types (default all), for as long as the stream runs. */
  readonly reports: (
    types?: ReadonlyArray<ReportType>,
    options?: ReportsOptions,
  ) => Stream.Stream<Report>;
}

/** A field that says something: the platform has `""` where it has nothing to say. */
const text = (value: string | null | undefined): Option.Option<string> =>
  Option.filter(Option.fromNullishOr(value), String.isNonEmpty);

const location = (body: ReportBodyLike): SourceLocation => ({
  sourceFile: text(body.sourceFile),
  lineNumber: Option.fromNullishOr(body.lineNumber),
  columnNumber: Option.fromNullishOr(body.columnNumber),
});

const notice = (body: ReportBodyLike) => ({
  ...location(body),
  id: text(body.id),
  message: text(body.message),
});

const violation = (body: ReportBodyLike): CspViolationReport["body"] => ({
  ...location(body),
  blockedURL: text(body.blockedURL),
  effectiveDirective: text(body.effectiveDirective),
  disposition: text(body.disposition),
  originalPolicy: text(body.originalPolicy),
  sample: text(body.sample),
});

const toReport = ({ type = "", url = "", body }: ReportLike): Report => {
  const fields: ReportBodyLike = body ?? {};
  return Match.value(type).pipe(
    Match.withReturnType<Report>(),
    Match.when("csp-violation", (known) => ({
      _tag: "CspViolation",
      type: known,
      url,
      body: violation(fields),
    })),
    Match.when("deprecation", (known) => ({
      _tag: "Deprecation",
      type: known,
      url,
      body: notice(fields),
    })),
    Match.when("intervention", (known) => ({
      _tag: "Intervention",
      type: known,
      url,
      body: notice(fields),
    })),
    Match.orElse((other) => ({ _tag: "Other", type: other, url, body })),
  );
};

/**
 * Builds a {@link ReportingService} over a `ReportingObserver`; without one,
 * there are no reports.
 *
 * @example
 * ```ts
 * import { make } from "@thomasfosterau/effect-platform-worker-shared/Reporting"
 *
 * console.log(make().supported) // false
 * ```
 *
 * @since 0.15.0
 * @category constructors
 */
export const make = (Observer?: ReportingObserverConstructorLike): ReportingService => ({
  supported: Observer !== undefined,
  reports: (types, { buffered = true } = {}) =>
    Observer === undefined
      ? Stream.empty
      : observer<ReportLike, unknown>((deliver) => {
          const self = new Observer(
            deliver,
            types === undefined ? { buffered } : { buffered, types: [...types] },
          );
          self.observe();
          return self;
        }, identity).pipe(Stream.orDie, Stream.flattenIterable, Stream.map(toReport)),
});

/**
 * The agent's reports. Defaults to the ambient `ReportingObserver`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Reporting } from "@thomasfosterau/effect-platform-worker-shared/Reporting"
 *
 * Effect.runPromise(Reporting.useSync((reporting) => reporting.supported)).then(console.log)
 * // false under Node
 * ```
 *
 * @since 0.15.0
 * @category references
 */
export const Reporting: Context.Reference<ReportingService> = /*#__PURE__*/ Context.Reference(
  "@thomasfosterau/effect-platform-worker-shared/Reporting",
  {
    defaultValue: () => {
      const scope: Partial<Pick<typeof globalThis, "ReportingObserver">> = globalThis;
      return make(scope.ReportingObserver);
    },
  },
);

/**
 * Each report of these types (default all): those raised before the stream
 * ran first, unless `buffered: false`. The stream is empty where the agent
 * has no `ReportingObserver`.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as Stream from "effect/Stream"
 * import { reports } from "@thomasfosterau/effect-platform-worker-shared/Reporting"
 *
 * const program = reports(["deprecation"]).pipe(
 *   Stream.runForEach((report) => Effect.log(report.body)),
 * )
 * Effect.runPromise(program).then(() => console.log("done")) // "done" at once under Node
 * ```
 *
 * @since 0.15.0
 * @category accessors
 */
export const reports = (
  types?: ReadonlyArray<ReportType>,
  options?: ReportsOptions,
): Stream.Stream<Report> =>
  Stream.unwrap(Reporting.useSync((reporting) => reporting.reports(types, options)));

const place = ({ sourceFile, lineNumber, columnNumber }: SourceLocation) =>
  Record.getSomes<string, string | number>({ sourceFile, lineNumber, columnNumber });

const logNotice = ({ type, url, body }: DeprecationReport | InterventionReport) => ({
  message: Option.getOrElse(body.message, () => type),
  annotations: { type, url, ...Record.getSomes({ id: body.id }), ...place(body) },
});

/** A report's log line, annotated with the body's fields that say something. */
const logLine = Match.typeTags<Report>()({
  CspViolation: ({ type, url, body }) => {
    const { blockedURL, effectiveDirective, disposition, sample } = body;
    return {
      message: "content security policy violation",
      annotations: {
        type,
        url,
        ...Record.getSomes({ blockedURL, effectiveDirective, disposition, sample }),
        ...place(body),
      },
    };
  },
  Deprecation: logNotice,
  Intervention: logNotice,
  Other: ({ type, url, body }) => ({ message: type, annotations: { type, url, body } }),
});

/**
 * What {@link layerLogger} takes: which `types` to log (default all), and the
 * `level` to log them at (default `"Warn"`).
 *
 * @since 0.15.0
 * @category models
 */
export interface LoggerOptions {
  readonly types?: ReadonlyArray<ReportType>;
  readonly level?: LogLevel.Severity;
}

/**
 * Logs each report for as long as the layer lives, those raised before it
 * was built included. The type, the page's URL and what the body says (the
 * blocked URL of a policy violation, the line of a deprecated call) are
 * annotations.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { layerLogger } from "@thomasfosterau/effect-platform-worker-shared/Reporting"
 *
 * const program = Effect.log("the app").pipe(
 *   Effect.provide(layerLogger({ types: ["csp-violation"], level: "Error" })),
 * )
 * Effect.runPromise(program)
 * ```
 *
 * @since 0.15.0
 * @category layers
 */
export const layerLogger = (options?: LoggerOptions): Layer.Layer<never> =>
  Layer.effectDiscard(
    Effect.forkScoped(
      Stream.runForEach(reports(options?.types), (report) => {
        const { message, annotations } = logLine(report);
        return Effect.annotateLogs(
          Effect.logWithLevel(options?.level ?? "Warn")(message),
          annotations,
        );
      }),
      { startImmediately: true },
    ),
  );
