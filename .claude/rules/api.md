---
paths:
  - "internal/routes/**"
  - "internal/auth/**"
  - "internal/identity/**"
  - "internal/response/**"
  - "web/src/api/**"
  - "web/src/lib/webauthn.ts"
---

# Request flow, auth and sign-in

1. `internal/routes/router.go`: `auth.ResolveClientIP` (rightmost untrusted `X-Forwarded-For`, see `TRUSTED_PROXIES`),
   then `auth.Authenticate` resolves the session from the `rigel_session` cookie or an `Authorization: Bearer` token on
   every request.
2. `/api/*` routes behind `auth.RequireUser` return 401 when anonymous and 403 `csrf` when a cookie-authenticated
   POST/PUT/PATCH/DELETE lacks `X-Rigel-Client`. Behind `auth.RequireInitialized`, a user who has not finished the
   first-login wizard gets 403 `onboarding_required` (only `/api/me`, logout, `/api/me/email*` and `/api/me/onboarding`
   are open to them). `/api/admin/*` is behind `auth.RequireAdmin` (404 for non-admins). A `token` session (a person's
   script, made in Settings -> API tokens) only passes `auth.TokenScope`'s list (`tokenAllowed` in
   `handlers_imports.go`); a `runner` session (a person's own sync runner, linked in Settings -> Sync runner; one per
   person) only reaches `/api/runner/*`, which answers 404 to every other kind, and only ever sees its owner's keys,
   connectors and connections (`connections.Runner`); anything else is 403 `token_scope`.
3. `/api/books/{bookID}/*` goes through `bookAccess`, which loads the caller's membership (`ledger.Access`); a
   non-member gets 404, never 403.
4. Handlers decode DTOs, call `ledger.Service` or `identity.Service`, and map `*ledger.Error` to 404/403/409/422 and
   `*auth.ThrottledError` to 429 (+ `Retry-After`), with `{"error":{"code","message","fields"}}`.
5. `/livez` (process up, never touches the DB) and `/readyz` (pings the DB, 503 when down) are the kubelet probes.
6. Every other GET renders the SPA shell with the user's language and theme and a CSP nonce.

- API endpoints live under `/api`; book data under `/api/books/{bookID}/...`. Check the role with `Access.require`
  inside the service, not in handlers.
- Two-factor sign-in: sessions carry `aal` (1 password/link, 2 second factor or passkey). `auth.Manager.RequireMFA`
  confines aal-1 sessions to enrolment while `system_settings.mfa_required`; login answers a challenge instead of a
  session when the user has a factor. Factors live in `mfa_factors` (email, TOTP sealed by `secretbox`),
  `webauthn_credentials`, `mfa_recovery_codes`; short-lived ceremony state in `auth_challenges`. Code in
  `internal/identity/{mfa,passkey}.go`; the frontend's WebAuthn JSON glue is `web/src/lib/webauthn.ts`. Passkeys bind to
  `APP_ORIGIN`'s host.
- Sign-in and account flows go through `identity.Service`, which records every outcome in `auth_events` (also the
  throttle's source). New anonymous or code-checking endpoints call `auth.Manager.Check` first and record failures with
  `Failure: true`.
