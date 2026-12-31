/**
 * `@thomasfosterau/effect-ext/Mime` — MIME types, MIME sniffing and `data:`
 * URLs, after the WHATWG MIME Sniffing and Fetch standards.
 *
 * - `MimeType` — parse and serialise `type/subtype;name=value`, its
 *   essence and parameters, and a `Schema`.
 * - `MediaType` — a MIME type kept as a string, branded and in one spelling.
 * - `Sniff` — what a resource is from its leading bytes and supplied
 *   type: images, audio and video, fonts, archives, HTML / XML / PDF, and
 *   text or binary, extensible with custom signatures.
 * - `Extension` — a curated extension ↔ MIME type table with a hook for
 *   custom entries.
 * - `DataUrl` — the `data:` URL processor: MIME type and body bytes.
 *
 * @since 0.1.0
 */
export * as DataUrl from "./mime/data-url.ts";
export * as Extension from "./mime/extension.ts";
export * as MediaType from "./mime/media-type.ts";
export * as MimeType from "./mime/mime-type.ts";
export * as Sniff from "./mime/sniff.ts";
