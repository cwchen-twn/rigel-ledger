---
paths:
  - "web/**"
  - "internal/response/assets.go"
---

# Frontend (web/src)

A SolidJS 2 SPA mounted into the Go shell's `<div id="app">`. Vite builds one content-hashed JS and CSS file
(`main-<hash>.js`, `main-<hash>.css`) plus `manifest.json` into `web/static/dist` (embedded in the binary);
`internal/response/assets.go` reads the manifest to link them, `/static/dist` is served `immutable`, the shell
`no-cache`. API responses carry `X-App-Build` (the bundle's name), and a tab running an older bundle shows a reload
banner. Never link a dist file by a fixed name. Follow the `frontend-ui` skill (`.claude/skills/frontend-ui/SKILL.md`)
for any UI change.

```text
api/         client.ts (fetch + X-Rigel-Client + ApiError), types.ts (mirrors routes/dto.go)
stores/      session (me, currencies, live language/theme), book (book, accounts, names, paths, roles)
components/  ui/ -- shadcn-style kit (tokens only, cva variants, Kobalte where a11y is hard)
             LoadBoundary (skeleton, error with Retry), Redirect, AppShell, AccountCombobox, Money/MoneyInput, TransactionSheet (simple + split entry)
pages/       Login, Register, RequestAccess, Invite, VerifyLink, Welcome (wizard), SetupMFA, Onboarding (new book),
             Overview (balances), Transactions, Accounts, Reports (3 statements), Imports (review queue), Connections, BookSettings, UserSettings, admin/ (tabs)
i18n/        en.json, zh.json (Traditional), es.json -- same keys; account names under account.template.*
lib/         money.ts (decimal strings via js-big-decimal), dates.ts, csv.ts (statement parsing), statements.ts (PDF statements via pdf.js and @sync parsers), xlsx.ts (XLS exports, unzipped in the tab), receipts.ts (KuDE QR codes via jsQR), reload.ts + ambient.ts (async loads), seal.ts (sealing to the runner), cn.ts
```

Routes: signed out `/login`, `/register`, `/request-access`, `/invite/:token`, `/verify?token=`; `/welcome` (first-login
wizard); `/onboarding` (new book), `/settings`, `/connections`, `/admin/:tab`,
`/b/:bookId/{,transactions,accounts,reports/:tab,imports,settings}`; `/` redirects to the default book.
