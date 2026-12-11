---
paths:
  - "internal/config.go"
  - "internal/application.go"
  - ".env.example"
  - "cmd/**"
  - "web/efs*.go"
  - "internal/routes/swagger_*.go"
  - "Makefile"
---

# Configuration and build tags

Copy `.env.example` to `.env`. Real environment variables always win over `.env`.

| Variable | Purpose |
|---|---|
| `APP_ENV` | `development` (no Secure cookie, template reload) or `production` |
| `APP_PORT` | HTTP listen port |
| `SESSION_TTL` | Sliding login lifetime (default `720h`) |
| `DATABASE_URL` | Full postgres URL; wins over the `PG_*` parts (hcloud sets this) |
| `PG_HOST/PORT/USER/PASS/APP_DBNAME` | PostgreSQL connection parts |
| `TEST_DATABASE_URL` | Server where tests may create/drop databases; `REQUIRE_DB_TESTS=1` makes a missing one fatal |
| `APP_ORIGIN` | Public base URL that mail links point at (`https://ledger.chenantunez.com`); development defaults to `http://localhost:<port>` |
| `APP_ENCRYPTION_KEY` | 32 bytes base64 (`openssl rand -base64 32`); seals the SMTP password (and TOTP seeds). Required in production; development uses a public dev key |
| `TRUSTED_PROXIES` | CIDRs whose `X-Forwarded-For` is believed (default pod network + loopback) |
| `RATES_ENABLED` | Daily exchange-rate fetch (default `true`): USD vs every currency from open.er-api, fawazahmed0 as fallback and backfill; `false` = manual rates only |
| `ADMIN_USERNAME` / `ADMIN_INITIAL_PASSWORD` / `ADMIN_EMAIL` | Bootstrap admin, created only while no admin exists; must change the password in the wizard |
| `MAIL_DRIVER`, `SMTP_HOST/PORT/SECURITY/USER/PASS`, `MAIL_FROM(_NAME)` | Seed the mail settings on the first start only; afterwards the Administration page owns them. `MAIL_DRIVER=log` prints mails (links, codes) to the log |

## Build tags

- `//go:build !prod` -- Swagger UI at `/swagger/`
- `//go:build prod` -- no Swagger UI

`make build/dev` passes `-tags dev`; `make build/prod` passes `-tags prod`.
