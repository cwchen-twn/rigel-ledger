import { useParams, useSearchParams } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { createMemo, For, latest, Match, Show, Switch } from 'solid-js';
import { FieldBoundary, LoadBoundary } from '~/components/LoadBoundary';
import { api } from '~/api/client';
import type { AccountClass, CfClass, RateUsed, ReportLine } from '~/api/types';
import { PageHeader } from '~/components/AppShell';
import { Money } from '~/components/Money';
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card';
import { Field, Input } from '~/components/ui/input';
import { Skeleton } from '~/components/ui/misc';
import { SearchSelect } from '~/components/ui/search-select';
import { useI18n } from '~/i18n';
import { cn } from '~/lib/cn';
import { formatDate, today } from '~/lib/dates';
import { commodityOptions } from '~/lib/options';
import { retry } from '~/lib/reload';
import { useBook } from '~/stores/book';
import { useSession } from '~/stores/session';

const TABS = ['balance-sheet', 'income-statement', 'cash-flow', 'tags'] as const;
type Tab = (typeof TABS)[number];

/** A row: label left, amount right; `strong` for subtotals. */
function Row(props: { label: JSX.Element; amount: string; currency: string; depth?: number; strong?: boolean; hint?: JSX.Element; signed?: boolean }) {
  return (
    <div class={cn('flex items-baseline justify-between gap-4 py-1.5 text-sm', props.strong && 'border-t font-medium')}>
      <span class="min-w-0" style={{ 'padding-left': `${(props.depth ?? 0) * 1.25}rem` }}>
        {props.label}
        <Show when={props.hint}><span class="ml-2 text-xs text-muted-foreground">{props.hint}</span></Show>
      </span>
      <Money amount={props.amount} currency={props.currency} signed={props.signed} />
    </div>
  );
}

/** The account tree of one class, from report lines keyed by account. */
function Tree(props: { lines: ReportLine[]; cls: AccountClass | AccountClass[]; currency: string; baseCurrency?: string }) {
  const { t } = useI18n();
  const book = useBook();
  const byId = createMemo(() => new Map(props.lines.map((l) => [l.account_id, l])));
  const classes = () => (Array.isArray(props.cls) ? props.cls : [props.cls]);
  const kids = (parent: number | null) =>
    (book.children().get(parent) ?? []).filter((a) => classes().includes(a.class) && byId().has(a.id));
  const Node = (p: { id: number; depth: number }): JSX.Element => {
    const acc = () => book.byId().get(p.id)!;
    const line = () => byId().get(p.id)!;
    return (
      <>
        <Row
          depth={p.depth}
          label={book.name(acc())}
          amount={line().total}
          currency={props.currency}
          hint={line().revalued && props.baseCurrency ? <>{t('reports.cost')} <Money amount={line().historical ?? '0'} currency={props.baseCurrency} /></> : undefined}
        />
        <For each={kids(p.id)}>{(k) => <Node id={k.id} depth={p.depth + 1} />}</For>
      </>
    );
  };
  return <For each={kids(null)}>{(a) => <Node id={a.id} depth={0} />}</For>;
}

