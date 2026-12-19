# AGENTS.md

Read [README.md](README.md) and [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) first; this file adds only what is specific to agents.

## Before changing code

- Read the `AGENTS.md` of each package you touch: it states the boundary and invariants.
- Read the issue you're working on in full, comments included, and re-check its claims against current `trunk`.
- Write idiomatic Effect v4, reading `node_modules/effect` rather than guessing an API. Non-idiomatic code you find outside your change (hand-rolled utilities Effect provides, Promise chains, `null` where `Option` fits) gets an issue listing the sites and the replacement, unless the fix is trivial.

## Pitfalls

- `vp check` (format + lint) and `vp run check` (the type gate) are different commands.
- `vp run docgen` executes every `@example`: each must be a complete program that runs offline, imports what it uses and never uses `declare const`. Docgen doesn't compare output, so update `// →` comments by hand.
- `StringBuf` / `Str` lengths and offsets are UTF-8 bytes, as in Rust; test with multi-byte text.
- `Arr.makeBy` and `Arr.range` never return an empty array.
- Publish only through the Release workflow (`vp run release`: `vp pm publish -r`, then `changeset git-tag`). Release-path registry calls go through `vp pm`, never `npm` / `pnpm` directly, and `release` depends only on the build and offline checks (`check:dist`).
- Running every package's type check in parallel can exhaust a small container's memory; if `vp run check` is killed, run it per package (`vp run --filter ./packages/<name> check`).

## Process

- You may open PRs in this repository, and should watch them through CI and review.
- Out-of-scope work you notice: file an issue (search for duplicates first) and move on.
- Use the GitHub MCP tools or `gh`, whichever is available. Write only to `thomasfosterau/effect-ext`; with `gh`, pass `-R thomasfosterau/effect-ext` when the cwd might be another checkout.

## Git hooks

- **`VP_GIT_HOOKS=0` is the recommended way to skip Git hooks.** Use it only when a hook fails for a reason unrelated to the changes being made or committed, such as a sandbox or tooling failure. If a hook fails because of those changes, fix the changes and rerun the hook instead of skipping it.

## Tests

Follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md): lints and type checks first; unit tests only for what they can't check, and never trivial; integration tests with mocked collaborators before end-to-end tests. Say in the PR which level a new test belongs to.

## Pull requests

- **Write the PR body with the `pr` skill** from Matt Pocock's skills (`mattpocock-skills:pr`), filling in the repository's pull request template where there is one.
- **Size PRs by judgment, not rules.** Fewer PRs are better: each one costs a CI run and can conflict with others, so don't slice a change into many small PRs. But don't hold back work that's ready to merge while a small remaining piece is finished: open it, and follow up. Keep each PR reviewable. An issue or a thread can take one PR or several, and one PR can cover several issues; do what makes sense.
- **Resolve merge conflicts before you hand a PR over.** Rebase onto `origin/trunk` and push; a PR that conflicts with `trunk` isn't finished.
- **Mark the PR ready for review before CI runs.** As soon as the initial implementation is pushed, undraft the PR — do not wait for CI to finish, for reviews, or for the owner to do it.
- **Watch the PR through to merge.** Monitor CI runs and review activity without being prompted. Fix CI failures, resolve merge conflicts, and address review findings yourself. The task is not done until the PR is merged or explicitly closed; do not stop at "opened a draft and waited."
- **Identify yourself as an agent.** End every PR body and issue you open with a footer line: `— Opened by <agent name> (AI agent)`.

## Fallow

The `fallow` agent skill is linked into `.claude/skills/` from the installed `fallow` package after `vp install`; repository-specific rules (the pre-commit audit, tracing before deleting) are in docs/CONTRIBUTING.md.
