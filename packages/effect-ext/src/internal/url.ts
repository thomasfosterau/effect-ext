/**
 * WHATWG URL parsing as an `Option`.
 *
 * `URL.parse` would do, but it needs Node 22.1 and the package's floor is
 * Node 22.0 (`engines.node`); `URL.canParse` is Node 19.9. Kept over
 * `effect/http/Url.fromString`, which throws and catches per invalid input:
 * on a mix of three invalid inputs to one valid, it measured about 40 times
 * slower, and `Robots` and `Net` parse untrusted URLs on every check.
 *
 * @internal
 */
import * as Option from "effect/Option";

/** `input` parsed as a URL (against `base`, when given); `None` when it is not one. */
export const parseUrl = (input: string | URL, base?: string | URL): Option.Option<URL> =>
  URL.canParse(input, base) ? Option.some(new URL(input, base)) : Option.none();