function RatesFootnote(props: { rates: RateUsed[]; missing: string[]; currency: string; base: string }) {
  const { t } = useI18n();
  const { user } = useSession();
  return (
    <div class="grid gap-2 text-xs text-muted-foreground">
      <Show when={props.missing.length}>
        <p class="rounded-md bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-400">
          {t('reports.missing', { list: props.missing.join(', ') })}
        </p>
      </Show>
      <Show when={props.currency !== props.base}>
        <p>{t('reports.translated', { base: props.base, currency: props.currency })}</p>
      </Show>
      <Show when={props.rates.length}>
        <p class="font-medium">{t('reports.rates_used')}</p>
        <ul class="grid gap-0.5 sm:grid-cols-2">
          <For each={props.rates}>
            {(r) => (
              <li class="tabular-nums">
                1 {r.from} = {r.rate} {r.to} · {formatDate(r.date, user()?.date_format ?? 'YYYY-MM-DD')}
                <Show when={r.path === 'via USD'}> · {t('reports.via_usd')}</Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}

export default function Reports() {
  const { t } = useI18n();
  const { user, currencies, refetchCommodities } = useSession();
  const book = useBook();
  const params = useParams();
  const [search, setSearch] = useSearchParams();
  const tab = (): Tab => (TABS.includes(params.tab as Tab) ? (params.tab as Tab) : 'balance-sheet');
  const str = (v: string | string[] | undefined) => (typeof v === 'string' ? v : '');
  const to = () => str(search.to) || today();
  const from = () => str(search.from) || `${to().slice(0, 4)}-01-01`;
  const currency = () => str(search.currency) || user()?.display_currency || book.book()?.base_currency || 'USD';

  // One memo per tab: only the one on screen loads.
  const bs = createMemo(() => (tab() === 'balance-sheet' ? api.balanceSheet(book.id(), to(), currency()) : undefined));
  const is = createMemo(() => (tab() === 'income-statement' ? api.incomeStatement(book.id(), from(), to(), currency()) : undefined));
  const cf = createMemo(() => (tab() === 'cash-flow' ? api.cashFlow(book.id(), from(), to(), currency()) : undefined));
  const tags = createMemo(() => (tab() === 'tags' ? api.tagReport(book.id(), currency()) : undefined));
  const tagName = () => str(search.tag);
  const tag = createMemo(() => (tab() === 'tags' && tagName() ? api.tagDetail(book.id(), tagName(), currency()) : undefined));
  const current = () => (tab() === 'balance-sheet' ? bs : tab() === 'income-statement' ? is : tab() === 'cash-flow' ? cf : tags);
  const reloadAll = (...sources: Parameters<typeof retry>) => {
    book.refetchBook();
    book.refetchAccounts();
    refetchCommodities();
    retry(...sources)();
  };
  // The tab and the controls follow a click at once; the report follows when
  // it has loaded.
  const shownTab = () => latest(tab);

  const cfClasses: CfClass[] = ['operating', 'investing', 'financing'];

  return (
    <>
      <PageHeader title={t('reports.title')} />
      <nav class="mb-4 flex gap-1 overflow-x-auto border-b" role="tablist" aria-label={t('reports.title')}>
        <For each={TABS}>
          {(k) => (
            // latest(): a date just changed goes along even while its report loads.
            <a href={`/b/${book.id()}/reports/${k}?${latest(() => new URLSearchParams(Object.entries(search).filter(([, v]) => typeof v === 'string') as [string, string][]).toString())}`}
              role="tab" aria-selected={shownTab() === k ? 'true' : 'false'}
              class={cn('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm', shownTab() === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>
              {t(`reports.tab_${k.replace(/-/g, '_')}`)}
            </a>
          )}
        </For>
      </nav>

      <div class="mb-6 grid gap-3 sm:grid-cols-[repeat(3,minmax(0,12rem))]">
        <Show when={shownTab() !== 'balance-sheet' && shownTab() !== 'tags'}>
          <Field label={t('reports.from')}>
            <Input type="date" value={latest(from)} onChange={(e) => setSearch({ from: e.currentTarget.value })} />
          </Field>
        </Show>
        <Show when={shownTab() !== 'tags'}>
          <Field label={shownTab() === 'balance-sheet' ? t('reports.as_of') : t('reports.to')}>
            <Input type="date" value={latest(to)} onChange={(e) => setSearch({ to: e.currentTarget.value })} />
          </Field>
        </Show>
        <Field label={t('reports.currency')}>
          <FieldBoundary onRetry={refetchCommodities}>
            <SearchSelect options={commodityOptions(currencies())} value={latest(currency)} onChange={(c) => setSearch({ currency: c })} />
          </FieldBoundary>
        </Field>
      </div>

      <LoadBoundary on={tab()} onRetry={() => reloadAll(current())} fallback={<Skeleton class="h-96 w-full" />}>
        <Switch fallback={<Skeleton class="h-96 w-full" />}>
          <Match when={tab() === 'balance-sheet' && bs()}>
            {(r) => (
              <div class="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle>{t('class.asset')}</CardTitle></CardHeader>
                  <CardContent>
                    <Tree lines={r().lines} cls="asset" currency={r().currency} baseCurrency={r().base_currency} />
                    <Row strong label={t('reports.current_assets')} amount={r().current_assets} currency={r().currency} />
                    <Row label={t('reports.non_current_assets')} amount={r().non_current_assets} currency={r().currency} />
                    <Row strong label={t('reports.total_assets')} amount={r().total_assets} currency={r().currency} />
                  </CardContent>
                </Card>
                <div class="grid content-start gap-6">
                  <Card>
                    <CardHeader><CardTitle>{t('class.liability')}</CardTitle></CardHeader>
                    <CardContent>
                      <Tree lines={r().lines} cls="liability" currency={r().currency} baseCurrency={r().base_currency} />
                      <Row strong label={t('reports.current_liabilities')} amount={r().current_liabilities} currency={r().currency} />
                      <Row label={t('reports.non_current_liabilities')} amount={r().non_current_liabilities} currency={r().currency} />
                      <Row strong label={t('reports.total_liabilities')} amount={r().total_liabilities} currency={r().currency} />
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader><CardTitle>{t('class.equity')}</CardTitle></CardHeader>
                    <CardContent>
                      <Tree lines={r().lines} cls="equity" currency={r().currency} />
                      <Row label={t('reports.accumulated_result')} amount={r().accumulated_result} currency={r().currency} signed />
                      <Row label={t('reports.unrealised')} amount={r().unrealised} currency={r().currency} signed
                        hint={t('reports.unrealised_hint')} />
                      <Row strong label={t('reports.total_equity')} amount={r().total_equity} currency={r().currency} />
                    </CardContent>
                  </Card>
                </div>
                <div class="lg:col-span-2">
                  <RatesFootnote rates={r().rates_used} missing={r().missing} currency={r().currency} base={r().base_currency} />
                </div>
              </div>
            )}
          </Match>

          <Match when={tab() === 'income-statement' && is()}>
            {(r) => (
              <div class="grid gap-6">
                <Card>
                  <CardContent class="pt-2">
                    <p class="pt-2 text-sm font-medium">{t('class.income')}</p>
                    <Tree lines={r().lines} cls="income" currency={r().currency} />
                    <Row strong label={t('reports.total_income')} amount={r().income} currency={r().currency} />
                    <p class="pt-4 text-sm font-medium">{t('class.expense')}</p>
                    <Tree lines={r().lines} cls="expense" currency={r().currency} />
                    <Row strong label={t('reports.total_expenses')} amount={r().expenses} currency={r().currency} />
                    <Row label={t('reports.unrealised_change')} amount={r().unrealised} currency={r().currency} signed hint={t('reports.unrealised_hint')} />
                    <Row strong label={t('reports.net_result')} amount={r().net_result} currency={r().currency} signed />
                  </CardContent>
                </Card>
                <RatesFootnote rates={r().rates_used} missing={r().missing} currency={r().currency} base={r().base_currency} />
              </div>
            )}
          </Match>

          <Match when={tab() === 'cash-flow' && cf()}>
            {(r) => (
              <div class="grid gap-6">
                <Card>
                  <CardContent class="pt-2">
                    <Row strong label={t('reports.opening_cash')} amount={r().opening} currency={r().currency} />
                    <For each={cfClasses}>
                      {(c) => (
                        <>
                          <p class="pt-4 text-sm font-medium">{t(`cf.${c}`)}</p>
                          <For each={r().lines.filter((l) => l.class === c)} keyed={(l) => l.account_id}>
                            {(l) => <Row depth={1} label={book.byId().get(l().account_id) ? book.path(l().account_id) : `#${l().account_id}`} amount={l().amount} currency={r().currency} signed />}
                          </For>
                          <Row strong label={t('reports.net_flow', { section: t(`cf.${c}`) })} amount={r()[c]} currency={r().currency} signed />
                        </>
                      )}
                    </For>
                    <Row label={t('reports.fx_effect')} amount={r().fx_effect} currency={r().currency} signed />
                    <Row strong label={t('reports.closing_cash')} amount={r().closing} currency={r().currency} />
                  </CardContent>
                </Card>
                <RatesFootnote rates={r().rates_used} missing={r().missing} currency={r().currency} base={r().base_currency} />
              </div>
            )}
          </Match>
          <Match when={tab() === 'tags' && tags()}>
            {(r) => (
              <div class="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle>{t('reports.tags_title')}</CardTitle></CardHeader>
                  <CardContent>
                    <Show when={r().tags.length} fallback={<p class="text-sm text-muted-foreground">{t('reports.no_tags')}</p>}>
                      <ul class="grid gap-1">
                        <For each={r().tags}>
                          {(g) => (
                            <li>
                              <button
                                type="button"
                                onClick={() => setSearch({ tag: g.name })}
                                class={cn('flex w-full items-baseline justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent',
                                  tagName().toLowerCase() === g.name.toLowerCase() && 'bg-accent')}
                              >
                                <span class="grid">
                                  <span class="font-medium">{g.name}</span>
                                  <span class="text-xs text-muted-foreground">
                                    {formatDate(g.first, user()?.date_format ?? 'YYYY-MM-DD')} – {formatDate(g.last, user()?.date_format ?? 'YYYY-MM-DD')} · {t('reports.tag_count', { n: g.transactions })}
                                  </span>
                                </span>
                                <Money amount={g.expenses} currency={r().currency} />
                              </button>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </CardContent>
                </Card>
                {/* Gone as soon as the URL has no tag: the memo alone would keep the last one. */}
              <Show when={tagName()}>
                <LoadBoundary onRetry={() => reloadAll(tag)}>
                  <Show when={tag()}>
                    {(d) => (
                      <Card>
                        <CardHeader><CardTitle>{d().name}</CardTitle></CardHeader>
                        <CardContent>
                          <Tree lines={d().lines} cls="expense" currency={d().currency} />
                          <Row strong label={t('reports.tag_total')} amount={d().expenses} currency={d().currency} />
                        </CardContent>
                      </Card>
                    )}
                  </Show>
                </LoadBoundary>
              </Show>
              <div class="lg:col-span-2">
                  <RatesFootnote rates={r().rates_used} missing={r().missing} currency={r().currency} base={r().base_currency} />
                </div>
              </div>
            )}
          </Match>
        </Switch>
      </LoadBoundary>
    </>
  );
}
