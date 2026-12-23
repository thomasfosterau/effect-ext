---
"@thomasfosterau/effect-platform-worker-shared": minor
"@thomasfosterau/effect-platform-browser": minor
---

Add `Compression`, `Blobs` and `DataTransfer`.

- `Compression.compress` and `Compression.decompress` run a byte stream through the platform's gzip, deflate or raw deflate, in a window or a worker. A `CompressionError` says whether the format is unsupported or the bytes are corrupt or truncated, and `Compression.supported` tests a format.
- `Blobs.objectUrl` makes an object URL that is revoked when its scope closes. `Blobs.stream` reads a blob's bytes, and `Blobs.fromStream` collects a byte stream into a `Blob`.
- `DataTransfer.dragSource` makes an element draggable for a scope and fills each drag. `DataTransfer.pastes` and `DataTransfer.copies` read and answer clipboard events, and `DataTransfer.clipboardSupports` tests a clipboard type.
