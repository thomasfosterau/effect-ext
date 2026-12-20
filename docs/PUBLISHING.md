# Publishing

Releases use [Changesets](https://github.com/changesets/changesets) and npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC); there is no `NPM_TOKEN`. The rationale is in [SECURITY.md](SECURITY.md#supply-chain-hardening).

## Flow

1. A PR that changes a published package adds a changeset (`vp exec changeset`).
2. On `trunk`, [release.yml](../.github/workflows/release.yml) opens or updates the "chore: version packages" PR. Its version step is the `version` task (`changeset version`, then `vp fmt`, then a lockfile refresh): `.changeset/config.json` sets `"format": false` because Changesets would otherwise pick Vite+'s editor-only `oxfmt` shim.
3. Merging that PR runs three isolated jobs:
   - **Build** (`contents: read`, no `id-token`) installs with `--ignore-scripts` and no cache, runs the existing build/dist checks, and uses `changesets/action/pack` to emit tarballs plus `publish-plan.json` with SHA-256 integrity metadata. It publishes nothing unless the commit is the merge of the `chore: version packages` PR.
   - **Publish** (the protected `release` environment, `contents: read` and `id-token: write`) installs nothing, downloads the artifact into a fresh temporary directory, verifies every tarball and its package name/version, then publishes those exact tarballs with `vp pm publish --ignore-scripts`.
   - **Tag** (`contents: write`, no `id-token`) runs only after publishing succeeds and pushes the Changesets tags and GitHub releases.

`vp run release:dry-run` runs the same build and checks and lists what `vp pm publish` would publish, without publishing or tagging.

Every action in the release workflow is pinned to a full commit SHA.

## A new package

Trusted publishing can only be bound to a name that already exists on npm, so publish a new package's first version by hand from a clean `trunk`, logged in to npm as `thomasfosterau`: `vp install --frozen-lockfile`, `vp run release:dry-run`, then `vp run release`, then `git push origin --tags`. Never publish from a package directory. Then add its trusted publisher (below).

## One-time repository setup

- **Settings → Actions → General**: allow GitHub Actions to create and approve pull requests (the version PR).
- **Settings → Environments → `release`**: deployments from `trunk` only; the owner as a required reviewer.
- **npm, per package → Settings → Trusted Publisher**: GitHub Actions, `thomasfosterau/effect-ext`, `release.yml`, environment `release`. Remove any classic token.
- **Protect `trunk`**: PRs and passing CI required, no direct pushes.
