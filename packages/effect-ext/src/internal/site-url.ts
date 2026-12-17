/**
 * Resolves a site-root-relative `path` on the canonical origin `base`, so the
 * URL never leaves it: a leading run of `/` or `\` (which would make `//host`
 * a network-path reference) collapses to one `/`, and a path with none, an
 * absolute URL included, is read from the root.
 */
export const siteUrl = (base: string, path: string): string =>
  new URL(`/${path.replace(/^[/\\]+/, "")}`, base).toString();
