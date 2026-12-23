---
"@thomasfosterau/effect-platform-worker-shared": minor
"@thomasfosterau/effect-platform-browser": minor
---

Add `PageLifecycle`, `StorageEvents` and `StorageBuckets`.

- `PageLifecycle` follows a page into and out of the back/forward cache, and through Chromium's freeze and resume. `onHide` starts a flush inside the event, and `refreshOnRestore` runs an effect again when a page is restored. `Browser.layer` provides it, and `TestPageLifecycle` is its double.
- `StorageEvents.changes` streams what other tabs write to `localStorage` or `sessionStorage`, and `StorageEvents.keyValueStoreChanges` decodes one key with a schema. `TestStorageEvents` is its double.
- `StorageBuckets.open` opens a named bucket with its own IndexedDB, caches and file system. Where the browser has no buckets it answers with the origin's default storage.
