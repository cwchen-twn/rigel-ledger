import { ChevronRight, CircleCheck, CircleAlert } from '@lucide/solid';
import { createMemo, createSignal, For, latest, Show } from 'solid-js';
import { LoadBoundary, Quiet } from '~/components/LoadBoundary';
import { api } from '~/api/client';
import type { Account, AccountBalance, AccountClass } from '~/api/types';
import { PageHeader } from '~/components/AppShell';
import { Money } from '~/components/Money';
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card';
import { Checkbox, Input } from '~/components/ui/input';
import { buttonVariants } from '~/components/ui/button';
import { EmptyState, Skeleton } from '~/components/ui/misc';
import { useI18n } from '~/i18n';
import { cn } from '~/lib/cn';
import { today } from '~/lib/dates';
import { add, isZero, neg, sub } from '~/lib/money';
import { retry } from '~/lib/reload';
import { CLASS_ORDER, naturalAmount, useBook } from '~/stores/book';
import { useSession } from '~/stores/session';

/**
 * Every account's balance as of a date, rolled up the tree. Assets and
 * liabilities are shown at value (the date's rates and prices, as on the
 * balance sheet), with the cost underneath when it differs; equity gains the
 * unrealised line, so assets = liabilities + equity still reads off the page.
 * This is the only "trial balance" the system keeps: the check at the bottom
 * sums the base amounts as posted, is zero by construction and is shown so it
 * can be seen to be.
 */
