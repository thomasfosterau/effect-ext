/**
 * Compile-time assertions for the JSON Feed input shapes: an item needs
 * `content_html` or `content_text`, an author at least one member. Every
 * binding is exported so an unused-local error can never stand in for the
 * assertion a directive expects.
 */
import type { JsonFeedAuthor, JsonFeedEntry } from "@thomasfosterau/effect-ext/JsonFeed";
import { UrlPath } from "@thomasfosterau/effect-ext/UrlPath";

export const html: JsonFeedEntry = { path: UrlPath.make("/a"), contentHtml: "<p>A</p>" };
export const text: JsonFeedEntry = { path: UrlPath.make("/a"), contentText: "A" };

// @ts-expect-error — an entry with no content.
export const noContent: JsonFeedEntry = { path: UrlPath.make("/a"), title: "A" };

export const named: JsonFeedAuthor = { name: "Ada" };
export const linked: JsonFeedAuthor = { url: "/ada" };
export const pictured: JsonFeedAuthor = { avatar: "/ada.png" };

// @ts-expect-error — an author with no member.
export const empty: JsonFeedAuthor = {};
