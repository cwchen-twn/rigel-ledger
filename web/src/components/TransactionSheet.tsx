import { Plus, Trash2 } from '@lucide/solid';
import { createEffect, createMemo, createSignal, createStore, For, Show, untrack } from 'solid-js';
import { api } from '~/api/client';
import type { Account, Attachment, LineInput, Transaction } from '~/api/types';
import { AccountCombobox } from '~/components/AccountCombobox';
import { Attachments } from '~/components/Attachments';
import { Money, MoneyInput } from '~/components/Money';
import { Button } from '~/components/ui/button';
import { Sheet } from '~/components/ui/dialog';
import { Checkbox, Field, Input } from '~/components/ui/input';
import { SearchSelect } from '~/components/ui/search-select';
import { commodityOptions } from '~/lib/options';
import { toast } from '~/components/ui/toast';
import { useI18n } from '~/i18n';
import { MAX_FILE_BYTES, prepareFile } from '~/lib/attachments';
import { cn } from '~/lib/cn';
import { today } from '~/lib/dates';
import { abs, cmp, div, isZero, minorUnit, mul, neg, parseAmount, round, strip, sub, sum } from '~/lib/money';
import { useBook } from '~/stores/book';
import { useSession } from '~/stores/session';

/*
 * Entry has two modes over one model:
 *
 *   Simple -- "paid from A, for B, this much", optionally "in another
 *            currency". Covers almost every daily entry, including a card
 *            purchase abroad: the original amount goes on the expense, the
 *            (estimated) charge on the card, and the charge pins the base
 *            amount so the expense ends up at the issuer's rate.
 *   Split  -- the general journal: any number of debit/credit lines, a
 *            currency per line, rates pre-filled, base amounts overridable.
 *
 * Simple always converts to split lines before saving, so there is one
 * payload shape and one balance check.
 */

interface Line {
  key: number;
  accountId: number | null;
  debit: string;
  credit: string;
  /** Only used when the account holds no commodity (income/expense). */
  commodity: string;
  /** Base-currency magnitude typed by the user; takes the amount's sign. */
  baseOverride: string;
  /** Securities: price per unit in the quote currency. */
  unitCost: string;
  cleared: boolean;
  clearedOn: string | null;
  memo: string;
}

let lineKey = 0;
const emptyLine = (commodity: string): Line => ({
  key: ++lineKey, accountId: null, debit: '', credit: '', commodity, baseOverride: '', unitCost: '', cleared: false, clearedOn: null, memo: '',
});

