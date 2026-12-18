---
"@thomasfosterau/effect-ext": minor
---

`Web`: the cross-origin mutation guard takes its rejection as a parameter. `crossOriginMutationRejection(request, expectedOrigin, { reject })` and `crossOriginMutationRejectionWeb(request, expectedOrigin, { reject })` now answer, by default, with an RFC 9457 problem (`CROSS_ORIGIN_PROBLEM`, `application/problem+json`, from Effect's `ProblemDetails`) instead of a JSON:API document with fixed application codes. **Breaking:** a JSON:API app that relied on the old body passes it explicitly: `{ reject: () => jsonApiErrorResponseWeb(CROSS_ORIGIN_REJECTED) }`. The response is still stamped `private, no-store`. `isUnsafeMethod` and `isMutatingMethod` move to their own module; their import path through `Web` is unchanged.
