<script lang="ts">
  import { slide } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { prefersReducedMotion } from 'svelte/motion';
  import { formatMoney } from '../lib/form/amount';
  import {
    breakDownExpense, calculateBill, paymentRoutes, type Debt, type PlannedPayment, type Route, type SourcedDebt,
  } from '../lib/money';
  import { duplicateDraft, editDraft, newDraft, type Draft, type SavedExpense } from '../lib/form/draft';
  import { arrowKey, type Scene } from '../lib/graph/graph';
  import { failureText } from '../lib/party/api';
  import { colourOf, css, textOn } from '../lib/party/colours';
  import { newId } from '../lib/party/ids';
  import { Party, today } from '../lib/party/party.svelte';
  import ExpenseSheet from './ExpenseSheet.svelte';
  import Graph from './Graph.svelte';
  import Join from './Join.svelte';
  import Marble from './Marble.svelte';
  import PeopleSheet from './PeopleSheet.svelte';
  import Roll from './Roll.svelte';

  let { id, secret, onhome }: { id: string; secret: string; onhome: () => void } = $props();

  // App creates a new page for each party, so these never change.
  // svelte-ignore state_referenced_locally
  const party = new Party(id, secret);

  type Tab = 'expenses' | 'debts' | 'plan';
  const tabs: [Tab, string][] = [['expenses', 'Expenses'], ['debts', 'Debts'], ['plan', 'Settle up']];
  let tab = $state<Tab>('expenses');
  let focus = $state<string | null>(null);
  /** The row showing its explanation. */
  let open = $state<string | null>(null);
  let showOthers = $state(false);
  let sheet = $state.raw<{ draft: Draft; opened: SavedExpense | undefined } | null>(null);
  let people = $state(false);
  let toast = $state.raw<{ text: string; undo?: () => Promise<unknown> } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let graph = $state<Graph>();
  let listBox = $state<HTMLDivElement>();

  const who = $derived(focus ?? party.me);
  const balance = $derived(party.balances.get(who) ?? 0);
  const money = (amount: number) => formatMoney(amount, party.info.currency);
  const me = $derived(colourOf(party.member(party.me).colour));
  const ordered = $derived([
    ...party.members.filter((member) => member.id === party.me),
    ...party.members.filter((member) => member.id !== party.me),
  ]);
  const name = (member: string, start = false) =>
    member === party.me ? (start ? 'You' : 'you') : party.member(member).name;
  const list = (names: string[]) =>
    names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

  /** Says which debts a payment clears, such as "Through Sam: You owe Sam, Sam owes Priya". */
  function explain({ people }: Route): string {
    const steps = people.slice(1).map((to, i) =>
      `${name(people[i]!, i === 0)} ${people[i] === party.me ? 'owe' : 'owes'} ${name(to)}`);
    const between = people.slice(1, -1).map((member) => name(member));
    return between.length ? `Through ${list(between)}: ${steps.join(', ')}` : `${steps[0]} directly`;
  }

  const involves = (debt: { from: string; to: string }) => debt.from === who || debt.to === who;
  const peopleIn = (expense: SavedExpense) => {
    const { split } = expense;
    switch (split.method) {
      case 'equal': return split.members;
      case 'amounts': return split.amounts.map((entry) => entry.member);
      case 'shares': return split.shares.map((entry) => entry.member);
      case 'itemised': return [...new Set(split.items.flatMap((item) => item.sharedBy.map((s) => s.member)))];
    }
  };
  const total = (expense: SavedExpense) => formatMoney(calculateBill(expense).total, expense.currency);
  const titleOf = (recordId: string) => party.expenses.find((expense) => expense.id === recordId)?.title || 'Expense';

  const expenses = $derived(party.expenses.filter((expense) =>
    !focus || expense.payers.some((payer) => payer.member === focus) || peopleIn(expense).includes(focus)));
  const payments = $derived(party.settlements.filter((settlement) =>
    settlement.payment && (!focus || involves(settlement.payment))));
  const debts = $derived({ mine: party.debts.filter(involves), others: focus ? [] : party.debts.filter((d) => !involves(d)) });
  const plan = $derived({
    mine: party.plan.payments.filter(involves), others: focus ? [] : party.plan.payments.filter((p) => !involves(p)),
  });

  const highlight = $derived.by((): Scene['highlight'] => {
    if (open?.startsWith('arrow:')) return { arrow: open.slice(6) };
    const expense = open && party.expenses.find((e) => e.id === open);
    if (expense) return { people: [...expense.payers.map((payer) => payer.member), ...peopleIn(expense)] };
    return focus ? { people: [focus], arrowsOf: focus } : null;
  });
  const typical = $derived(
    party.expenses
      .flatMap((e) => [...breakDownExpense(e, party.info.currency, 'off').shares.values()])
      .reduce((sum, share) => sum + share, 0) / Math.max(1, party.members.length),
  );
  const scene = $derived({ debts: party.debts, plan: party.plan, showPlan: tab === 'plan', typical, highlight });

  $effect(() => {
    party.refresh();
    const refresh = () => document.visibilityState === 'visible' && party.refresh();
    const timer = setInterval(refresh, 20_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(toastTimer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  });

  function say(text: string, undo?: () => Promise<unknown>) {
    clearTimeout(toastTimer);
    toast = { text, ...(undo && { undo }) };
    toastTimer = setTimeout(() => (toast = null), undo ? 10_000 : 5_000);
  }

  async function attempt(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (error) {
      say(failureText(error));
      party.refresh();
    }
  }

  function undo() {
    const action = toast?.undo;
    toast = null;
    if (action) attempt(action);
  }

  const toggle = (row: string) => (open = open === row ? null : row);

  /** Scrolls an opened explanation clear of the plus button and any message. */
  function reveal(info: HTMLElement) {
    const timer = setTimeout(() => {
      if (!listBox) return;
      const hidden = info.getBoundingClientRect().bottom - (listBox.getBoundingClientRect().bottom - 145);
      if (hidden > 0) listBox.scrollBy({ top: hidden, behavior: prefersReducedMotion.current ? 'auto' : 'smooth' });
    }, moving.duration + 20);
    return () => clearTimeout(timer);
  }
  function select(next: Tab) {
    tab = next;
    open = null;
    if (listBox) listBox.scrollTop = 0;
  }
  function look(member: string) {
    focus = focus === member ? null : member;
    open = null;
    graph?.bump(member);
  }

  function add() {
    sheet = {
      draft: newDraft({
        id: newId(), created: Date.now(), date: today(), currency: party.info.currency,
        payer: party.me, members: party.members.map((member) => member.id),
      }),
      opened: undefined,
    };
  }

  function edit(expense: SavedExpense) {
    sheet = { draft: editDraft(expense), opened: expense };
  }

  function duplicate(expense: SavedExpense) {
    const rate = party.info.rates[expense.currency.code];
    sheet = { draft: duplicateDraft(expense, { id: newId(), created: Date.now(), date: today(), rate }), opened: undefined };
  }

  function saved(expense: SavedExpense, previous: SavedExpense | undefined) {
    sheet = null;
    focus = open = null;
    tab = 'expenses';
    say(previous ? 'Changes saved' : 'Expense added', () =>
      previous ? party.saveExpense(previous, expense) : party.setDeleted(expense.id, true));
  }

  function remove(record: string, text: string) {
    open = null;
    say(text, () => party.setDeleted(record, false));
    attempt(() => party.setDeleted(record, true));
  }

  function pay(payment: PlannedPayment) {
    const { clears, ...details } = payment;
    graph?.pay(payment);
    settle(details, clears, `${name(payment.from, true)} paid ${name(payment.to)} ${money(payment.amountPaid)}`);
  }

  function settle(payment: Omit<PlannedPayment, 'clears'> | null, clears: Debt[], text: string) {
    open = null;
    const saving = party.settle(payment, clears);
    // Undo waits for the save, so it works however quickly it is tapped.
    say(text, async () => party.setDeleted(await saving, true));
    attempt(() => saving);
  }

  const moving = $derived({ duration: prefersReducedMotion.current ? 0 : 260 });
</script>

<svelte:head><title>{party.info.name ? `${party.info.name} · Spence` : 'Spence'}</title></svelte:head>

{#snippet debtRow(debt: SourcedDebt)}
  {@const key = `arrow:${arrowKey(debt.from, debt.to)}`}
  <button class="row" aria-expanded={open === key} onclick={() => toggle(key)}>
    <Marble {...party.member(debt.from === who ? debt.to : debt.from)} />
    <span>{name(debt.from, true)} {debt.from === party.me ? 'owe' : 'owes'} {name(debt.to)}</span>
    <em>{money(debt.amount)}</em>
  </button>
  {#if open === key}
    <div class="info" transition:slide={moving} {@attach reveal}>
      {#each debt.sources as source (source.recordId)}
        <p><span>{source.type === 'expense' ? titleOf(source.recordId) : 'Earlier payment'}</span><span>{money(source.amount)}</span></p>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet paymentRow(payment: PlannedPayment)}
  {@const key = `arrow:${arrowKey(payment.from, payment.to)}`}
  <div class="split">
    <button class="row" aria-expanded={open === key} onclick={() => toggle(key)}>
      <Marble {...party.member(payment.from === who ? payment.to : payment.from)} />
      <span>{name(payment.from, true)} {payment.from === party.me ? 'pay' : 'pays'} {name(payment.to)}</span>
      <em>{money(payment.amountPaid)}</em>
    </button>
    <button class="paid" onclick={() => pay(payment)}
      aria-label="Mark as paid: {name(payment.from, true)} to {name(payment.to)}">Mark paid</button>
  </div>
  {#if open === key}
    <div class="info" transition:slide={moving} {@attach reveal}>
      {#each paymentRoutes(payment) as route (route.people.join())}
        <p>
          <span>
            {explain(route)}
          </span>
          <span>{money(route.amount)}</span>
        </p>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet othersToggle(count: number, shown: boolean)}
  <button class="more" aria-expanded={shown} onclick={() => (showOthers = !showOthers)}>
    {shown ? 'Hide' : count} between others
  </button>
{/snippet}

{#if party.status === 'join'}
  <Join {party} />
{:else if party.status !== 'ready'}
  <main class="page">
    {#if party.status === 'loading'}
      <p class="dim">Opening…</p>
    {:else}
      <h1>
        {party.status === 'denied' ? 'This link does not work'
          : party.status === 'offline' ? 'You are offline' : 'This party cannot be opened'}
      </h1>
      <p>
        {party.status === 'denied'
          ? 'It may be incomplete, or the party may have been deleted after a long time without use. Ask someone in the party for the link again.'
          : party.status === 'offline' ? 'Connect to the internet to open this party.'
          : 'It may have been made with a newer version of Spence. Reload the page to update.'}
      </p>
      <button class="primary" onclick={() => { party.status = 'loading'; party.refresh(); }}>Try again</button>
      <button class="link" onclick={onhome}>All parties</button>
    {/if}
  </main>
{:else}
  <main>
    <header>
      <button class="party" onclick={onhome} aria-label="All parties, now in {party.info.name}">{party.info.name}</button>
      <button class="quiet" onclick={() => (people = true)}>{party.members.length > 1 ? 'People' : 'Invite people'}</button>
    </header>
    <div class="balance">
      <span class="dim">
        {name(who, true)}
        {balance < 0 ? (who === party.me ? 'owe' : 'owes')
          : `${who === party.me ? 'are' : 'is'} ${balance > 0 ? 'owed' : party.debts.some(involves) ? 'even' : 'settled'}`}
      </span>
      <div class="big"><Roll text={money(Math.abs(balance))} /></div>
    </div>
    <Graph bind:this={graph} people={ordered} {scene} {focus} onfocus={look} />

    <div class="tabs" role="group" aria-label="View">
      <span class="pill" style:transform="translateX({tabs.findIndex(([key]) => key === tab) * 100}%)"></span>
      {#each tabs as [key, label] (key)}
        <button aria-pressed={tab === key} onclick={() => select(key)}>{label}</button>
      {/each}
    </div>

    <div class="list" bind:this={listBox}>
      {#if party.unreadable}
        <p class="dim notice">{party.unreadable} {party.unreadable === 1 ? 'entry' : 'entries'} could not be read and {party.unreadable === 1 ? 'is' : 'are'} not counted. Reload to update Spence.</p>
      {/if}
      {#if tab === 'expenses'}
        {#each expenses as expense (expense.id)}
          <div transition:slide={moving} animate:flip={moving}>
            <button class="row" aria-expanded={open === expense.id} onclick={() => toggle(expense.id)}>
              <Marble {...party.member(expense.payers[0]!.member)} />
              <span>{expense.title || 'Expense'}</span>
              <em>{total(expense)}</em>
            </button>
            {#if open === expense.id}
              {@const among = peopleIn(expense)}
              <div class="info" transition:slide={moving} {@attach reveal}>
                <p>
                  {list(expense.payers.map((payer, i) => name(payer.member, i === 0)))} paid on
                  {new Date(`${expense.date}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.
                  Split between {among.length === party.members.length ? 'everyone' : list(among.map((p) => name(p)))}.
                </p>
                {#if expense.notes}<p class="notes">{expense.notes}</p>{/if}
                <div class="actions">
                  <button class="quiet" onclick={() => edit(expense)}>Edit</button>
                  <button class="quiet" onclick={() => duplicate(expense)}>Duplicate</button>
                  <button class="quiet" onclick={() => remove(expense.id, 'Expense deleted')}>Delete</button>
                </div>
              </div>
            {/if}
          </div>
        {:else}
          <p class="empty dim">{focus ? `Nothing with ${name(focus)} yet.` : 'Add your first expense with the plus button.'}</p>
        {/each}
      {:else if tab === 'debts'}
        {#each debts.mine as debt (arrowKey(debt.from, debt.to))}
          <div transition:slide={moving} animate:flip={moving}>{@render debtRow(debt)}</div>
        {/each}
        {#if debts.others.length}
          {@const shown = showOthers || !debts.mine.length}
          {#if debts.mine.length}{@render othersToggle(debts.others.length, shown)}{/if}
          {#if shown}
            {#each debts.others as debt (arrowKey(debt.from, debt.to))}
              <div transition:slide={moving} animate:flip={moving}>{@render debtRow(debt)}</div>
            {/each}
          {/if}
        {/if}
        {#if !debts.mine.length && !debts.others.length}
          <p class="empty dim">{focus && party.debts.length ? `${name(focus, true)} ${focus === party.me ? 'are' : 'is'} settled.` : 'Nobody owes anybody anything.'}</p>
        {/if}
      {:else}
        {#each plan.mine as payment (arrowKey(payment.from, payment.to))}
          <div transition:slide={moving} animate:flip={moving}>{@render paymentRow(payment)}</div>
        {/each}
        {#if plan.others.length}
          {@const shown = showOthers || !plan.mine.length}
          {#if plan.mine.length}{@render othersToggle(plan.others.length, shown)}{/if}
          {#if shown}
            {#each plan.others as payment (arrowKey(payment.from, payment.to))}
              <div transition:slide={moving} animate:flip={moving}>{@render paymentRow(payment)}</div>
            {/each}
          {/if}
        {/if}
        {#if !focus}
          {#each party.plan.loops as loop (loop.map((d) => d.from).join())}
            <div class="split" transition:slide={moving}>
              <p class="row loop">{list(loop.map((debt, i) => name(debt.from, i === 0)))} owe each other {money(loop[0]!.amount)} in a circle, so it cancels out.</p>
              <button class="paid" onclick={() => settle(null, loop, 'Debts cancelled out')}>Clear</button>
            </div>
          {/each}
        {/if}
        {#if !plan.mine.length && !plan.others.length && (focus || !party.plan.loops.length)}
          <p class="empty dim">{focus && party.debts.length ? `${name(focus, true)} ${focus === party.me ? 'have' : 'has'} nothing to settle.` : 'Nobody owes anybody anything.'}</p>
        {/if}
        {#if payments.length}
          <h2>Paid</h2>
          {#each payments as settlement (settlement.id)}
            {@const payment = settlement.payment!}
            <div class="split done" transition:slide={moving} animate:flip={moving}>
              <div class="row">
                <Marble {...party.member(payment.from)} />
                <span>{name(payment.from, true)} paid {name(payment.to)}</span>
                <em>{money(payment.amountPaid)}</em>
              </div>
              <button class="paid" aria-label="Undo payment from {name(payment.from)} to {name(payment.to)}"
                onclick={() => remove(settlement.id, 'Payment undone')}>Undo</button>
            </div>
          {/each}
        {/if}
      {/if}
    </div>

    <div class="bottom">
      {#if toast}
        <div class="toast" role="status" transition:slide={moving}>
          <span>{toast.text}</span>{#if toast.undo}<button onclick={undo}>Undo</button>{/if}
        </div>
      {/if}
      <button class="add" aria-label="Add expense" style:background={css(me)} style:color={textOn(me)} onclick={add}></button>
    </div>
  </main>

  {#if sheet}
    <ExpenseSheet {party} start={sheet.draft} opened={sheet.opened} tint={css(me)} onclose={() => (sheet = null)} onsaved={saved} />
  {/if}
  {#if people}<PeopleSheet {party} onclose={() => (people = false)} onleave={onhome} />{/if}
{/if}

<style>
  main:not(.page) {
    position: relative; max-width: 480px; height: 100%; margin: auto; display: flex; flex-direction: column;
    padding: calc(12px + env(safe-area-inset-top)) 20px 0;
  }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .party { min-height: 44px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .party::before { content: '‹'; margin-right: 8px; color: var(--dim); }
  header .quiet { flex: none; }
  .big { font-size: clamp(34px, 12vw, 46px); font-weight: 700; letter-spacing: -0.03em; }
  .tabs { position: relative; flex: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-radius: 22px; background: var(--fill); }
  .tabs button { position: relative; height: 44px; font-size: 15px; font-weight: 600; transition: color 0.2s; }
  .tabs [aria-pressed='true'] { color: var(--bg); }
  .pill { position: absolute; inset: 0 auto 0 0; width: 33.333%; border-radius: 22px; background: var(--ink); transition: transform 0.45s var(--spring); }
  .list {
    flex: 1; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; margin: 0 -8px; padding: 6px 8px 150px;
    mask-image: linear-gradient(#000 calc(100% - 120px), transparent calc(100% - 70px));
  }
  .list h2 { margin: 20px 0 4px; font-size: 16px; }
  .row { width: 100%; min-height: 52px; display: flex; align-items: center; gap: 12px; text-align: left; }
  .row > span:nth-child(2) { flex: 1; overflow-wrap: anywhere; line-height: 1.3; }
  em { font-style: normal; font-weight: 600; font-variant-numeric: tabular-nums; }
  .split { display: flex; align-items: center; gap: 12px; }
  .split .row { flex: 1; }
  .paid { flex: none; min-height: 44px; padding: 0 14px; border-radius: 22px; background: var(--fill); font-size: 15px; font-weight: 600; transition: scale 0.3s var(--spring); }
  .paid:active { scale: 0.9; }
  .done .row, .loop { color: var(--dim); }
  .loop { padding: 8px 0 8px 38px; line-height: 1.4; font-size: 15px; }
  .info { padding: 0 0 12px 38px; color: var(--dim); font-size: 15px; line-height: 1.4; }
  .info p { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 4px; }
  .info p span:last-child:not(:first-child) { flex: none; }
  .info p:not(:has(span)) { display: block; }
  .notes { white-space: pre-wrap; overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; color: var(--ink); }
  .more { width: 100%; min-height: 48px; padding-left: 38px; color: var(--dim); text-align: left; font-weight: 500; }
  .empty { padding: 34px 10px; text-align: center; }
  .notice { padding: 10px 0; font-size: 15px; }
  .bottom {
    position: absolute; inset: auto 20px 0; padding-bottom: calc(20px + env(safe-area-inset-bottom));
    display: grid; justify-items: center; gap: 12px; pointer-events: none;
  }
  .bottom > * { pointer-events: auto; }
  .toast {
    display: flex; align-items: center; gap: 8px; max-width: 100%; min-height: 48px; padding: 0 20px;
    border-radius: 24px; background: var(--ink); color: var(--bg); font-size: 15px; font-weight: 500;
  }
  .toast button { min-height: 48px; padding: 0 4px 0 12px; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
  .add { position: relative; width: 62px; height: 62px; border-radius: 50%; transition: scale 0.4s var(--spring); }
  .add:active { scale: 0.9; }
  .add::before, .add::after { content: ''; position: absolute; left: 20px; right: 20px; top: 29.5px; height: 3px; border-radius: 2px; background: currentColor; }
  .add::after { rotate: 90deg; }
</style>
