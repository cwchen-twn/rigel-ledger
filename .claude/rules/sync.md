---
paths:
  - "integrations/**"
  - "internal/connections/**"
  - "internal/sealing/**"
  - "web/src/lib/seal.ts"
  - "web/src/pages/Connections.tsx"
  - "web/src/pages/UserSettings.tsx"
  - "internal/routes/handlers_connections.go"
  - "internal/routes/handlers_runner.go"
---

# Sync and connections

- Sync and imports: design in `docs/ARCHITECTURE.md` ("Data sources and sync"). Taiwan bank, card, 集保 and e-invoice
  connectors come from [all-set-tw](https://github.com/TedLin1993/all-set-tw) (MIT), vendored into the one runner,
  `integrations/rigel-sync`, which is meant for every institution (Paraguay, the US, brokers, crypto) under
  country-prefixed connector ids (`tw-sinopac`, `py-continental`, `us-firstrade`). Each person links institutions under
  Connections: the browser seals the credentials to the runner's X25519 key (`web/src/lib/seal.ts` =
  `internal/sealing`), the app stores ciphertext it cannot open, and a runner claims jobs over `/api/runner/*`
  (`internal/connections`). Every person, admin or not, links their own runner (Settings -> Sync runner), like a
  self-hosted CI runner: the owner's runs next to the app, anyone else's on their own computer, and credentials are
  sealed to that person's runner's key. There is no server runner and no sync mode (migration `000008`). Never add a
  code path that decrypts, logs or returns a sealed blob. `integrations/fake-runner` is the reference runner for
  development.
