/**
 * Unit tests for the SEC-CSRF-001 cross-origin mutation guard: the Web
 * adapter, exactly as a front door applies it, the `HttpServerRequest` form,
 * and the centralised predicate an API applies to every route alike.
 *
 * `Origin` is a forbidden header name per the Fetch spec, so the test
 * environment's `Request`/`Headers` polyfill silently drops it when passed
 * via the `Request` constructor's `headers` init (it does not on a real
 * inbound Workers request, which is exactly what this guard reads in
 * production) — set it via `Headers#set` on the already-constructed request
 * instead, which the polyfill does not filter.
 */
import { assert, describe, expect, it } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Headers from "effect/http/Headers";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { Origin } from "@thomasfosterau/effect-ext/Origin";
import {
  CROSS_ORIGIN_REJECTED,
  crossOriginMutationRejection,
  crossOriginMutationRejectionWeb,
  jsonApiErrorResponse,
  jsonApiErrorResponseWeb,
  isCrossOrigin,
  isCrossOriginRejected,
  isCrossOriginRejectedWeb,
} from "@thomasfosterau/effect-ext/Web";

const ORIGIN = Origin.make("https://thomasfoster.au");

function requestWithOrigin(method: string, origin: Option.Option<string>): Request {
  const request = new Request(`${ORIGIN}/posts`, { method });
  if (Option.isSome(origin)) {
    request.headers.set("origin", origin.value);
  }
  return request;
}

describe("crossOriginMutationRejectionWeb", () => {
  it("rejects a cross-origin mutation with a 403 problem by default", async () => {
    const request = requestWithOrigin("POST", Option.some("https://evil.example"));

    const rejection = crossOriginMutationRejectionWeb(request, ORIGIN);

    assert(Option.isSome(rejection));
    expect(rejection.value.status).toBe(403);
    expect(rejection.value.headers.get("cache-control")).toBe("private, no-store");
    expect(rejection.value.headers.get("content-type")).toBe("application/problem+json");
    expect(await rejection.value.json()).toStrictEqual({
      type: "about:blank",
      status: 403,
      title: "Forbidden",
      detail: "Cross-origin request rejected.",
    });
  });

  it("answers with the caller's rejection, stamped private, no-store", async () => {
    const request = requestWithOrigin("POST", Option.some("https://evil.example"));

    const rejection = crossOriginMutationRejectionWeb(request, ORIGIN, {
      reject: () => jsonApiErrorResponseWeb(CROSS_ORIGIN_REJECTED),
    });

    expect(Option.isSome(rejection)).toBe(true);
    expect(Option.map(rejection, (response) => response.status)).toStrictEqual(Option.some(403));
    expect(
      Option.map(rejection, (response) => response.headers.get("cache-control")),
    ).toStrictEqual(Option.some("private, no-store"));
    const body = await Option.getOrElse(
      Option.map(rejection, (response) => response.json()),
      () => Promise.resolve({ errors: [] }),
    );
    expect(body).toMatchObject({ errors: [{ code: "auth.forbidden" }] });
  });

  it("derives the expected origin from the request URL by default", () => {
    const request = requestWithOrigin("POST", Option.some("https://evil.example"));
    expect(Option.isSome(crossOriginMutationRejectionWeb(request))).toBe(true);
    expect(
      crossOriginMutationRejectionWeb(requestWithOrigin("POST", Option.some(ORIGIN))),
    ).toStrictEqual(Option.none());
  });

  it("lets a same-origin mutating request through (None = forward)", () => {
    const request = requestWithOrigin("POST", Option.some(ORIGIN));

    expect(crossOriginMutationRejectionWeb(request, ORIGIN)).toStrictEqual(Option.none());
  });

  it("lets a mutating request with no Origin header through (non-browser clients)", () => {
    const request = requestWithOrigin("POST", Option.none());

    expect(crossOriginMutationRejectionWeb(request, ORIGIN)).toStrictEqual(Option.none());
  });

  it("lets a cross-origin read (non-mutating method) through untouched", () => {
    const request = requestWithOrigin("GET", Option.some("https://evil.example"));

    expect(crossOriginMutationRejectionWeb(request, ORIGIN)).toStrictEqual(Option.none());
  });
  it("rejects every unsafe method, extension methods included, and passes only the safe ones", () => {
    const evil = Option.some("https://evil.example");
    // The guard fails closed: an allow-list of write methods would let any
    // other method a router accepts skip the check.
    Array.forEach(["MKCOL", "LOCK", "PROPPATCH", "PURGE", "QUERY"], (method) => {
      expect(
        Option.isSome(crossOriginMutationRejectionWeb(requestWithOrigin(method, evil), ORIGIN)),
        method,
      ).toBe(true);
      expect(
        Option.isSome(
          crossOriginMutationRejection(
            HttpServerRequest.fromWeb(requestWithOrigin(method, evil)),
            ORIGIN,
          ),
        ),
        method,
      ).toBe(true);
    });
    Array.forEach(["GET", "HEAD", "OPTIONS"], (method) => {
      expect(
        crossOriginMutationRejectionWeb(requestWithOrigin(method, evil), ORIGIN),
      ).toStrictEqual(Option.none());
    });
  });
});

