/**
 * The reporting contract over Chromium's own, plus a deprecation. Playwright's
 * Firefox and WebKit have a `ReportingObserver` but give it no violation of a
 * policy set by a `<meta>`, the only kind a test page can set for itself.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Reporting } from "@thomasfosterau/effect-platform-worker-shared";
import { reportingContract } from "../contract/Reporting.contract.ts";

/** Only Chromium has a `PressureObserver`. */
const chromium = "PressureObserver" in globalThis;

/** Gives this page (the test's own frame) a policy, and breaks it. */
const violate = Effect.callback<void>((resume) => {
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "img-src 'none'";
  document.head.append(policy);
  document.addEventListener("securitypolicyviolation", () => resume(Effect.void), { once: true });
  const image = new Image();
  image.src = "/blocked.png";
});

describe.runIf(chromium)("Reporting", () => {
  reportingContract("browser", Layer.empty, violate);
});

describe.skipIf("ReportingObserver" in globalThis)("Reporting in a browser without it", () => {
  it.live("has no reports", () =>
    Effect.gen(function* () {
      expect(yield* Stream.runCollect(Reporting.reports())).toStrictEqual([]);
    }),
  );
});

describe.runIf(chromium)("Reporting in Chromium", () => {
  it.live("has the deprecated call made before the stream ran", () =>
    Effect.gen(function* () {
      yield* Effect.sync(() => {
        const request = new XMLHttpRequest();
        request.open("GET", "/", false);
        request.send();
      });
      const report = yield* Stream.runHead(Reporting.reports(["deprecation"], { buffered: true }));
      expect(Option.map(report, ({ type }) => type)).toStrictEqual(Option.some("deprecation"));
    }),
  );
});