export function TransactionSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The transaction to edit, or null for a new one. */
  transaction: Transaction | null;
  onSaved: () => void;
}) {
  const { t, te, fieldErrors } = useI18n();
  const { currencies, commodities, commodity, kind, decimals } = useSession();
  const book = useBook();
  const base = () => book.book().base_currency;

  const [mode, setMode] = createSignal<'simple' | 'split'>('simple');
  const [date, setDate] = createSignal(today());
  const [payee, setPayee] = createSignal('');
  const [memo, setMemo] = createSignal('');
  const [tags, setTags] = createSignal('');
  const [lines, setLines] = createStore<Line[]>([]);
  // Simple mode fields
  const [from, setFrom] = createSignal<number | null>(null);
  const [to, setTo] = createSignal<number | null>(null);
  const [charged, setCharged] = createSignal('');
  const [foreign, setForeign] = createSignal(false);
  const [origAmount, setOrigAmount] = createSignal('');
  const [origCurrency, setOrigCurrency] = createSignal('USD');

  const [errors, setErrors] = createSignal<Record<string, string>>({});
  const [busy, setBusy] = createSignal(false);
  // Receipts and files: on the transaction, or chosen for one not saved yet.
  const [files, setFiles] = createSignal<Attachment[]>([]);
  const [queued, setQueued] = createSignal<File[]>([]);
  const [uploading, setUploading] = createSignal(false);
  const [rates, setRates] = createSignal<Record<string, string | null>>({});

  const acct = (id: number | null): Account | undefined => (id ? book.byId().get(id) : undefined);
  const lineCommodity = (l: Line) => acct(l.accountId)?.commodity ?? l.commodity;

  // All rows at once. A row already there is updated in place: swapping in a
  // new object that is mostly the same is a spread-copy update to Solid.
  const replaceLines = (next: Line[]) =>
    setLines((s) => {
      next.forEach((l, i) => {
        if (i < s.length) Object.assign(s[i], l);
        else s.push(l);
      });
      s.length = next.length;
    });

  // Reset the form whenever the sheet opens: a snapshot, so only `open` is
  // tracked and a reload under the open sheet keeps what was typed.
  createEffect(
    () => (props.open ? untrack(() => ({ tx: props.transaction, base: base() })) : null),
    (s) => {
      if (!s) return;
      const tx = s.tx;
      setErrors({});
      setFiles(tx?.attachments ?? []);
      setQueued([]);
      setDate(tx?.date ?? today());
      setPayee(tx?.payee ?? '');
      setMemo(tx?.memo ?? '');
      setTags(tx?.tags.join(', ') ?? '');
      setFrom(null);
      setTo(null);
      setCharged('');
      setForeign(false);
      setOrigAmount('');
      if (tx) {
        setMode('split');
        replaceLines(
          tx.postings.map((p) => ({
            key: ++lineKey,
            accountId: p.account_id,
            debit: cmp(p.amount, '0') > 0 ? p.amount : '',
            credit: cmp(p.amount, '0') < 0 ? neg(p.amount) : '',
            commodity: p.commodity,
            // Keep the stored base amount for foreign lines, so an edit
            // does not silently re-rate them.
            baseOverride: p.commodity !== s.base ? abs(p.base_amount) : '',
            unitCost: p.unit_cost ?? '',
            cleared: p.status !== 'uncleared',
            clearedOn: p.cleared_on,
            memo: p.memo,
          })),
        );
      } else {
        setMode('simple');
        replaceLines([emptyLine(s.base), emptyLine(s.base)]);
      }
    },
  );

  // ---- simple mode -> lines ----
  const fromAcct = () => acct(from());
  const toAcct = () => acct(to());
  const fromCurrency = () => fromAcct()?.commodity ?? base();
  // A transfer into an account held in another currency must say how much arrived.
  const foreignForced = () => {
    const c = toAcct()?.commodity;
    return !!c && c !== fromCurrency();
  };
  const foreignOn = () => foreign() || foreignForced();
  const toCurrency = () => toAcct()?.commodity ?? (foreignOn() ? origCurrency() : fromCurrency());

  function simpleToLines(): Line[] {
    const amt = parseAmount(charged()) ?? '';
    const orig = parseAmount(origAmount()) ?? '';
    return [
      {
        ...emptyLine(toCurrency()),
        accountId: to(),
        debit: foreignOn() ? orig : amt,
        commodity: toCurrency(),
        // The charge in base currency is the truth for what the purchase cost.
        baseOverride: foreignOn() && fromCurrency() === base() && toCurrency() !== base() ? amt : '',
      },
      { ...emptyLine(fromCurrency()), accountId: from(), credit: amt, commodity: fromCurrency() },
    ];
  }

  const switchToSplit = () => {
    if (mode() === 'simple' && (from() || to() || charged())) {
      replaceLines(simpleToLines());
    }
    setMode('split');
  };

  // ---- rates and balance ----
  const effectiveLines = createMemo(() => (mode() === 'simple' ? simpleToLines() : lines));

  const lineAmount = (l: Line): string | null => {
    const d = parseAmount(l.debit) ?? '0';
    const c = parseAmount(l.credit) ?? '0';
    const a = sub(d, c);
    return isZero(a) ? null : a;
  };

  // Fetch the rate for every foreign currency used on the date (for a
  // security, its quote currency), once per key. What was asked for is not
  // reactive: an effect that writes what it reads runs again on itself.
  const askedRates = new Set<string>();
  createEffect(
    () => {
      const d = date();
      const b = base();
      const needed = new Set(
        effectiveLines()
          .map((l) => {
            const c = lineCommodity(l);
            return kind(c) === 'security' ? commodity(c)?.quote_currency ?? '' : kind(c) === 'currency' ? c : '';
          })
          .filter((c) => c && c !== b),
      );
      return { id: book.id(), d, b, needed: [...needed] };
    },
    {
      effect: ({ id, d, b, needed }) => {
        for (const c of needed) {
          const key = `${c}|${d}`;
          if (askedRates.has(key)) continue;
          askedRates.add(key);
          api
            .rate(id, c, b, d)
            .then((res) => {
              setRates((r) => ({ ...r, [key]: res.rate }));
            })
            .catch(() => undefined);
        }
      },
      // A failed load shows where the sheet reads it.
      error: () => {},
    },
  );

  const rateFor = (code: string) => rates()[`${code}|${date()}`] ?? null;

  // Average cost of what an account holds, for miles spent and shares sold --
  // the same figure the server will use. The edited transaction is excluded.
  const [costs, setCosts] = createSignal<Record<string, { quantity: string; cost: string }>>({});
  const costKey = (accountId: number) => `${accountId}|${date()}`;
  const askedCosts = new Set<string>();
  createEffect(
    () => {
      const d = date();
      const wanted = new Map<string, number>();
      for (const l of effectiveLines()) {
        const a = acct(l.accountId);
        const amt = lineAmount(l);
        if (!a || !amt || cmp(amt, '0') >= 0 || kind(lineCommodity(l)) === 'currency') continue;
        if (a.class !== 'asset' && a.class !== 'liability') continue;
        wanted.set(costKey(a.id), a.id);
      }
      return { id: book.id(), d, txn: props.transaction?.id, wanted };
    },
    {
      effect: ({ id, d, txn, wanted }) => {
        for (const [key, accountId] of wanted) {
          if (askedCosts.has(key)) continue;
          askedCosts.add(key);
          api
            .costBasis(id, accountId, d, txn)
            .then((cb) => {
              setCosts((c) => ({ ...c, [key]: cb }));
            })
            .catch(() => undefined);
        }
      },
      error: () => {},
    },
  );

  /** The line's base amount, or null when it cannot be known (no rate, no override). */
  const lineBase = (l: Line): string | null => {
    const a = lineAmount(l);
    if (!a) return null;
    const c = lineCommodity(l);
    if (c === base()) return a;
    const o = parseAmount(l.baseOverride);
    if (o !== null) return cmp(a, '0') < 0 ? neg(abs(o)) : abs(o);
    const k = kind(c);
    if (k === 'currency') {
      const r = rateFor(c);
      return r ? round(mul(a, r), decimals(base())) : null;
    }
    // Shares bought at a unit price in their quote currency.
    const uc = parseAmount(l.unitCost);
    const quote = commodity(c)?.quote_currency;
    if (k === 'security' && uc && quote && cmp(a, '0') > 0) {
      const r = quote === base() ? '1' : rateFor(quote);
      return r ? round(mul(mul(a, uc), r), decimals(base())) : null;
    }
    // Miles spent, shares sold: at average cost (all of it when all is spent).
    const cb = l.accountId ? costs()[costKey(l.accountId)] : null;
    if (cmp(a, '0') < 0 && cb && cmp(cb.quantity, '0') > 0) {
      if (cmp(abs(a), cb.quantity) === 0) return neg(cb.cost);
      return round(div(mul(a, cb.cost), cb.quantity), decimals(base()));
    }
    return null;
  };

  /** Why a line has no base amount yet: a missing rate, or a cost only the user knows. */
  const missingReason = (l: Line) =>
    kind(lineCommodity(l)) === 'currency' ? t('transactions.rate_missing') : t('transactions.cost_required');

  /** Set a base-currency line so the transaction balances ("put the rest here"). */
  const fillRemainder = (i: number) => {
    const l = lines[i];
    const rest = strip(sub(lineBase(l) ?? '0', imbalance()));
    const pos = cmp(rest, '0') >= 0;
    setLines((s) => {
      Object.assign(s[i], { debit: pos && !isZero(rest) ? rest : '', credit: pos ? '' : abs(rest) });
    });
  };

  const activeLines = () => effectiveLines().filter((l) => lineAmount(l) !== null);
  const unknownBase = () => activeLines().some((l) => lineBase(l) === null);
  const imbalance = () => sum(activeLines().map((l) => lineBase(l) ?? '0'));
  const hasForeign = () => activeLines().some((l) => lineCommodity(l) !== base());
  // The server books a residue of one minor unit to FX gains/losses.
  const balanced = () =>
    !unknownBase() &&
    (isZero(imbalance()) || (hasForeign() && cmp(abs(imbalance()), minorUnit(decimals(base()))) <= 0));

  // ---- save / delete ----
  const payload = () => ({
    date: date(),
    payee: payee(),
    memo: memo(),
    tags: tags().split(',').map((s) => s.trim()).filter(Boolean),
    lines: activeLines().map((l): LineInput => {
      const a = acct(l.accountId);
      const c = lineCommodity(l);
      const input: LineInput = { account_id: l.accountId ?? 0, amount: lineAmount(l)! };
      if (!a?.commodity) input.commodity = c;
      if (c !== base() && parseAmount(l.baseOverride) !== null) input.base_amount = lineBase(l)!;
      if (kind(c) === 'security' && parseAmount(l.unitCost)) input.unit_cost = parseAmount(l.unitCost)!;
      if (l.cleared) {
        input.status = 'cleared';
        input.cleared_on = l.clearedOn ?? today();
      }
      if (l.memo) input.memo = l.memo;
      return input;
    }),
  });

  // ---- receipts and files ----
  /** Uploads files to a transaction; false when one failed (said in a toast). */
  const upload = async (txnId: number, list: File[]): Promise<boolean> => {
    setUploading(true);
    let ok = true;
    try {
      for (const f of list) {
        const { blob, name } = await prepareFile(f);
        if (blob.size > MAX_FILE_BYTES) {
          toast.error(t('attachments.too_large', { name: f.name }));
          ok = false;
          continue;
        }
        try {
          const at = await api.attachFile(book.id(), txnId, blob, name);
          setFiles((cur) => (cur.some((x) => x.id === at.id) ? cur : [...cur, at]));
        } catch (err) {
          toast.error(`${f.name}: ${fieldErrors(err).file ?? te(err)}`);
          ok = false;
        }
      }
    } finally {
      setUploading(false);
    }
    return ok;
  };
  const addFiles = async (list: File[]) => {
    if (!props.transaction) {
      setQueued((cur) => [...cur, ...list]);
      return;
    }
    await upload(props.transaction.id, list);
    props.onSaved(); // the list shows the paperclip
  };
  const removeFile = async (a: Attachment) => {
    if (!props.transaction || !confirm(t('attachments.remove_confirm', { name: a.filename }))) return;
    try {
      await api.detachFile(book.id(), props.transaction.id, a.id);
      setFiles((cur) => cur.filter((x) => x.id !== a.id));
      props.onSaved();
    } catch (err) {
      toast.error(te(err));
    }
  };

  const save = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      if (props.transaction) await api.updateTransaction(book.id(), props.transaction.id, payload());
      else {
        const created = await api.createTransaction(book.id(), payload());
        // Saved either way; a file that failed was named in its toast.
        if (queued().length) await upload(created.id, queued());
      }
      toast.success(t('common.saved'));
      props.onSaved();
      props.onOpenChange(false);
    } catch (err) {
      setErrors(fieldErrors(err));
      toast.error(te(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!props.transaction || !confirm(t('transactions.delete_confirm'))) return;
    try {
      await api.deleteTransaction(book.id(), props.transaction.id);
      toast.success(t('common.deleted'));
      props.onSaved();
      props.onOpenChange(false);
    } catch (err) {
      toast.error(te(err));
    }
  };

  const err = (path: string) => errors()[path];

  return (
    <Sheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.transaction ? t('transactions.edit') : t('transactions.new')}
      footer={
        <>
          <Show when={props.transaction && book.canEdit()}>
            <Button variant="ghost" class="mr-auto text-destructive" onClick={remove}>
              <Trash2 /> {t('common.delete')}
            </Button>
          </Show>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button type="submit" form="txn-form" disabled={busy() || !book.canEdit() || activeLines().length < 2}>
            {busy() ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <form id="txn-form" class="grid gap-5" onSubmit={save}>
        <div class="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <Field label={t('transactions.date')} error={err('date')}>
            <Input type="date" required value={date()} onChange={(e) => setDate(e.currentTarget.value)} />
          </Field>
          <Field label={t('transactions.payee')}>
            <Input placeholder={t('transactions.payee_placeholder')} value={payee()} onInput={(e) => setPayee(e.currentTarget.value)} />
          </Field>
        </div>

        <div class="inline-flex w-fit rounded-lg bg-muted p-1 text-sm">
          <For each={['simple', 'split'] as const}>
            {(m) => (
              <button
                type="button"
                class={cn('rounded-md px-3 py-1', mode() === m ? 'bg-background shadow-xs' : 'text-muted-foreground')}
                onClick={() => (m === 'split' ? switchToSplit() : setMode('simple'))}
              >
                {t(`transactions.${m}`)}
              </button>
            )}
          </For>
        </div>

        <Show when={mode() === 'simple'}>
          <div class="grid gap-4">
            <Field label={t('transactions.from')} error={err('lines[1].account_id')}>
              <AccountCombobox
                value={from()}
                onChange={setFrom}
                filter={(a) => a.class === 'asset' || a.class === 'liability'}
                invalid={!!err('lines[1].account_id')}
              />
            </Field>
            <Field label={t('transactions.to')} error={err('lines[0].account_id')}>
              <AccountCombobox value={to()} onChange={setTo} invalid={!!err('lines[0].account_id')} />
            </Field>
            <Field label={foreignOn() ? t('transactions.charged') : t('transactions.amount')} error={err('lines[1].amount')}
              hint={foreignOn() ? t('transactions.foreign_hint') : undefined}>
              <div class="flex items-center gap-2">
                <MoneyInput value={charged()} onInput={(e) => setCharged(e.currentTarget.value)} invalid={!!err('lines[1].amount')} />
                <span class="w-12 text-sm text-muted-foreground">{fromCurrency()}</span>
              </div>
            </Field>
            <Checkbox
              checked={foreignOn()}
              disabled={foreignForced()}
              onChange={(e) => setForeign(e.currentTarget.checked)}
              label={t('transactions.foreign')}
            />
            <Show when={foreignOn()}>
              <Field label={t('transactions.original_amount')} error={err('lines[0].amount') ?? err('lines[0].base_amount')}>
                <div class="flex items-center gap-2">
                  <MoneyInput value={origAmount()} onInput={(e) => setOrigAmount(e.currentTarget.value)} />
                  <Show when={!toAcct()?.commodity} fallback={<span class="w-24 text-sm text-muted-foreground">{toCurrency()}</span>}>
                    <SearchSelect class="w-28 shrink-0" aria-label={t('transactions.currency')} options={commodityOptions(currencies())} value={origCurrency()} onChange={setOrigCurrency} />
                  </Show>
                </div>
              </Field>
            </Show>
          </div>
        </Show>

        <Show when={mode() === 'split'}>
          <div class="grid gap-2">
            <div class="hidden grid-cols-[1fr_7rem_7rem_5rem] gap-2 px-1 text-xs font-medium text-muted-foreground sm:grid">
              <span>{t('transactions.account')}</span>
              <span class="text-right">{t('transactions.debit')}</span>
              <span class="text-right">{t('transactions.credit')}</span>
              <span>{t('transactions.currency')}</span>
            </div>
            <For each={lines}>
              {(line, i) => {
                const c = () => lineCommodity(line);
                const isForeign = () => c() !== base() && lineAmount(line) !== null;
                const set = <K extends keyof Line>(k: K, v: Line[K]) =>
                  setLines((s) => {
                    s[i()][k] = v;
                  });
                return (
                  <div class="grid gap-2 rounded-lg border p-2 sm:border-0 sm:p-0">
                    <div class="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_7rem_7rem_5rem]">
                      <div class="col-span-2 sm:col-span-1">
                        <AccountCombobox
                          value={line.accountId}
                          onChange={(id) => set('accountId', id)}
                          invalid={!!err(`lines[${i()}].account_id`)}
                        />
                      </div>
                      <MoneyInput placeholder={t('transactions.debit')} value={line.debit}
                        onInput={(e) => { set('debit', e.currentTarget.value); if (e.currentTarget.value) set('credit', ''); }}
                        invalid={!!err(`lines[${i()}].amount`)} />
                      <MoneyInput placeholder={t('transactions.credit')} value={line.credit}
                        onInput={(e) => { set('credit', e.currentTarget.value); if (e.currentTarget.value) set('debit', ''); }}
                        invalid={!!err(`lines[${i()}].amount`)} />
                      <Show when={!acct(line.accountId)?.commodity} fallback={<span class="flex items-center text-sm text-muted-foreground">{c()}</span>}>
                        <SearchSelect aria-label={t('transactions.currency')} options={commodityOptions(commodities())} value={line.commodity} onChange={(v) => set('commodity', v)} />
                      </Show>
                    </div>
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-xs text-muted-foreground">
                      <Show when={isForeign()}>
                        <label class="flex items-center gap-2" title={t('transactions.base_hint')}>
                          {t('transactions.base_amount')} ({base()})
                          <MoneyInput
                            class="h-7 w-28"
                            placeholder={lineBase({ ...line, baseOverride: '' }) ? abs(lineBase({ ...line, baseOverride: '' })!) : '—'}
                            value={line.baseOverride}
                            onInput={(e) => set('baseOverride', e.currentTarget.value)}
                            invalid={!!err(`lines[${i()}].base_amount`)}
                          />
                        </label>
                        <Show when={kind(c()) === 'security' && cmp(lineAmount(line) ?? '0', '0') > 0}>
                          <label class="flex items-center gap-2">
                            {t('transactions.unit_cost')} ({commodity(c())?.quote_currency})
                            <MoneyInput class="h-7 w-24" value={line.unitCost} onInput={(e) => set('unitCost', e.currentTarget.value)} />
                          </label>
                        </Show>
                        <Show when={lineBase(line) === null}>
                          <span class="text-destructive">{missingReason(line)}</span>
                        </Show>
                      </Show>
                      <Show when={c() === base() && !balanced() && !unknownBase() && line.accountId}>
                        <button type="button" class="underline-offset-2 hover:underline" onClick={() => fillRemainder(i())}>
                          {t('transactions.fill_remainder')}
                        </button>
                      </Show>
                      <Checkbox checked={line.cleared} onChange={(e) => set('cleared', e.currentTarget.checked)} label={t('transactions.cleared')} />
                      <input
                        class="min-w-24 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/60"
                        placeholder={t('transactions.memo')}
                        value={line.memo}
                        onInput={(e) => set('memo', e.currentTarget.value)}
                      />
                      <Show when={lines.length > 2}>
                        <button type="button" aria-label={t('common.remove')} class="hover:text-destructive"
                          onClick={() =>
                            setLines((s) => {
                              s.splice(i(), 1);
                            })
                          }>
                          <Trash2 class="size-4" />
                        </button>
                      </Show>
                    </div>
                  </div>
                );
              }}
            </For>
            <Button variant="outline" size="sm" class="w-fit" onClick={() =>
                setLines((s) => {
                  s.push(emptyLine(base()));
                })
              }>
              <Plus /> {t('transactions.add_line')}
            </Button>
          </div>
        </Show>

        <div class={cn('flex items-center justify-between rounded-lg px-3 py-2 text-sm', balanced() ? 'bg-muted' : 'bg-destructive/10 text-destructive')}>
          <span>{balanced() ? t('transactions.balanced') : t('transactions.imbalance')}</span>
          <Show when={!balanced() && !unknownBase()}>
            <Money amount={imbalance()} currency={base()} />
          </Show>
          <Show when={unknownBase()}>
            <span>{t('transactions.base_missing')}</span>
          </Show>
        </div>
        <Show when={err('lines')}>
          <p class="text-sm text-destructive">{err('lines')}</p>
        </Show>

        <div class="grid gap-4 sm:grid-cols-2">
          <Field label={t('transactions.tags')} hint={t('transactions.tags_hint')}>
            <Input value={tags()} onInput={(e) => setTags(e.currentTarget.value)} />
          </Field>
          <Field label={t('transactions.memo')}>
            <Input value={memo()} onInput={(e) => setMemo(e.currentTarget.value)} />
          </Field>
        </div>

        <Show when={props.transaction?.items.length}>
          <div class="grid gap-1">
            <span class="text-sm font-medium">{t('transactions.items')}</span>
            <ul class="grid gap-0.5 rounded-md border px-3 py-2 text-sm">
              <For each={props.transaction!.items}>
                {(it) => (
                  <li class="flex min-w-0 items-baseline justify-between gap-3">
                    <span class="min-w-0 truncate">
                      {it.description}
                      <Show when={it.quantity && it.unit_price}>
                        <span class="text-muted-foreground"> · {strip(it.quantity!)} × {strip(it.unit_price!)}</span>
                      </Show>
                      <Show when={it.account_id}>
                        {(acct) => <span class="text-muted-foreground"> → {book.byId().get(acct()) ? book.name(book.byId().get(acct())!) : ''}</span>}
                      </Show>
                    </span>
                    <Money class="shrink-0 tabular-nums" amount={it.amount} currency={it.currency ?? base()} />
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        <Attachments
          bookId={book.id()}
          attachments={files()}
          queued={queued()}
          canEdit={book.canEdit()}
          busy={uploading()}
          onAdd={(list) => void addFiles(list)}
          onRemove={(a) => void removeFile(a)}
          onUnqueue={(i) => setQueued((cur) => cur.filter((_, j) => j !== i))}
        />
      </form>
    </Sheet>
  );
}