describe("crossOriginMutationRejection (HttpServerRequest)", () => {
  it("rejects a cross-origin mutation with a stamped 403 problem by default", () => {
    const request = HttpServerRequest.fromWeb(
      requestWithOrigin("PATCH", Option.some("https://evil.example")),
    );

    const rejection = crossOriginMutationRejection(request, ORIGIN);

    assert(Option.isSome(rejection));
    expect(rejection.value.status).toBe(403);
    expect(Headers.get(rejection.value.headers, "cache-control")).toStrictEqual(
      Option.some("private, no-store"),
    );
    expect(Headers.get(rejection.value.headers, "content-type")).toStrictEqual(
      Option.some("application/problem+json"),
    );
  });

  it("answers with the caller's JSON:API rejection when given one", async () => {
    const request = HttpServerRequest.fromWeb(
      requestWithOrigin("PATCH", Option.some("https://evil.example")),
    );

    const rejection = crossOriginMutationRejection(request, ORIGIN, {
      reject: () => jsonApiErrorResponse(CROSS_ORIGIN_REJECTED),
    });

    assert(Option.isSome(rejection));
    const response = rejection.value;
    expect(response.status).toBe(403);
    expect(Headers.get(response.headers, "cache-control")).toStrictEqual(
      Option.some("private, no-store"),
    );
    expect(Headers.get(response.headers, "content-type")).toStrictEqual(
      Option.some("application/vnd.api+json"),
    );
    expect(await HttpServerResponse.toWeb(response).json()).toMatchObject({
      errors: [{ code: "auth.forbidden" }],
    });
  });

  it("passes same-origin, originless and non-mutating requests", () => {
    expect(
      crossOriginMutationRejection(
        HttpServerRequest.fromWeb(requestWithOrigin("POST", Option.some(ORIGIN))),
        ORIGIN,
      ),
    ).toStrictEqual(Option.none());
    expect(
      crossOriginMutationRejection(
        HttpServerRequest.fromWeb(requestWithOrigin("DELETE", Option.none())),
        ORIGIN,
      ),
    ).toStrictEqual(Option.none());
    expect(
      crossOriginMutationRejection(
        HttpServerRequest.fromWeb(requestWithOrigin("GET", Option.some("https://evil.example"))),
        ORIGIN,
      ),
    ).toStrictEqual(Option.none());
  });
});

describe("isCrossOriginRejected (the centralised per-route predicate)", () => {
  it("refuses a present, foreign Origin and passes an absent or own one", () => {
    expect(
      isCrossOriginRejected(
        HttpServerRequest.fromWeb(requestWithOrigin("POST", Option.some("https://evil.example"))),
        ORIGIN,
      ),
    ).toBe(true);
    expect(
      isCrossOriginRejected(
        HttpServerRequest.fromWeb(requestWithOrigin("POST", Option.some(ORIGIN))),
        ORIGIN,
      ),
    ).toBe(false);
    expect(
      isCrossOriginRejected(
        HttpServerRequest.fromWeb(requestWithOrigin("POST", Option.none())),
        ORIGIN,
      ),
    ).toBe(false);
  });

  it("is method-agnostic: the caller decides which routes it guards", () => {
    expect(
      isCrossOriginRejected(
        HttpServerRequest.fromWeb(requestWithOrigin("GET", Option.some("https://evil.example"))),
        ORIGIN,
      ),
    ).toBe(true);
    expect(isCrossOrigin(Option.some("https://evil.example"), ORIGIN)).toBe(true);
    expect(isCrossOrigin(Option.none(), ORIGIN)).toBe(false);
  });
});

describe("isCrossOriginRejectedWeb (the predicate over a Fetch Request)", () => {
  it("refuses a real Fetch Request carrying a foreign Origin", () => {
    const request = requestWithOrigin("POST", Option.some("https://evil.example"));
    expect(request.headers).toBeInstanceOf(globalThis.Headers);
    expect(isCrossOriginRejectedWeb(request, ORIGIN)).toBe(true);
    expect(isCrossOriginRejectedWeb(request)).toBe(true);
  });

  it("passes an own or absent Origin, with the expected origin explicit or derived", () => {
    expect(isCrossOriginRejectedWeb(requestWithOrigin("POST", Option.some(ORIGIN)), ORIGIN)).toBe(
      false,
    );
    expect(isCrossOriginRejectedWeb(requestWithOrigin("POST", Option.some(ORIGIN)))).toBe(false);
    expect(isCrossOriginRejectedWeb(requestWithOrigin("POST", Option.none()))).toBe(false);
  });

  it("refuses the opaque origin a sandboxed page sends, even against an opaque request URL", () => {
    const request = new Request("data:,x", { method: "POST" });
    request.headers.set("origin", "null");
    expect(isCrossOriginRejectedWeb(request)).toBe(true);
    expect(isCrossOriginRejectedWeb(requestWithOrigin("POST", Option.some("null")))).toBe(true);
  });

  it("is method-agnostic, like isCrossOriginRejected", () => {
    expect(
      isCrossOriginRejectedWeb(requestWithOrigin("GET", Option.some("https://evil.example"))),
    ).toBe(true);
  });
});
