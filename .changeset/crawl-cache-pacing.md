---
"@thomasfosterau/effect-ext": minor
---

Crawl: the polite client holds a global concurrency slot only while a request is in flight, so one origin's crawl delay no longer blocks others, and drops idle per-origin semaphores. The HTTP cache no longer stores `206` responses or serves `Range` requests, stores only responses it can reuse (a validator alone no longer makes a status storable), and its memory store is an LRU bounded by `maxBytes` (`DEFAULT_MEMORY_MAX_BYTES`, 32 MiB) as well as entries. The in-memory robots cache sweeps expired origins, and buffered bodies are no longer copied twice.
