---
paths:
  - "internal/ledger/**"
  - "internal/rates/**"
  - "internal/db/queries/**"
  - "migrations/**"
---

# Ledger rules (internal/ledger)

- Postings are signed (debit > 0). `amount` is in the posting's commodity; `base_amount` is in the book's base currency.
  A foreign line takes the client's `base_amount` or is converted via `RateOn` (direct, inverse, or crossed through USD,
  newest price on or before the date).
- A residue of at most one base minor unit is booked to the `fx_gain_loss` account; anything larger is `unbalanced`.
- Exchange rates: `internal/rates` stores one USD->X snapshot per day for every ISO currency (source `er-api` or
  `fawaz`); `RateOn` crosses through USD. A `manual` rate wins on its date. Never persist a rate as float: providers are
  decoded with `json.Number`.
- Commodities are `currency` (ISO seed), `security` (`XNAS:AAPL`, quoted in `quote_currency`, futures carry
  `contract_size`) or `points` (`MILES:EVA`, never priced). For the last two, `amount` is units and `base_amount` is
  cost: a buy with `unit_cost` is priced via the quote rate; units leaving an asset account go at weighted-average cost
  (`costBasis`, excluding the transaction being edited); anything else must state its cost (`cost_required`).
- `validCurrency` means ISO money only (book base, display currency, rate quote); `validCommodity` is anything an
  account can hold. The commodity cache is dropped on `CreateCommodity`.
- `prices` obeys the lock date too: a rate on or before the lock date of any book using either side is frozen (trigger
  `prices_lock`).
- Go validates first for friendly field errors; the triggers in `000001_init.up.sql` enforce the same rules for any
  writer. A trigger's `CONSTRAINT` name becomes the API error code (see `ledger.translate`).
- No stored balances: `Balances` sums postings and rolls up the account tree in Go.
- Statements (`internal/ledger/reports.go`): `BalanceSheet`, `IncomeStatement`, `CashFlow`, computed per request, never
  persisted; values in the base, then translated at the report date (`reportCtx.out`). Revaluation uses `RateDetail`
  (the rate plus its date and path) so every report lists `rates_used`. Keep assets - liabilities - equity at zero by
  deriving the unrealised line, not by summing it. `Tags`/`Tag` (tagreport.go) sum expense postings of tagged
  transactions; `Rebase` (rebase.go) changes a book's base, re-translating every posting (dry run first; refuses on gaps
  or a lock date).
- New books are seeded from `personalTemplate` in `template.go`; account names are i18n keys (`account.template.<key>`)
  until renamed.
- Imports (`imports.go`, migration `000005`): sources stage `import_rows`; `propose` matches each (duplicate -> clears
  -> transfer -> rule; a trade against the books and other sources of its broker, `proposeTrade`) and `AcceptRow` is the
  only way a row becomes a transaction. A source account set aside (`ignored`, migration `000015`) has every row
  ignored. Balance rows become `balance_assertions`; `Drifts` compares the newest one per account with the books and
  names where the gap opened. A person states a balance by hand (`SetBalance`, source `manual`) and `BookDifference`
  books the gap as a transaction of source `adjustment`. Windows and rules: `docs/ARCHITECTURE.md` "The import core".
- Attachments (`attachments.go`, migration `000009`): files on transactions, one copy per book and SHA-256, type sniffed
  from the bytes (images and PDFs only), deleted by trigger when nothing links them, bytes kept out of `audit_log`. A
  batch's `files` reach the transaction through `import_rows.attachment_id` when the row is accepted.
- Securities from a sync (`securities.go`, migration `000010`): a `brokerage` source account maps to a parent (each
  security gets its own child account, `source_securities`) and a settlement account; `holding` rows are unit
  assertions, `trade` rows are booked on accept at the cash the person confirms (buy cost = cash paid, sale gain to
  `realized_gains`).
- Invoices (`invoices.go`, migration `000011`): `invoice` rows enrich, they do not create. Proposal `enrich` names the
  booked transaction (or the waiting card row) that paid; accepting adds `transaction_items` and, with `split`, splits
  the expense by the categories rules give the items. Only an unmatched invoice books a cash purchase.
