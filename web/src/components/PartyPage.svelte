<script lang="ts">
  import { slide } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { prefersReducedMotion } from 'svelte/motion';
  import { formatMoney } from '../lib/form/amount';
  import {
    breakDownExpense, calculateBill, paymentRoutes, type Debt, type PlannedPayment, type Route, type SourcedDebt,
  } from '../lib/money';
  import { duplicateDraft, editDraft, newDraft, type Draft, type SavedExpense } from '../lib/form/draft';
  import { joinNames as list, peopleIn, percentOrAmount, sharesOf } from '../lib/party/describe';
  import { loadUnfinished } from '../lib/party/device';
  import { share } from '../lib/party/share';
  import type { SavedSettlement } from '../lib/party/codec';
  import { arrowKey, type Scene } from '../lib/graph/graph';
  import { failureText } from '../lib/party/api';
  import { colourOf, css, textOn } from '../lib/party/colours';
  import { newId } from '../lib/party/ids';
  import { Party, today } from '../lib/party/party.svelte';
  import ExpenseSheet from './ExpenseSheet.svelte';
  import Graph from './Graph.svelte';
  import Join from './Join.svelte';
  import Marble from './Marble.svelte';
  import PaymentSheet from './PaymentSheet.svelte';
  import PeopleSheet from './PeopleSheet.svelte';
  import Roll from './Roll.svelte';
  import SettingsSheet from './SettingsSheet.svelte';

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
  let sheet = $state.raw<{ draft: Draft; opened: SavedExpense | undefined; resumed?: boolean } | null>(null);
  let paymentSheet = $state.raw<{ opened: SavedSettlement | undefined } | null>(null);
  let panel = $state<'people' | 'settings' | null>(null);
  let query = $state('');
  let toast = $state.raw<{ text: string; action?: string; run?: () => unknown } | null>(null);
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

  /** Says which debts a payment clears, such as "Through Sam: You owe Sam, Sam owes Priya". */
  function explain({ people }: Route): string {
    const steps = people.slice(1).map((to, i) =>
      `${name(people[i]!, i === 0)} ${people[i] === party.me ? 'owe' : 'owes'} ${name(to)}`);
    const between = people.slice(1, -1).map((member) => name(member));
    return between.length ? `Through ${list(between)}: ${steps.join(', ')}` : `${steps[0]} directly`;
  }

  const marble = (member: string) => {
    const { name, colour } = party.member(member);
    return { name, colour };
  };

  const involves = (debt: { from: string; to: string }) => debt.from === who || debt.to === who;
  const total = (expense: SavedExpense) => formatMoney(calculateBill(expense).total, expense.currency);
  const titleOf = (recordId: string) => party.expenses.find((expense) => expense.id === recordId)?.title || 'Expense';

  const matches = (expense: SavedExpense, words: string[]) => {
    const payers = expense.payers.map((payer) => name(payer.member));
    const items = expense.split.method === 'itemised' ? expense.split.items.map((item) => item.name) : [];
    const text = [expense.title, expense.notes, total(expense), total(expense).replaceAll(',', ''), ...payers, ...items].join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const searching = $derived(query.trim() !== '');
  const expenses = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return party.expenses.filter((expense) =>
      (!focus || expense.payers.some((payer) => payer.member === focus) || peopleIn(expense).includes(focus)) &&
      matches(expense, words));
  });
  const dayOf = (date: string) =>
    date === today() ? 'Today' : new Date(`${date}T00:00`).toLocaleDateString(undefined, {
      day: 'numeric', month: 'long', ...(date.slice(0, 4) !== today().slice(0, 4) && { year: 'numeric' }),
    });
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
    offer(text, undo && 'Undo', undo && (() => attempt(undo)));
  }

  function offer(text: string, action?: string, run?: () => unknown) {
    clearTimeout(toastTimer);
    toast = { text, ...(action && run && { action, run }) };
    toastTimer = setTimeout(() => (toast = null), run ? 10_000 : 5_000);
  }

  // Bring back an expense that was being written when the app closed.
  let checked = false;
  $effect(() => {
    if (party.status !== 'ready' || checked) return;
    checked = true;
    const unfinished = loadUnfinished(party.id);
    if (unfinished) {
      offer(`Unfinished: ${unfinished.draft.title || 'an expense'}`, 'Continue', () => {
        sheet = { draft: unfinished.draft, opened: unfinished.opened ?? undefined, resumed: true };
      });
    }
  });

  async function attempt(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (error) {
      say(failureText(error));
      party.refresh();
    }
  }

  function act() {
    const run = toast?.run;
    toast = null;
    run?.();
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
    query = '';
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

  function savedPayment(payment: SavedSettlement, previous: SavedSettlement | undefined) {
    paymentSheet = null;
    say(previous ? 'Payment changed' : 'Payment recorded', () =>
      previous ? party.restorePayment(previous) : party.setDeleted(payment.id, true));
  }

  async function shareSummary() {
    const lines = party.plan.payments.map((p) =>
      `${party.member(p.from).name} pays ${party.member(p.to).name} ${money(p.amountPaid)}`);
    const result = await share({ title: party.info.name, text: [`${party.info.name}, to settle up:`, ...lines].join('\n') });
    if (result === 'copied') say('Summary copied');
    if (result === 'failed') say('This browser does not allow copying');
  }

  const moving = $derived({ duration: prefersReducedMotion.current ? 0 : 260 });
</script>

<svelte:head><title>{party.info.name ? `${party.info.name} · Spence` : 'Spence'}</title></svelte:head>

{#snippet debtRow(debt: SourcedDebt)}
  {@const key = `arrow:${arrowKey(debt.from, debt.to)}`}
  <button class="row" aria-expanded={open === key} onclick={() => toggle(key)}>
    <Marble {...marble(debt.from === who ? debt.to : debt.from)} />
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
      <Marble {...marble(payment.from === who ? payment.to : payment.from)} />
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
      <button class="quiet" onclick={() => (panel = 'people')}>{party.members.length > 1 ? 'People' : 'Invite people'}</button>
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
        {#if party.expenses.length > 5 || searching}
          <input class="search" type="search" placeholder="Search" aria-label="Search expenses" autocomplete="off" bind:value={query} />
        {/if}
        {#each expenses as expense, i (expense.id)}
          <div transition:slide={moving} animate:flip={moving}>
            {#if expense.date !== expenses[i - 1]?.date}<h3>{dayOf(expense.date)}</h3>{/if}
            <button class="row" aria-expanded={open === expense.id} onclick={() => toggle(expense.id)}>
              <Marble {...marble(expense.payers[0]!.member)} />
              <span>{expense.title || 'Expense'}</span>
              <em>{total(expense)}</em>
            </button>
            {#if open === expense.id}
              {@const among = peopleIn(expense)}
              {@const inCurrency = (amount: number) => formatMoney(amount, expense.currency)}
              <div class="info" transition:slide={moving} {@attach reveal}>
                <p>
                  {expense.payers.length === 1
                    ? `${name(expense.payers[0]!.member, true)} paid.`
                    : `${list(expense.payers.map((payer, n) => `${name(payer.member, n === 0)} paid ${inCurrency(payer.amount)}`))}.`}
                  {#if expense.split.method === 'equal'}
                    Split equally between {among.length === party.members.length ? 'everyone' : list(among.map((p) => name(p)))}.
                  {/if}
                  {#if expense.rate}Counted at {expense.rate} {party.info.currency.code} for 1 {expense.currency.code}.{/if}
                </p>
                {#if expense.split.method === 'itemised'}
                  {#each expense.split.items as item, n (n)}
                    <p><span>{item.name || 'Item'}, {item.sharedBy.length === party.members.length ? 'everyone' : list(item.sharedBy.map((s) => name(s.member)))}</span><span>{inCurrency(item.amount)}</span></p>
                  {/each}
                {/if}
                {#if expense.discount}<p><span>Discount</span><span>{percentOrAmount(expense.discount, expense.currency)}</span></p>{/if}
                {#if expense.tax}<p><span>Tax or service</span><span>{percentOrAmount(expense.tax, expense.currency)}</span></p>{/if}
                {#if expense.split.method !== 'equal'}
                  <div class="shares">
                    {#each sharesOf(expense, party.info.currency, party.info.rounding) as [member, share] (member)}
                      <p><span>{name(member, true)}</span><span>{inCurrency(share)}</span></p>
                    {/each}
                  </div>
                {/if}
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
          <p class="empty dim">{searching ? 'Nothing found.' : focus ? `Nothing with ${name(focus)} yet.` : 'Add your first expense with the plus button.'}</p>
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
        {#if party.members.length > 1}
          <div class="actions">
            <button class="quiet" onclick={() => (paymentSheet = { opened: undefined })}>Other payment</button>
            {#if party.plan.payments.length}<button class="quiet" onclick={shareSummary}>Share summary</button>{/if}
          </div>
        {/if}
        {#if payments.length}
          <h2>Paid</h2>
          {#each payments as settlement (settlement.id)}
            {@const payment = settlement.payment!}
            <div class="split done" transition:slide={moving} animate:flip={moving}>
              <button class="row" aria-label="Edit payment from {name(payment.from)} to {name(payment.to)}, {money(payment.amountPaid)}"
                onclick={() => (paymentSheet = { opened: settlement })}>
                <Marble {...marble(payment.from)} />
                <span>{name(payment.from, true)} paid {name(payment.to)}</span>
                <em>{money(payment.amountPaid)}</em>
              </button>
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
          <span>{toast.text}</span>{#if toast.action}<button onclick={act}>{toast.action}</button>{/if}
        </div>
      {/if}
      <button class="add" aria-label="Add expense" style:background={css(me)} style:color={textOn(me)} onclick={add}></button>
    </div>
  </main>

  {#if sheet}
    <ExpenseSheet {party} start={sheet.draft} opened={sheet.opened} resumed={sheet.resumed ?? false} tint={css(me)} onclose={() => (sheet = null)} onsaved={saved} />
  {/if}
  {#if paymentSheet}
    <PaymentSheet {party} opened={paymentSheet.opened} tint="var(--fill)" onclose={() => (paymentSheet = null)} onsaved={savedPayment} />
  {/if}
  {#if panel === 'people'}
    <PeopleSheet {party} onclose={() => (panel = null)} onsettings={() => (panel = 'settings')} />
  {:else if panel === 'settings'}
    <SettingsSheet {party} onclose={() => (panel = null)} onleave={onhome} />
  {/if}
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
  .list h3 { margin: 12px 0 0; color: var(--dim); font-size: 14px; font-weight: 500; }
  .search { width: 100%; min-height: 44px; margin-top: 8px; padding: 0 16px; border: 0; border-radius: 22px; background: var(--fill); }
  .shares { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--ink); }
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
