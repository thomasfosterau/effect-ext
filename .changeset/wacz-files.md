---
"@thomasfosterau/effect-ext": minor
---

`Wacz` reads and writes WACZ 1.1.1 files, the ZIP of WARC data, index, pages and hashes that `replayweb.page` and the Webrecorder tools use. `Wacz.read` checks every hash and reaches any record by its index entry; `Wacz.write` packs `Warc` records and a list of pages.
