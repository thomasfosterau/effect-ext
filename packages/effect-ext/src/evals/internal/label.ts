/** How reports name a case. Not part of the public API. */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { CaseResult } from "../Result.ts";

const MAX_LENGTH = 80;

const encodeJson = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeOption(Schema.fromJsonString(Schema.Json));

type WithGolden = Pick<CaseResult, "golden">;

/** A case's golden as a JSON report would hold it, so that it equals the one read back from a report. */
export const goldenJson = ({ golden }: WithGolden): Schema.Json =>
  encodeJson(golden).pipe(
    Option.flatMap(decodeJson),
    Option.getOrElse(() => String(golden)),
  );

const shorten = (text: string): string => {
  const line = text.replace(/\s+/gu, " ").trim();
  const characters = Array.fromIterable(line);
  return characters.length > MAX_LENGTH ? `${characters.slice(0, MAX_LENGTH - 1).join("")}…` : line;
};

/** The golden's `name`, `id` or `input` where that is a string, else the golden as JSON, on one line. */
export const caseLabel = ({ golden }: WithGolden): string => {
  if (Predicate.isString(golden)) return shorten(golden);
  const named = Array.findFirst(["name", "id", "input"] as const, (key) =>
    Predicate.hasProperty(golden, key) && Predicate.isString(golden[key]) && golden[key] !== ""
      ? Option.some(golden[key])
      : Option.none(),
  );
  return shorten(
    Option.getOrElse(
      Option.orElse(named, () => encodeJson(golden)),
      () => String(golden),
    ),
  );
};
