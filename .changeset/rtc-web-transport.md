---
"@thomasfosterau/effect-platform-browser": minor
"@thomasfosterau/effect-platform-worker-shared": minor
---

Add WebRTC and WebTransport.

- `Rtc` (browser): peer connections that close with their scope, `perfectNegotiation` over any signalling, and data channels as `effect/socket` `Socket`s, which `SocketApi` speaks over.
- `WebTransport` (worker-shared): a session with an HTTP/3 server, its streams as `Stream`s and `Sink`s, and datagrams.
- `BrowserTesting` gains `TestRtc`, two or more peers in one process, and `TestWebTransport`, an in-memory server.
