---
"@thomasfosterau/effect-ext": minor
---

Add `AsyncApi` and `SocketApi`. `AsyncApi.fromRpcGroup` describes an Effect `RpcGroup` and its JSON wire protocol as an AsyncAPI 3 document, and `AsyncApi.fromSocketApi` describes `SocketApi` contracts: typed client and server messages for a socket endpoint, with `SocketApi.client` and `SocketApi.server` giving each side a schema-checked connection over an Effect `Socket`.
