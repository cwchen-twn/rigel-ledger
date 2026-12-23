---
paths:
  - ".gitea/**"
  - ".github/**"
  - "ci/**"
  - ".goreleaser.yaml"
  - "scripts/release.sh"
  - "Dockerfile"
  - "integrations/rigel-sync/Dockerfile"
  - "mise.toml"
  - "renovate.json"
  - ".pre-commit-config.yaml"
---

# CI and releases

Gitea (`git.chenantunez.com`, private) is the primary remote and push-mirrors every commit and tag to the public GitHub
repo. Gitea runs only `.gitea/workflows/`, GitHub runs only `.github/workflows/`. **CI (`ci`, `rigel-sync`, `ci-image`)
runs only on Gitea** (the owner's call, 2026-11-25); GitHub only publishes: `image` and `release` exist on both, and
those pairs must stay behaviourally identical — change one, change the other in the same commit.

| Trigger | `ci` (`make audit` against PostgreSQL 18) | `rigel-sync` (`make rigel-sync/check`) | `ci-image` | `image` | `release` (GoReleaser) |
|---|---|---|---|---|---|
| pull request | yes, always (required check) | if `integrations/rigel-sync/**`, `ci/**` or `mise.toml` changed | build only, if `mise.toml`, `.pre-commit-config.yaml` or `ci/**` changed | — | — |
| push to `main` | yes, unless docs-only | same | `:main`, `:sha-<12>`, same paths | `:sha-<12>`, `:latest` | — |
| tag `vX.Y.Z` | — | — | — | `:vX.Y.Z`, `:sha-<12>` | binaries (linux/darwin × amd64/arm64) + checksums |

- A PR branch push runs `ci` once (the `pull_request` event), not also as a `push`: what was then a single runner ran both,
  one after the other. Docs-only (a push to `main`) means every changed file matches `**/*.md`, `docs/**`, `LICENSE`
  or `.mailmap`. Every PR runs `ci`: `main`'s branch protection requires `ci / audit (pull_request)`, and a status
  that never arrives blocks the merge (renovate-config#32).
- CI runs nothing that isn't a make target. `ci` and `rigel-sync` run in `rigel-ledger-ci:main` (`ci/Dockerfile`:
  every `mise.toml` tool, pre-commit's hook environments, PostgreSQL 18, Chromium and the CAPTCHA model; no code),
  from `git.chenantunez.com/cwchen-twn/rigel-ledger-ci`. Each job runs
  `mise install` first (a no-op unless a PR bumped a pin before the image was rebuilt), starts the baked PostgreSQL on
  `localhost:5432` (`ci`), then its make target. `make ci/image` builds the image locally.
- Runners are picked by label (catopia/hcloud#212, #153): `ci`, `rigel-sync` and `release` run on `linux`, the pool
  off the VPS; `image` and `ci-image` on `histesting`, the same runner by its location label, because pushes need its
  direct route to Gitea past Cloudflare's 100 MB request-body cap. Nothing builds on the VPS (#181). `ci-image` and the
  jobs share one Docker daemon, so they use a new `:main` as soon as it is tagged, which is after its layers are pushed.
- `GOCACHE`/`GOMODCACHE` point at `/ci-cache`, the pool runner's own `ci-go-cache` volume, so compiles are warm between
  runs. `ci-image` tags `:main` only when it pushes from main, so a PR's build never replaces what the jobs run in.
  The Gitea image workflows remove the tags they pushed, `:main` excepted, and `ci-image` the image a new `:main`
  replaces, unless a container still uses it (the runner's Docker data shares its node's disk).

- Images: `git.chenantunez.com/cwchen-twn/rigel-ledger` (Gitea) and `ghcr.io/cwchen-twn/rigel-ledger` (GitHub), built
  from the same `Dockerfile`, linux/amd64 only. The image carries `rigel-ledger` (entrypoint) and `rigel-ledger-cli`.
  The sync runner image `rigel-ledger-sync` (`integrations/rigel-sync/Dockerfile`: Node, Debian's Chromium, the CAPTCHA
  model) is built and pushed alongside it by the same workflows, with the same tags, also linux/amd64 only.
- Releases: `make release version=X.Y.Z summary="..."` (`scripts/release.sh`) previews the annotated tag, grouped
  Features/Fixes/Other like the GoReleaser changelog; `confirm=yes` tags a clean, in-sync `main` and pushes. Tag only a
  commit whose CI passed. The mirror carries the tag to GitHub. One `.goreleaser.yaml` serves both;
  `GORELEASER_FORCE_TOKEN` in each workflow picks the forge.
- The version shown in logs comes from `-X main.version` (both `cmd/*/main.go`); a non-empty `APP_VERSION` env var
  overrides it.
- Gitea secrets: none on this repo. The workflows read user-level secrets of cwchen-twn: `REGISTRY_USER`
  (`cwchen-twn`), `REGISTRY_TOKEN` (package rw), `RELEASE_TOKEN` (repo write; mapped to `GITEA_TOKEN`, since Gitea
  forbids secret names starting `GITEA_`) and `GH_PUBLIC_TOKEN`. A repo secret of the same name would override them.
- Gitea runner traps: hcloud's `.gitea/CLAUDE.md` and, for this runner, PoliciaAPI's `k8s/helm/gitea-runner/README.md`
  (GitLab). Every job checks out by the public name, since the VPS's in-cluster Service does not exist on histesting
  (the GoReleaser API too, `gitea_urls`); mise authenticates to api.github.com with `GH_PUBLIC_TOKEN` (a no-scope
  github.com PAT, a user-level secret shared with Renovate; api.github.com rejects the Gitea job token, and anonymous
  calls are capped at 60/h): `MISE_GITHUB_TOKEN` in the image jobs, `github_token` with `cache: false` where
  `mise-action` remains (`release`); docker needs the buildx plugin.
- Toolchain pins: `mise.toml` pins Go, Bun and Node for this repo (mise puts them on PATH). Go is also in `go.mod` +
  Dockerfile build stage; Bun in `web/package.json` `packageManager` + Dockerfile web stage; the lint and dev tools only
  in `mise.toml`, which also drives the CI image (merging a pin bump rebuilds it). `make upgrade/go version=X.Y.Z` /
  `make upgrade/bun version=X.Y.Z` move a toolchain everywhere at once, `make upgradeable` lists what is newer.
  Renovate (config in `renovate.json`) groups each set so they move together.