export default function Overview() {
  const { t } = useI18n();
  const { refetchCommodities } = useSession();
  const book = useBook();
  const [asOf, setAsOf] = createSignal(today());
  const [showZero, setShowZero] = createSignal(false);
  const [collapsed, setCollapsed] = createSignal<Set<number>>(new Set());
  const balances = createMemo(() => api.balances(book.id(), asOf()));
  const reloadAll = () => {
    book.refetchBook();
    book.refetchAccounts();
    refetchCommodities();
    retry(balances)();
  };

  const byAccount = createMemo(() => new Map(balances().accounts.map((b) => [b.account_id, b])));
  const base = () => balances().base_currency;
  const total = (cls: AccountClass) => naturalAmount(balances().class_values?.[cls] ?? balances().class_totals[cls] ?? '0', cls);
  const unrealised = () => balances().unrealised ?? '0';
  const netIncome = () => add(total('income'), neg(total('expense')));
  const netWorth = () => add(total('asset'), neg(total('liability')));

  // An account holding nothing is empty even if its history left an exchange
  // difference at cost; its value is zero.
  const isEmpty = (b?: AccountBalance) => !b || (isZero(b.total_value) && b.total_amounts.length === 0);
  const visibleChildren = (parent: number | null, cls: AccountClass) =>
    (book.children().get(parent) ?? []).filter(
      (a) => a.class === cls && (showZero() || !isEmpty(byAccount().get(a.id))) && (!a.archived || !isEmpty(byAccount().get(a.id))),
    );

  const toggle = (id: number) => {
    const s = new Set(collapsed());
    s.has(id) ? s.delete(id) : s.add(id);
    setCollapsed(s);
  };

  function Row(props: { account: Account; depth: number }) {
    const bal = () => byAccount().get(props.account.id);
    const kids = () => visibleChildren(props.account.id, props.account.class);
    const expanded = () => !collapsed().has(props.account.id);
    // Its own holdings only: a parent's row would otherwise repeat every
    // child's currency and share count above its total.
    const foreign = () => (bal()?.amounts ?? []).filter((a) => a.commodity !== base());
    const revalued = () => !!bal() && !isZero(sub(bal()!.total_value, bal()!.total_base_amount));
    return (
      <>
        <div
          class={cn('flex items-center gap-2 border-b py-2 pr-1 text-sm last:border-b-0', props.account.is_placeholder && 'font-medium')}
          style={{ 'padding-left': `${props.depth * 1.25}rem` }}
        >
          <Show when={kids().length > 0} fallback={<span class="w-4" />}>
            <button type="button" aria-label="toggle" class="text-muted-foreground" onClick={() => toggle(props.account.id)}>
              <ChevronRight class={cn('size-4 transition-transform', expanded() && 'rotate-90')} />
            </button>
          </Show>
          <span class="min-w-0 flex-1 truncate">{book.name(props.account)}</span>
          <For each={foreign()}>
            {(a) => (
              <span class="hidden text-xs text-muted-foreground sm:inline">
                <Money amount={naturalAmount(a.amount, props.account.class)} currency={a.commodity} />
              </span>
            )}
          </For>
          <span class="flex w-36 shrink-0 flex-col items-end">
            <Money class="text-right" signed amount={naturalAmount(bal()?.total_value ?? '0', props.account.class)} currency={base()} />
            <Show when={revalued()}>
              <span class="text-xs text-muted-foreground">
                {t('reports.cost')} <Money amount={naturalAmount(bal()!.total_base_amount, props.account.class)} currency={base()} />
              </span>
            </Show>
          </span>
        </div>
        <Show when={expanded()}>
          <For each={kids()}>{(k) => <Row account={k} depth={props.depth + 1} />}</For>
        </Show>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t('overview.title')}
        actions={
          <>
            <Checkbox checked={showZero()} onChange={(e) => setShowZero(e.currentTarget.checked)} label={t('overview.show_zero')} />
            <label class="flex items-center gap-2 text-sm text-muted-foreground">
              {t('overview.as_of')}
              <Input type="date" class="w-40" value={latest(asOf)} onChange={(e) => e.currentTarget.value && setAsOf(e.currentTarget.value)} />
            </label>
          </>
        }
      />

      <div class="mb-6 grid gap-4 sm:grid-cols-3">
        <For each={[
          { label: t('overview.net_worth'), value: netWorth },
          { label: t('overview.total_assets'), value: () => total('asset') },
          { label: t('overview.total_liabilities'), value: () => total('liability') },
        ]}>
          {(kpi) => (
            <Card class="gap-1 py-4">
              <CardHeader class="px-4">
                <span class="text-sm text-muted-foreground">{kpi.label}</span>
              </CardHeader>
              <CardContent class="px-4">
                <Quiet fallback={<Skeleton class="h-7 w-32" />}>
                  <Money class="text-2xl font-semibold" signed amount={kpi.value()} currency={base()} />
                </Quiet>
              </CardContent>
            </Card>
          )}
        </For>
      </div>

      <LoadBoundary onRetry={reloadAll} fallback={<Skeleton class="h-64 w-full" />}>
        <Show when={balances().accounts.some((a) => !isEmpty(a)) || showZero()} fallback={
          <EmptyState title={t('overview.empty_title')}>
            <p class="mb-3">{t('overview.empty_hint')}</p>
            <a href={`/b/${book.id()}/accounts?new=bank`} class={buttonVariants({ size: 'sm' })}>{t('overview.add_bank')}</a>
          </EmptyState>
        }>
          <Show when={balances().missing?.length}>
            <p class="mb-4 rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
              {t('reports.missing', { list: balances().missing.join(', ') })}
            </p>
          </Show>
          <div class="grid gap-4 lg:grid-cols-2">
            <For each={CLASS_ORDER}>
              {(cls) => (
                <Card class="gap-2 py-4">
                  <CardHeader class="flex flex-row items-center justify-between px-4">
                    <CardTitle class="text-base">{t(`class.${cls}`)}</CardTitle>
                    {/* Equity includes the result to date, so assets = liabilities + equity reads off the page. */}
                    <Money class="font-semibold" signed amount={cls === 'equity' ? add(add(total('equity'), netIncome()), unrealised()) : total(cls)} currency={base()} />
                  </CardHeader>
                  <CardContent class="px-4">
                    <For each={visibleChildren(null, cls)}>{(a) => <Row account={a} depth={0} />}</For>
                    <Show when={cls === 'equity'}>
                      <div class="flex items-center gap-2 py-2 pl-6 text-sm italic text-muted-foreground">
                        <span class="flex-1">{t('overview.net_income')}</span>
                        <Money class="w-36 text-right" signed amount={netIncome()} currency={base()} />
                      </div>
                      <div class="flex items-center gap-2 py-2 pl-6 text-sm italic text-muted-foreground">
                        <span class="min-w-0 flex-1">
                          {t('reports.unrealised')}
                          <span class="block text-xs not-italic">{t('reports.unrealised_hint')}</span>
                        </span>
                        <Money class="w-36 text-right" signed amount={unrealised()} currency={base()} />
                      </div>
                    </Show>
                  </CardContent>
                </Card>
              )}
            </For>
          </div>
          <div class="mt-4 flex items-center justify-end gap-2 text-sm text-muted-foreground">
            <span>{t('overview.check')}:</span>
            <Show
              when={isZero(balances().check)}
              fallback={<span class="flex items-center gap-1 text-destructive"><CircleAlert class="size-4" />{t('overview.check_bad')} {balances().check}</span>}
            >
              <span class="flex items-center gap-1 text-positive"><CircleCheck class="size-4" />{t('overview.check_ok')}</span>
            </Show>
          </div>
        </Show>
      </LoadBoundary>
    </>
  );
}
