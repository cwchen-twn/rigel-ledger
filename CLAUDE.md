# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

RigelLedger is a personal and family finance web application built with Go (backend) and SolidJS (frontend):
double-entry bookkeeping, multi-currency, IFRS-flavoured reports, statement imports and stock investments. It is
deployed (ledger.chenantunez.com, tailnet-only), so **applied migrations are frozen**: schema changes are new migration
pairs.

New UI features start with the `product-docs` skill (PRD, flows, mockups in `docs/product/`), then the
`frontend-ui` skill; `docs/ARCHITECTURE.md` stays the design of record for the system as a whole.

**Read `docs/ARCHITECTURE.md` before designing anything.** It is the accepted target design and the roadmap P1-P7; P1,
P2, P2.5 (accounts, administration, throttling, two-factor sign-in) and P3 (rates, statements, tags, rebase) are done;
P4 (sync and review) is all but done, and its end is the v1.0.0 milestone (#45: the first deploy since 2026-09-24).

## Common Commands

Tool versions are pinned in `mise.toml` (Go, Bun, Node, sqlc, staticcheck, govulncheck, migrate, air, swag,
gitleaks, pre-commit, markdownlint); the Makefile puts them first on PATH. `make help` lists every target.

```bash
# Setup and upkeep
make init              # Once per clone: mise install, go + bun dependencies, git hooks (commit -> lint, push -> audit)
make upgradeable       # Pinned tools and Go modules with newer versions
make upgrade/go version=X.Y.Z   # Go everywhere: mise.toml, go.mod, Dockerfile (upgrade/bun likewise)

# Development
make run/live          # Hot-reload with Air
make run/livedebug     # Hot-reload + Delve debugger

# Build
make build/dev         # Dev build (with debug flags)
make build/prod        # Optimized production build (static binary)

# Quality
make tidy              # Format code, tidy modules, markdownlint --fix
make lint              # Seconds, the pre-commit hook: file hooks, markdownlint, gofmt, vet, staticcheck, sqlc diff
make audit             # The gate, the pre-push hook and CI: frontend build + lint + test + tidy/verify + govulncheck + gitleaks
make test              # All tests with -race; DB tests need TEST_DATABASE_URL
make test/cover        # HTML coverage report

# Database
make sqlc              # Regenerate internal/db after touching migrations/ or internal/db/queries/
make db/reset confirm=yes         # Drop the dev database's tables and re-migrate (destroys local data)
make migrations/new name=<name>   # New migration pair: the only way to change the schema now

# Docs
make swag              # Regenerate Swagger/OpenAPI docs (writes to api/)

# Release (tags main; CI publishes, see "CI and releases")
make release version=X.Y.Z summary="..."               # preview the tag message
make release version=X.Y.Z summary="..." confirm=yes   # tag and push

# Admin CLI (also shipped in the image as rigel-ledger-cli)
go run ./cmd/cli create-user -u alice -e alice@example.com   # password read from stdin; walks the wizard at first sign-in
go run ./cmd/cli set-admin -u alice                          # promote (the Administration page needs an admin)
go run ./cmd/cli reset-mfa -u alice                          # break-glass: drop every second factor and session
go run ./cmd/cli create-runner-token -u alice -l rigel-sync  # link alice's sync runner: its token, printed once
RUNNER_TOKEN=... go run ./integrations/fake-runner -url http://localhost:8080   # a pretend institution, for Connections
make rigel-sync/check                                        # typecheck + test the sync runner
cd integrations/rigel-sync && DATA_DIR=./data node src/main.ts try fake  # one connector from the terminal, no app
cd integrations/rigel-sync && bun scripts/vendor.ts <commit>            # move the vendored all-set-tw connectors to <commit>
```

To run a single test: `go test -run TestName ./internal/ledger/` (with `TEST_DATABASE_URL` set, e.g. from `.env`).

## Architecture

### Package Structure

```text
cmd/rigel-ledger/   # HTTP server entry point
cmd/cli/            # Admin CLI: create-user, reset-password, set-admin, reset-mfa, create-runner-token
internal/
  application.go    # Bootstrap: config -> migrate -> pgx pool -> mail seed, bootstrap admin -> router; sweeper
  config.go         # caarlos0/env config; .env fills only what the environment leaves unset
  db/               # sqlc-generated queries (DO NOT EDIT *.sql.go, models.go, db.go),
                    #   queries/*.sql, store.go (pool, WithTx, Migrate)
  dbtest/           # Throwaway migrated database per test
  ledger/           # Bookkeeping rules: books, accounts, transactions, balances, rates, preferences
  identity/         # Who may use the app: system settings, mail, bootstrap admin, invitations,
                    #   registration, email verification, the first-login wizard, admin users
  auth/             # Opaque session tokens, CSRF header, client IP, sign-in throttle + auth_events
  mail/             # SMTP/log senders and the embedded mail templates (en, zh, es)
  rates/            # Exchange-rate providers and the hourly scheduler (USD snapshots into prices)
  connections/      # Per-user institution connections and the sync runner's job queue
  sealing/          # X25519 + AES-GCM blobs sealed to the runner (the browser seals; only the runner opens)
  secretbox/        # AES-256-GCM sealing of secrets the DB holds (APP_ENCRYPTION_KEY)
  routes/           # chi router, handlers, JSON DTOs
  response/         # JSON helpers and the SPA shell template
web/
  efs.go            # Embeds static/ and templates/ into the binary (!dev); efs_dev.go reads disk
  src/              # SolidJS app
  static/           # Vite build output (static/dist/, gitignored) and icons
  templates/        # Thin Go html/template shell -- renders <div id="app"> only
integrations/
  fake-runner/      # Go reference runner against one pretend institution (development only)
  rigel-sync/       # The sync runner (Node), every institution; its own README. Connector ids are
                    #   <country>-<institution> (tw-cathaybk); src/connectors/<country>/. vendor/all-set-tw
                    #   is upstream at a pinned commit, unedited, bundled by scripts/vendor.ts
migrations/         # golang-migrate SQL, embedded; 000001_init, then one pair per change (frozen once applied)
docs/               # ARCHITECTURE.md -- target design and roadmap
api/                # Generated Swagger output (do not edit manually)
```

## Area rules

Rules for one area live in `.claude/rules/*.md`, whose `paths:` frontmatter makes Claude Code load each only when a
session reads or edits a matching file. A subagent, or an agent other than Claude, reads the file before touching the
area. `make lint` (`scripts/claude-budget.sh`) keeps this file at most 12 KB, a rule at most 6 KB and a SKILL.md at
most 12 KB, and fails on a rule without `paths:` or with a pattern that matches no tracked file.

| Rule | Loads for | Holds |
|---|---|---|
| `ledger.md` | `internal/ledger`, `internal/rates`, queries, migrations | postings, rates, commodities, reports, imports |
| `api.md` | `internal/{routes,auth,identity,response}`, `web/src/api` | request flow, roles, two-factor sign-in, `auth_events` |
| `frontend.md` | `web/**`, `internal/response/assets.go` | the SPA build, `web/src` layout, routes |
| `i18n.md` | `web/src/**`, `internal/mail/**` | where UI text and its translations live |
| `sync.md` | `integrations/**`, `internal/{connections,sealing}`, runner handlers, `seal.ts`, Connections, Settings | runners, sealed credentials, connectors |
| `ci.md` | workflows, `ci/`, Dockerfiles, `.goreleaser.yaml`, `mise.toml`, `renovate.json` | CI jobs, runners, images, releases, toolchain pins |
| `config.md` | `internal/config.go`, `.env.example`, `cmd/**`, `Makefile` | environment variables, build tags |

Workflow steps have repo skills: `db-change`, `frontend-ui`, `translation`, `commit-style` (`.claude/skills/`).

## Key Conventions

- API endpoints live under `/api`; book data under `/api/books/{bookID}/...`. Check the role with `Access.require`
  inside the service, not in handlers.
- Every write goes through `db.Store.WithTx(ctx, userID, ...)`, which sets `app.current_user` for the audit trigger.
  Pass 0 only for CLI/system changes.
- Schema or query change: follow the `db-change` skill (`.claude/skills/db-change/SKILL.md`) -- edit `000001_init` in
  place until the first deploy, run `make sqlc`, add a DB test for any trigger.
- Money: `NUMERIC` in Postgres, `shopspring/decimal` in Go, strings in JSON -- never floats anywhere. Dates are
  `YYYY-MM-DD` (`routes.Date`).
- UI text, account names included, lives in the frontend i18n files; the database stores no translations
  (`i18n.md`, the `translation` skill). A new API error code, field code or sign-in event needs its `error.<code>`,
  `field.<code>` or `event.<name>` key in all three of `web/src/i18n/{en,zh,es}.json`.
- Sealed sync credentials: never add a code path that decrypts, logs or returns a sealed blob (`sync.md`).
- Deployment target: the Helm chart lives in the hcloud repo (`k3s/helm/rigel-ledger/`); this repo only builds the
  image. See `docs/ARCHITECTURE.md#deployment`.
- Configuration: copy `.env.example` to `.env`; real environment variables always win over `.env` (`config.md`).

## CI and releases

Gitea (`git.chenantunez.com`, private) is the primary remote and push-mirrors every commit and tag to the public GitHub
repo. **CI (`ci`, `rigel-sync`, `ci-image`) runs only on Gitea**; GitHub only publishes images and releases. A PR runs
`ci` (`make audit` against PostgreSQL 18) unless it is docs-only (every changed file matches `**/*.md`, `docs/**`,
`LICENSE` or `.mailmap`). Jobs, runners, images, secrets and pins: `.claude/rules/ci.md`.

## Deploying

**No deploys to hcloud before v1.0.0** (the owner's call, 2026-09-24). Tags and releases are fine; production stays on
what it runs, and features are checked on `make run/live` / a local server. Do not open hcloud chart bumps until then.

## Committing

- Use the `commit-style` skill (`.claude/skills/commit-style/SKILL.md`) for every commit message and PR description.
- Commit on a branch. On commit the hooks run `no-commit-to-branch main`, the file checks, gitleaks and `make lint`
  (seconds); on push they run `make audit`, the gate, with the database tests (set `TEST_DATABASE_URL` in `.env`). This
  repo's override of AGENTS.md's "audit before every commit". Fix failures; never `--no-verify`.

## Git profile

```text
issue-first: yes
branch: <issue>-<slug>
merge: fast-forward-only
commit-style: .claude/skills/commit-style/SKILL.md
tags: vX.Y.Z
release: goreleaser
image: git.chenantunez.com/cwchen-twn/rigel-ledger   # and -sync; code only, no personal data in the image
gate: make audit                 # pre-push hook and CI; the pre-commit hook runs make lint
deploy: hcloud chart (k3s/helm/rigel-ledger) via a Renovate bump PR; none before v1.0.0
```

Gitea (`cwchen-twn/rigel-ledger`, `tea`) is the source; GitHub is a push mirror, never worked on directly.
