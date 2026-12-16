<script lang="ts">
  import { tick } from 'svelte';
  import { scale, slide } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import { speed } from '../lib/motion';
  import { wide } from '../lib/screen';
  import { formatMoney } from '../lib/form/amount';
  import {
    breakDownExpense, calculateBill, paymentRoutes, type ClearedDebt, type Debt, type DebtSource, type PlannedPayment, type Route, type SourcedDebt,
  } from '../lib/money';
  import { duplicateDraft, editDraft, newDraft, type Draft, type SavedExpense } from '../lib/form/draft';
  import { dayInText, dayName, joinNames as list, paidText, peopleIn, percentOrAmount, sharesOf } from '../lib/party/describe';
  import { allowsExpense, allowsPayment, everything, partsOf } from '../lib/party/filter';
  import { editPayment, newPayment, type PaymentDraft } from '../lib/form/payment';
  import { expiryOf, graphHidden, knownParties, lastLook, loadUnfinished, rememberGraph, rememberLook, partyPath, rememberBalance, type Unfinished } from '../lib/party/device';
  import { copy, share } from '../lib/party/share';
  import type { SavedSettlement } from '../lib/party/codec';
  import { arrowKey, type Scene as GraphScene } from '../lib/graph/graph';
  import { failureText } from '../lib/party/api';
  import { colourOf, css, textOn } from '../lib/party/colours';
  import { newId } from '../lib/party/ids';
  import { dayOf, newestFirst, Party, today } from '../lib/party/party.svelte';
  import ActivitySheet from './ActivitySheet.svelte';
  import ExpenseSheet from './ExpenseSheet.svelte';
  import FilterSheet from './FilterSheet.svelte';
  import Graph from './Graph.svelte';
  import Icon from './Icon.svelte';
  import Join from './Join.svelte';
  import Marble from './Marble.svelte';
  import PaymentSheet from './PaymentSheet.svelte';
  import ManageSheet from './ManageSheet.svelte';
  import Roll from './Roll.svelte';
  import Scene from './Scene.svelte';
  import Toast, { type Message } from './Toast.svelte';

  let { id, secret, onhome }: { id: string; secret: string; onhome: () => void } = $props();

  // App creates a new page for each party, so these never change.
  // svelte-ignore state_referenced_locally
  const party = new Party(id, secret);

  // The address has to follow when the link is reset.
  $effect(() => {
    if (party.secret !== secret) history.replaceState(null, '', partyPath(party));
  });

  type Tab = 'history' | 'balances' | 'plan';
  const tabs: [Tab, string][] = [['history', 'History'], ['balances', 'Balances'], ['plan', 'Settle up']];
  let tab = $state<Tab>('history');
  let focus = $state<string | null>(null);
  /** The row showing its explanation. */
  let open = $state<string | null>(null);
  /** The debt showing its expenses, within an opened balance. */
  let openDebt = $state<string | null>(null);
  let showOthers = $state(false);
  type Entry =
    | { kind: 'expense'; draft: Draft; opened?: SavedExpense | undefined; resumed?: boolean }
    | { kind: 'payment'; draft: PaymentDraft; opened?: SavedSettlement | undefined; resumed?: boolean };
  /** The expense or payment being written. */
  let sheet = $state.raw<Entry | null>(null);
  /** New ones set aside by switching between an expense and a payment. */
  let parked = $state.raw<{ expense?: Draft | undefined; payment?: PaymentDraft | undefined }>({});
  let switching = $state(false);
  let managing = $state.raw<{ exporting?: boolean } | null>(null);
  /** Choosing who this device belongs to again. */
  let switchingPerson = $state(false);
  /** Shows the activity log, for everything or one expense or payment. */
  let log = $state.raw<{ record?: string } | null>(null);
  let query = $state('');
  let filter = $state.raw(everything);
  let filtering = $state(false);
  let toast = $state.raw<Message | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let graph = $state<Graph>();
  let listBox = $state<HTMLDivElement>();
  let folded = $state(graphHidden());

  const lastUpdated = $derived.by(() => {
    const at = new Date(party.updated);
    const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return at.toDateString() === new Date().toDateString() ? `at ${time}`
      : `on ${at.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })} at ${time}`;
  });
  const who = $derived(focus ?? party.me);
  const alone = $derived(party.members.length < 2);
  const balance = $derived(party.balances.get(who) ?? 0);
  const money = (amount: number) => formatMoney(amount, party.info.currency);
  // Kept for the list of parties.
  $effect(() => {
    if (party.status === 'ready' && !party.offline) rememberBalance(party.id, party.balances.get(party.me) ?? 0, party.info.currency, marble(party.me));
  });
  const me = $derived(colourOf(party.member(party.me).colour));
  const ordered = $derived([
    ...party.members.filter((member) => member.id === party.me),
    ...party.members.filter((member) => member.id !== party.me),
  ]);
  const name = (member: string, start = false) =>
    member === party.me ? (start ? 'You' : 'you') : party.member(member).name;

  /** Says which debts a payment clears, such as "Through Sam: You owe Sam, Sam owes Priya". */
  function explain({ people }: Route, past = false): string {
    const steps = people.slice(1).map((to, i) =>
      `${name(people[i]!, i === 0)} ${past ? 'owed' : people[i] === party.me ? 'owe' : 'owes'} ${name(to)}`);
    const between = people.slice(1, -1).map((member) => name(member));
    return between.length ? `Through ${list(between)}: ${steps.join(', ')}` : past ? `Directly to ${name(people.at(-1)!)}` : `${steps[0]} directly`;
  }

  const marble = (member: string) => {
    const { name, colour } = party.member(member);
    return { name, colour };
  };

  const involves = (debt: { from: string; to: string }) => debt.from === who || debt.to === who;
  const total = (expense: SavedExpense) => formatMoney(calculateBill(expense).total, expense.currency);
  function sourceName({ recordId, type, amount }: DebtSource, debt: Debt): string {
    if (type === 'expense') return party.expenses.find((expense) => expense.id === recordId)?.title || 'Expense';
    const settlement = party.settlements.find((other) => other.id === recordId);
    // A swap made this debt, which would otherwise seem to come from nowhere.
    if (amount > 0 && settlement?.payment && settlement.clears.some(({ from, to, moved }) => moved && from === debt.to && to === debt.from)) {
      return `Moved here when ${name(settlement.payment.from)} paid ${name(settlement.payment.to)}`;
    }
    return settlement ? settlementName(settlement) : 'Payment';
  }
  const settlementName = ({ payment }: SavedSettlement) =>
    payment?.amountPaid === 0 ? `${name(payment.from, true)} and ${name(payment.to)}, small debt cleared`
      : payment ? `${name(payment.from, true)} paid ${name(payment.to)}` : 'Debts cancelled out';

  type Item = { id: string; date: string; created: number } &
    ({ expense: SavedExpense; settlement?: undefined } | { settlement: SavedSettlement; expense?: undefined });

  const has = (text: string, words: string[]) => words.every((word) => text.toLowerCase().includes(word));
  const matches = (expense: SavedExpense, words: string[]) => {
    const payers = expense.payers.map((payer) => name(payer.member));
    const items = expense.split.method === 'itemised' ? expense.split.items.map((item) => item.name) : [];
    const text = [expense.title, expense.notes, total(expense), total(expense).replaceAll(',', ''), ...payers, ...items].join(' ');
    return has(text, words);
  };
  const filters = $derived(partsOf(filter, name));
  const searching = $derived(query.trim() !== '' || filters.length > 0);
  const items = $derived.by((): Item[] => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const expenses = party.expenses.filter((expense) => allowsExpense(filter, expense) &&
      (!focus || expense.payers.some((payer) => payer.member === focus) || peopleIn(expense).includes(focus)) &&
      matches(expense, words));
    const settlements = party.settlements.filter((settlement) => {
      const { payment, clears } = settlement;
      const paid = paidText(settlement, party.info.currency);
      return allowsPayment(filter, settlement) && (!focus || (payment ? [payment] : clears).some(involves)) &&
        has(`payment ${settlementName(settlement)} ${settlement.notes ?? ''} ${paid} ${paid.replaceAll(',', '')}`, words);
    });
    const entry = <T extends { id: string; date: string; created: number }>({ id, date, created }: T) => ({ id, date, created });
    return [
      ...expenses.map((expense) => ({ ...entry(expense), expense })),
      ...settlements.map((settlement) => ({ ...entry(settlement), settlement })),
    ].sort(newestFirst);
  });
  const people = $derived(ordered
    .filter((member) => !focus || member.id === focus)
    .map((member) => ({
      ...member,
      net: party.balances.get(member.id) ?? 0,
      debts: party.debts.filter((debt) => debt.from === member.id || debt.to === member.id),
    })));
  /** Such as "3 expenses and 1 payment". */
  function countSources(sources: DebtSource[]): string {
    const count = (type: DebtSource['type']) => {
      const n = sources.filter((source) => source.type === type).length;
      return n ? [`${n} ${type === 'expense' ? 'expense' : 'payment'}${n > 1 ? 's' : ''}`] : [];
    };
    return list([...count('expense'), ...count('settlement')]);
  }
  /** Who a balance is with, continuing "You are owed" or "You owe". */
  function countOthers({ id, net, debts }: { id: string; net: number; debts: Debt[] }): string {
    const count = debts.filter((debt) => net === 0 || (net > 0 ? debt.to : debt.from) === id).length;
    return `${net > 0 ? 'by' : net < 0 ? 'to' : 'with'} ${count} ${count === 1 ? 'other' : 'others'}`;
  }
  const unsettled = $derived(people.filter((person) => person.debts.length));
  const settledPeople = $derived(people.filter((person) => !person.debts.length));
  const plan = $derived({
    mine: party.plan.payments.filter(involves), others: focus ? [] : party.plan.payments.filter((p) => !involves(p)),
  });

  /** The row under the mouse, which the graph shows unless another one is open. */
  let pointed = $state<string | null>(null);
  function point(event: PointerEvent) {
    if (event.pointerType === 'mouse') pointed = (event.target as Element).closest<HTMLElement>('[data-row]')?.dataset.row ?? null;
  }

  const highlight = $derived.by((): GraphScene['highlight'] => {
    if (openDebt) return { arrow: openDebt };
    const row = open ?? (focus ? null : pointed);
    if (row?.startsWith('arrow:')) return { arrow: row.slice(6) };
    if (row?.startsWith('person:')) return { people: [row.slice(7)], arrowsOf: row.slice(7) };
    const payment = row && party.settlements.find((s) => s.id === row)?.payment;
    if (payment) return { people: [payment.from, payment.to] };
    const expense = row && party.expenses.find((e) => e.id === row);
    if (expense) return { people: [...expense.payers.map((payer) => payer.member), ...peopleIn(expense)] };
    return focus ? { people: [focus], arrowsOf: focus } : null;
  });
  const typical = $derived(
    party.expenses
      .flatMap((e) => [...breakDownExpense(e, party.info.currency, 'off').shares.values()])
      .reduce((sum, share) => sum + share, 0) / Math.max(1, party.members.length),
  );
  // What other people changed since this device last showed the party.
  // svelte-ignore state_referenced_locally
  let since = $state(lastLook(id) ?? Infinity);
  let newsRead = $state(false);
  const news = $derived(party.activity.filter((change) => change.at > since && change.by !== party.me));
  /** Expenses and payments among them, and whether each was added or only changed. */
  const fresh = $derived(new Map(news.flatMap(({ action }): [string, string][] =>
    (action.type === 'add' ? [[action.record, 'New']] : action.type === 'edit' || action.type === 'restore' ? [[action.record, 'Changed']] : []))));
  $effect(() => {
    if (party.status === 'ready' && document.visibilityState === 'visible') rememberLook(id, party.activity[0]?.at ?? Date.now());
  });

  const scene = $derived({ debts: party.debts, plan: party.plan, showPlan: tab === 'plan', typical, highlight });

  $effect(() => {
    party.refresh();
    let left = 0;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return void (left = Date.now());
      // Coming back after a while counts as looking again. Going to another app for a moment does not.
      if (left && Date.now() - left > 10 * 60_000) {
        since = lastLook(id) ?? since;
        newsRead = false;
      }
      left = 0;
      party.refresh();
    };
    const timer = setInterval(refresh, 20_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(toastTimer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
    };
  });

  function say(text: string, undo?: () => Promise<unknown>) {
    offer(text, undo && 'Undo', undo && (() => attempt(undo)));
  }

  function offer(text: string, action?: string, run?: () => unknown) {
    clearTimeout(toastTimer);
    toast = { text, ...(action && run && { action, run }) };
    toastTimer = setTimeout(() => (toast = null), action === 'Undo' ? 6_000 : run ? 10_000 : 5_000);
  }

  // Bring back an expense that was being written when the app closed.
  let checked = false;
  // Read before opening it counts as using it.
  const expiring = knownParties().some((known) => known.id === party.id && expiryOf(known) && !known.deleteOn);
  $effect(() => {
    if (party.status !== 'ready' || checked) return;
    checked = true;
    if (expiring && !party.offline) {
      offer(`This party was close to being deleted. It is now kept for another ${party.retentionDays} days.`, 'Export', () => (managing = { exporting: true }));
    }
    const unfinished = loadUnfinished(party.id);
    if (unfinished) {
      const what = unfinished.kind === 'payment' ? 'a payment' : unfinished.draft.title || 'an expense';
      offer(`Unfinished: ${what}`, 'Continue', () => resume(unfinished));
    }
  });

  function resume({ kind, draft, opened }: Unfinished) {
    sheet = { kind, draft, opened: opened ?? undefined, resumed: true } as Entry;
  }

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

  function toggle(row: string) {
    open = open === row ? null : row;
    openDebt = null;
  }
  function togglePerson(member: string) {
    // Choosing someone in the graph already opens their balance.
    if (focus) focus = open = openDebt = null;
    else toggle(`person:${member}`);
  }

  /** Scrolls just enough to show all of an opened row as it expands. */
  function bringIntoView(details: HTMLElement) {
    const row = details.previousElementSibling!;
    const person = details.closest('.person');
    const isPerson = person === details.parentElement && details.classList.contains('debts');
    const target = isPerson ? person! : row;
    const pinned = isPerson ? undefined : person?.firstElementChild;
    const end = performance.now() + moving.duration;
    let frame = 0;
    let last = performance.now();

    // Other rows may be closing at the same time, so aim again on every frame.
    function step(now: number) {
      if (!listBox) return;
      const box = listBox.getBoundingClientRect();
      const above = target.getBoundingClientRect().top - box.top - (pinned?.getBoundingClientRect().height ?? 0);
      const below = details.getBoundingClientRect().bottom - box.bottom + 84;
      const distance = Math.min(above, Math.max(0, below));
      const left = end - last;
      listBox.scrollTop += left > 0 && now < end ? distance * Math.max(0, (now - last) / left) : distance;
      last = now;
      if (now < end + 50) frame = requestAnimationFrame(step);
    }
    const stop = () => cancelAnimationFrame(frame);
    frame = requestAnimationFrame(step);
    listBox?.addEventListener('pointerdown', stop, { once: true });
    listBox?.addEventListener('wheel', stop, { once: true, passive: true });
    return () => {
      stop();
      listBox?.removeEventListener('pointerdown', stop);
      listBox?.removeEventListener('wheel', stop);
    };
  }
  /** Which way the list comes in: from the side of the tab that was chosen. */
  let direction = $state(0);
  function select(next: Tab) {
    const position = (key: Tab) => tabs.findIndex(([other]) => other === key);
    direction = Math.sign(position(next) - position(tab));
    tab = next;
    open = openDebt = pointed = null;
    if (listBox) listBox.scrollTop = 0;
  }
  function look(member: string) {
    focus = focus === member ? null : member;
    open = openDebt = null;
    graph?.bump(member);
  }

  function add(kind: Entry['kind'] = 'expense') {
    const start = { id: newId(), created: Date.now(), date: today(), currency: party.info.currency };
    sheet = kind === 'expense'
      ? {
          kind, resumed: parked.expense !== undefined,
          draft: parked.expense ?? newDraft({ ...start, payer: party.me, members: party.members.map((member) => member.id) }),
        }
      : { kind, resumed: parked.payment !== undefined, draft: parked.payment ?? newPayment({ ...start, from: party.me }) };
    parked = { ...parked, [kind]: undefined };
  }

  /** Records a payment between the same people, of an amount still to be typed. */
  function payOther({ from, to }: PlannedPayment) {
    const start = { id: newId(), created: Date.now(), date: today(), currency: party.info.currency };
    sheet = { kind: 'payment', draft: { ...newPayment({ ...start, from }), to } };
  }

  /** Swaps one panel for the other in place, keeping any expense being written. */
  async function swap(to: Entry['kind'], aside: typeof parked) {
    switching = true;
    parked = { ...parked, ...aside };
    add(to);
    await tick();
    switching = false;
  }

  function edit(expense: SavedExpense) {
    sheet = { kind: 'expense', draft: editDraft(expense), opened: expense };
  }

  function duplicate(expense: SavedExpense) {
    const rate = party.info.rates[expense.currency.code];
    sheet = { kind: 'expense', draft: duplicateDraft(expense, { id: newId(), created: Date.now(), date: today(), rate }) };
  }

  function duplicatePayment(settlement: SavedSettlement) {
    const draft = editPayment(settlement, party.info.currency);
    const rate = party.info.rates[draft.currency.code] ?? draft.rate;
    sheet = { kind: 'payment', draft: { ...draft, rate, id: newId(), created: Date.now(), date: today() } };
  }

  function saved(expense: SavedExpense, previous: SavedExpense | undefined) {
    sheet = null;
    query = '';
    filter = everything;
    focus = open = null;
    tab = 'history';
    say(previous ? 'Changes saved' : 'Expense added', () =>
      previous ? party.saveExpense(previous, expense) : party.setDeleted(expense.id, true));
  }

  function remove(record: string, text: string) {
    open = null;
    say(text, () => party.setDeleted(record, false));
    attempt(() => party.setDeleted(record, true));
  }

  function pay(payment: PlannedPayment) {
    const { clears, routes: _, ...details } = payment;
    graph?.pay(payment);
    settle(details, clears, payment.amountPaid
      ? `${name(payment.from, true)} paid ${name(payment.to)} ${money(payment.amountPaid)}` : 'Small debt cleared');
  }

  /**
   * A debt can be larger than the payment between the same two people, when others
   * are paying part of it. Without saying so, Balances and Settle up seem to disagree.
   */
  function restOfDebt({ from, to, routes }: PlannedPayment): string {
    if (routes.some((route) => isSwap(route, to))) return '';
    const uses = ({ people }: Route) => people.some((person, i) => person === from && people[i + 1] === to);
    const debt = party.debts.find((debt) => debt.from === from && debt.to === to)?.amount ?? 0;
    const rest = debt - routes.filter(uses).reduce((sum, route) => sum + route.amount, 0);
    if (rest <= 0) return '';
    const others = [...new Set(party.plan.payments.filter((other) => other.from !== from && other.routes.some(uses)).map((other) => name(other.from)))];
    const owes = `The other ${money(rest)} that ${name(from)} ${from === party.me ? 'owe' : 'owes'} ${name(to)}`;
    return others.length ? `${owes} is covered by what ${list(others)} ${others.length === 1 && others[0] !== 'you' ? 'pays' : 'pay'}.`
      : `${owes} cancels out in a circle of debts.`;
  }

  /** Whether part of a payment goes to someone other than the person owed. */
  const isSwap = ({ people }: Route, to: string) => people.at(-1) !== to;

  /** Explains a swap by what it always comes down to: what each of the two owes or is owed overall. */
  function swapText({ from, to, amountCleared, routes }: PlannedPayment): string[] {
    const swaps = routes.filter((route) => isSwap(route, to));
    if (!swaps.length) return [];
    const names = list([...new Set(swaps.map((route) => name(route.people.at(-1)!)))]);
    const [owed, due] = [-(party.balances.get(from) ?? 0), party.balances.get(to) ?? 0];
    const part = (total: number) => (amountCleared === total ? 'all' : 'part');
    const whose = (member: string) => (member === party.me ? 'yours' : `${name(member)}’s`);
    return [
      `${swaps.length < routes.length ? 'Partly instead' : 'Instead'} of paying ${names}, as this way there are fewer payments.`,
      `${name(from, true)} ${from === party.me ? 'owe' : 'owes'} ${money(owed)} in total, and ${name(to)} ${to === party.me ? 'are' : 'is'} owed ${money(due)}. `
        + `This clears ${part(owed)} of ${whose(from)} and ${part(due)} of ${whose(to)}.`,
    ];
  }

  function settle(payment: Omit<PlannedPayment, 'clears' | 'routes'>, clears: ClearedDebt[], text: string) {
    open = null;
    const saving = party.settle(payment, clears);
    // Undo waits for the save, so it works however quickly it is tapped.
    say(text, async () => party.setDeleted(await saving, true));
    attempt(() => saving);
  }

  function savedPayment(payment: SavedSettlement, previous: SavedSettlement | undefined) {
    sheet = null;
    query = '';
    filter = everything;
    focus = open = null;
    tab = 'history';
    say(previous ? 'Payment changed' : 'Payment added', () =>
      previous ? party.restorePayment(previous) : party.setDeleted(payment.id, true));
  }

  async function shareSummary() {
    const lines = party.plan.payments.filter((p) => p.amountPaid).map((p) =>
      `${party.member(p.from).name} pays ${party.member(p.to).name} ${money(p.amountPaid)}`);
    const result = await share({ title: party.info.name, text: [`${party.info.name}, to settle up:`, ...lines].join('\n') });
    if (result === 'copied') say('Summary copied');
    if (result === 'failed') say('This browser does not allow copying');
  }

  const moving = $derived({ duration: speed('normal') });

  const addName = $derived(wide.current ? '“Add expense” button' : 'plus button');

  let search = $state<HTMLInputElement>();
  /** N adds an expense and / searches, unless something is being typed or a panel is open. */
  async function shortcut(event: KeyboardEvent) {
    if (party.status !== 'ready' || switchingPerson || event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.defaultPrevented) return;
    if (document.querySelector('dialog[open]') || (event.target as Element).closest?.('input, textarea, select')) return;
    if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      add();
    } else if (event.key === '/') {
      event.preventDefault();
      if (tab !== 'history') select('history');
      await tick();
      search?.focus();
    }
  }
</script>

<svelte:window onkeydown={shortcut} />

<svelte:head><title>{party.info.name ? `${party.info.name} · Spence` : 'Spence'}</title></svelte:head>

{#snippet debtRow(debt: SourcedDebt, person: string)}
  {@const key = arrowKey(debt.from, debt.to)}
  {@const shown = openDebt === key}
  <button class="row debt" aria-expanded={shown} onclick={() => (openDebt = shown ? null : key)}>
    <Marble {...marble(debt.from === person ? debt.to : debt.from)} />
    <span>
      {name(debt.from, true)} {debt.from === party.me ? 'owe' : 'owes'} {name(debt.to)}
      <small>from {countSources(debt.sources)}</small>
    </span>
    <em>{money(debt.amount)}</em>
    <i class="chevron"></i>
  </button>
  {#if shown}
    <div class="sources" transition:slide={moving} {@attach bringIntoView}>
      {#each debt.sources as source (source.recordId)}
        <p>
          <span>
            {sourceName(source, debt)}{source.amount < 0 && source.type === 'expense'
              ? `, where ${name(debt.to)} owed ${name(debt.from)}` : ''}
          </span>
          <span>{money(source.amount)}</span>
        </p>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet changesLink(record: string)}
  {@const changes = party.activity.filter(({ action }) => 'record' in action && action.record === record)}
  {@const added = changes.find(({ action }) => action.type === 'add')}
  {@const edits = changes.filter(({ action }) => action.type === 'edit').length}
  {#if changes.length}
    <button class="changes" onclick={() => (log = { record })}>
      {[...(added ? [`Added by ${name(added.by)}`] : []), ...(edits ? [edits === 1 ? 'edited once' : `edited ${edits} times`] : [])].join(', ') || 'See changes'}
    </button>
  {/if}
{/snippet}

{#snippet mark(record: string)}{#if party.waiting.has(record)}<b class="fresh">Unsent</b>{:else if fresh.has(record)}<b class="fresh">{fresh.get(record)}</b>{/if}{/snippet}

{#snippet settlementRow(settlement: SavedSettlement)}
  {@const payment = settlement.payment}
  {@const moved = settlement.clears.filter((debt) => debt.moved)}
  {@const routes = payment && !moved.length ? paymentRoutes({ ...payment, clears: settlement.clears }) : []}
  <button class="row payment" aria-expanded={open === settlement.id} onclick={() => toggle(settlement.id)}>
    <Marble {...marble(payment?.from ?? settlement.clears[0]!.from)} />
    <span>{settlementName(settlement)}{#if fresh.has(settlement.id) || party.waiting.has(settlement.id)}<small>{@render mark(settlement.id)}</small>{/if}</span>
    {#if payment?.amountPaid}<em>{paidText(settlement, party.info.currency)}</em>{/if}
    <i class="chevron"></i>
  </button>
  {#if open === settlement.id}
    <div class="info" transition:slide={moving} {@attach bringIntoView}>
      {#if !payment}
        <p>{list(settlement.clears.map((debt, i) => name(debt.from, i === 0)))} owed each other {money(settlement.clears[0]!.amount)} in a circle.</p>
      {:else if moved.length}
        {#each moved as debt (arrowKey(debt.from, debt.to))}<p>{name(debt.to, true)} then owed {name(debt.from)} {money(debt.amount)}, instead of {name(payment.to)}.</p>{/each}
      {:else if routes.some((route) => route.people.length > 2)}
        {#each routes as route (route.people.join())}<p><span>{explain(route, true)}</span><span>{money(route.amount)}</span></p>{/each}
      {/if}
      {#if payment && settlement.foreign}
        <p>Counted as {money(payment.amountPaid)}, at {settlement.foreign.rate} {party.info.currency.code} for 1 {settlement.foreign.currency.code}.</p>
      {/if}
      {#if settlement.notes}<p class="notes">{settlement.notes}</p>{/if}
      <div class="choices">
        {#if payment?.amountPaid}
          <button class="chip" disabled={!party.canChange(settlement.id)} onclick={() => (sheet = { kind: 'payment', draft: editPayment(settlement, party.info.currency), opened: settlement })}>Edit</button>
          <button class="chip" onclick={() => duplicatePayment(settlement)}>Duplicate</button>
        {/if}
        <button class="chip" disabled={!party.canChange(settlement.id)} onclick={() => remove(settlement.id, payment?.amountPaid ? 'Payment deleted' : 'Debts put back')}>{payment?.amountPaid ? 'Delete' : 'Undo'}</button>
      </div>
      {@render changesLink(settlement.id)}
    </div>
  {/if}
{/snippet}

{#snippet howToPay(member: string)}
  {@const details = party.member(member).pay}
  {#if details}
    {@const change = party.activity.find(({ action }) => action.type === 'member-pay' && action.member === member)}
    <div class="pay">
      <span><small>How to pay {name(member)}</small>{details}</span>
      <button class="chip" onclick={async () => say((await copy(details)) === 'copied' ? 'Copied' : 'This browser does not allow copying')}>Copy</button>
    </div>
    <!-- Anyone with the link could replace these with their own. -->
    <p>
      {#if !change}There is no record of who wrote this, so check with {name(member)} first.
      {:else if change.by !== member}Written by {name(change.by)}, not by {name(member)}. Check with {name(member)} before paying.
      {:else}Written by {name(member)}, {dayInText(dayOf(change.at))}.{#if Date.now() - change.at < 7 * 86_400_000}{' '}That is recent, so check if you did not expect it.{/if}{/if}
    </p>
  {/if}
{/snippet}

{#snippet paymentRow(payment: PlannedPayment)}
  {@const key = `arrow:${arrowKey(payment.from, payment.to)}`}
  <div class="split">
    <button class="row" aria-expanded={open === key} onclick={() => toggle(key)}>
      <Marble {...marble(payment.from === who ? payment.to : payment.from)} />
      {#if payment.amountPaid}
        <span>{name(payment.from, true)} {payment.from === party.me ? 'pay' : 'pays'} {name(payment.to)}</span>
        <em>{money(payment.amountPaid)}</em>
      {:else}
        <span>{name(payment.from, true)} {payment.from === party.me ? 'owe' : 'owes'} {name(payment.to)}<small>too small to pay</small></span>
        <em>{money(payment.amountCleared)}</em>
      {/if}
      <i class="chevron"></i>
    </button>
    <button class="chip paid" onclick={() => pay(payment)}
      aria-label="{payment.amountPaid ? 'Mark as paid' : 'Clear'}: {name(payment.from, true)} to {name(payment.to)}">{payment.amountPaid ? 'Mark paid' : 'Clear'}</button>
  </div>
  {#if open === key}
    <div class="info" transition:slide={moving} {@attach bringIntoView}>
      {#each swapText(payment) as text (text)}<p>{text}</p>{:else}
      {#each payment.routes as route (route.people.join())}
        <p>
          <span>
            {explain(route)}
          </span>
          <span>{money(route.amount)}</span>
        </p>
      {/each}
      {/each}
      {#if restOfDebt(payment)}<p>{restOfDebt(payment)}</p>{/if}
      {#if payment.amountPaid && payment.to !== party.me}{@render howToPay(payment.to)}{/if}
      {#if payment.amountPaid}
        <div class="choices"><button class="chip" onclick={() => payOther(payment)}>Record a different amount</button></div>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet othersToggle(count: number, shown: boolean)}
  <button class="more" aria-expanded={shown} onclick={() => (showOthers = !showOthers)}>
    {count} between others<i class="chevron"></i>
  </button>
{/snippet}

{#snippet bar()}
  <div class="bar">
    <div class="tabs" role="group" aria-label="View">
      <span class="marker" style:transform="translateX({tabs.findIndex(([key]) => key === tab) * 100}%)"></span>
      {#each tabs as [key, label] (key)}
        <button aria-pressed={tab === key} onclick={() => select(key)}>{label}</button>
      {/each}
    </div>
    <button class="add" aria-label="Add expense or payment" style:background={css(me)} style:color={textOn(me)} aria-keyshortcuts="n" title={wide.current ? 'Shortcut: N' : undefined} onclick={() => add()}>{#if wide.current}<Icon name="plus" /> Add expense{/if}</button>
  </div>
{/snippet}

{#if party.status === 'join' || switchingPerson}
  <Join {party} oncancel={switchingPerson && party.status === 'ready' ? () => (switchingPerson = false) : undefined} ondone={() => (switchingPerson = false)} />
{:else if party.status !== 'ready'}
  <main class="page">
    {#if party.status === 'loading'}
      <p class="dim wait">Opening…</p>
    {:else}
      <Scene kind="lost" />
      <h1>
        {party.status === 'denied' ? 'This link does not work'
          : party.status === 'offline' ? 'You are offline'
          : party.status === 'insecure' ? 'This needs a secure connection' : 'This party cannot be opened'}
      </h1>
      <p>
        {party.status === 'denied'
          ? 'Someone may have reset it, part of it may be missing, or the party may have been deleted after a long time without use. Ask someone in the party for the current link.'
          : party.status === 'offline' ? 'Connect to the internet to open this party.'
          : party.status === 'insecure' ? 'Spence encrypts everything, which browsers only allow over HTTPS. Open the link with https:// instead.'
          : 'It may have been made with a newer version of Spence. Reload the page to update.'}
      </p>
      <button class="primary" onclick={() => { party.status = 'loading'; party.refresh(); }}>Try again</button>
      <button class="link" onclick={onhome}>All parties</button>
    {/if}
  </main>
{:else}
  <main class="party-page arrive">
    <header>
      <button class="party" onclick={onhome} aria-label="All parties, now in {party.info.name}">{party.info.name}</button>
      <button class="chip" onclick={() => (managing = {})}><Icon name="people" /> {alone && party.hasEntries ? 'Invite people' : 'Manage'}</button>
    </header>
    <div class="notices">
    {#if party.offline}
      <p class="offline" role="status" transition:slide={moving}>No connection. What you add now is sent later. Last updated {lastUpdated}.</p>
    {/if}
    {#if party.deleteOn}
      {@const chosen = party.activity.find(({ action }) => action.type === 'party-delete')}
      <div class="offline" role="status" transition:slide={moving}>
        {chosen ? `${name(chosen.by, true)} chose to delete this party.` : 'This party will be deleted.'} On {dayName(party.deleteOn)} everything in it is erased for everyone.
        <div class="choices">
          <button class="chip" onclick={() => (managing = { exporting: true })}>Export</button>
          <button class="chip" disabled={party.offline} onclick={() => attempt(async () => { await party.setDeletion(false); say('The party is kept'); })}>Keep it</button>
        </div>
      </div>
    {/if}
    </div>
    <div class="left">
    <Graph bind:this={graph} people={ordered} {scene} {focus} folded={folded && !wide.current} onfocus={look}
      onfold={wide.current ? undefined : () => rememberGraph((folded = !folded))}>
      {@const shown = (balance > 0 ? '+' : '') + money(balance)}
      <p class="dim whose">
        {name(who, true)}
        {balance < 0 ? (who === party.me ? 'owe' : 'owes')
          : `${who === party.me ? 'are' : 'is'} ${balance > 0 ? 'owed' : party.debts.some(involves) ? 'even' : 'settled'}`}
        {#if focus}
          <button class="clear" aria-label="Stop showing only {name(focus)}" onclick={() => look(focus!)} transition:scale={{ start: 0.6, duration: speed('normal') }}><i class="cross"></i></button>
        {/if}
      </p>
      <div class="big" style:--length={shown.length}><Roll text={shown} /></div>
    </Graph>
    </div>
    {#if wide.current}{@render bar()}{/if}
    <!-- Only shows in the graph what the row says, and the same is shown by opening it. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="list" bind:this={listBox} onpointerover={point} onpointerleave={() => (pointed = null)}>
      {#if party.unreadable}
        <p class="dim notice">{party.unreadable} {party.unreadable === 1 ? 'entry' : 'entries'} could not be read and {party.unreadable === 1 ? 'is' : 'are'} not counted. Reload to update Spence.</p>
      {/if}
      {#key tab}<div class:arrive={direction} style:--from-x="{direction * 28}px">
      {#if tab === 'history'}
        {#if news.length && !newsRead && !focus && !searching}
          <button class="chip filter" onclick={() => { newsRead = true; log = {}; }} transition:slide={moving}>{news.length} {news.length === 1 ? 'change' : 'changes'} by others since you last looked</button>
        {/if}
        {#if party.expenses.length + party.settlements.length > 5 || searching}
          <div class="find">
            <i class="lens"><Icon name="search" /></i>
            <input type="search" placeholder="Search" aria-label="Search history" autocomplete="off" aria-keyshortcuts="/" bind:this={search} bind:value={query} />
            <button class="chip" onclick={() => (filtering = true)}><Icon name="filter" /> Filter</button>
          </div>
        {/if}
        {#if filters.length}
          <div class="filters" transition:slide={moving}>
            {#each filters as { text, without } (text)}
              <button class="chip" aria-label="Stop filtering by: {text}" onclick={() => (filter = without)}>{text}<i class="cross"></i></button>
            {/each}
          </div>
        {/if}
        {#each items as { id: key, date, expense, settlement }, i (key)}
          <div class="item" data-row={key} class:first={date !== items[i - 1]?.date} transition:slide={moving} animate:flip={moving}>
            {#if date !== items[i - 1]?.date}<h3>{dayName(date)}</h3>{/if}
            {#if settlement}{@render settlementRow(settlement)}{:else if expense}
              {@const share = sharesOf(expense, party.info.currency, party.info.rounding).get(who)}
              <button class="row" aria-expanded={open === expense.id} onclick={() => toggle(expense.id)}>
                <Marble {...marble(expense.payers[0]!.member)} />
                <span>{expense.title || 'Expense'}{#if share}<small>{@render mark(expense.id)}{who === party.me ? 'Your' : `${name(who)}’s`} share {formatMoney(share, expense.currency)}</small>{:else}<small>{@render mark(expense.id)}Not split with {name(who)}</small>{/if}</span>
                <em>{total(expense)}</em>
                <i class="chevron"></i>
              </button>
              {#if open === expense.id}
                {@const among = peopleIn(expense)}
                {@const inCurrency = (amount: number) => formatMoney(amount, expense.currency)}
                <div class="info" transition:slide={moving} {@attach bringIntoView}>
                  <p>
                    {expense.payers.length === 1
                      ? `${name(expense.payers[0]!.member, true)} paid.`
                      : `${list(expense.payers.map((payer, n) => `${name(payer.member, n === 0)} paid ${inCurrency(payer.amount)}`))}.`}
                    {#if expense.split.method === 'equal'}
                      Split equally between {party.isEveryone(among) ? 'everyone' : list(among.map((p) => name(p)))}.
                    {/if}
                    {#if expense.rate}Counted at {expense.rate} {party.info.currency.code} for 1 {expense.currency.code}.{/if}
                  </p>
                  {#if expense.split.method === 'itemised'}
                    {#each expense.split.items as item, n (n)}
                      <p><span>{item.name || 'Item'}, {party.isEveryone(item.sharedBy.map((s) => s.member)) ? 'everyone' : list(item.sharedBy.map((s) => name(s.member)))}</span><span>{inCurrency(item.amount)}</span></p>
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
                  <div class="choices">
                    <button class="chip" disabled={!party.canChange(expense.id)} onclick={() => edit(expense)}>Edit</button>
                    <button class="chip" onclick={() => duplicate(expense)}>Duplicate</button>
                    <button class="chip" disabled={!party.canChange(expense.id)} onclick={() => remove(expense.id, 'Expense deleted')}>Delete</button>
                  </div>
                  {@render changesLink(expense.id)}
                </div>
              {/if}
            {/if}
          </div>
        {:else}
          {#if alone && !searching && !focus}
            <div class="empty start">
              <button class="primary" onclick={() => (managing = {})}>Invite people</button>
              <p class="dim">Or add your first expense with the {addName}.</p>
            </div>
          {:else}
            <p class="empty dim">{searching ? 'Nothing found.' : focus ? `Nothing with ${name(focus)} yet.` : `Add your first expense with the ${addName}.`}</p>
          {/if}
        {/each}
      {:else if tab === 'balances'}
        {#if party.expenses.length}
          <dl class="totals">
            <div><dt>Everyone spent</dt><dd>{money([...party.shares.values()].reduce((sum, share) => sum + share, 0))}</dd></div>
            <div><dt>{who === party.me ? 'Your' : `${name(who)}’s`} share</dt><dd>{money(party.shares.get(who) ?? 0)}</dd></div>
          </dl>
        {/if}
        {#each unsettled as person (person.id)}
          {@const shown = focus === person.id || open === `person:${person.id}`}
          <div class="person" data-row="person:{person.id}" class:shown transition:slide={moving} animate:flip={moving}>
            <button class="row" aria-expanded={shown} onclick={() => togglePerson(person.id)}>
              <Marble name={person.name} colour={person.colour} />
              <span>
                {name(person.id, true)}
                {person.net < 0 ? (person.id === party.me ? 'owe' : 'owes')
                  : `${person.id === party.me ? 'are' : 'is'} ${person.net > 0 ? 'owed' : 'even'}`}
                <small>{countOthers(person)}</small>
              </span>
              <em>{money(Math.abs(person.net))}</em>
              <i class="chevron"></i>
            </button>
            {#if shown}
              <div class="debts" transition:slide={moving} {@attach bringIntoView}>
                {#each person.debts as debt (arrowKey(debt.from, debt.to))}{@render debtRow(debt, person.id)}{/each}
              </div>
            {/if}
          </div>
        {/each}
        {#if settledPeople.length}
          <p class="empty dim">
            {#if !party.debts.length}Nobody owes anybody anything.
            {:else}{list(settledPeople.map((person, i) => name(person.id, i === 0)))}
              {settledPeople.length > 1 || settledPeople[0]!.id === party.me ? 'are' : 'is'} settled.{/if}
          </p>
        {/if}
      {:else}
        {#each plan.mine as payment (arrowKey(payment.from, payment.to))}
          <div class="item" data-row="arrow:{arrowKey(payment.from, payment.to)}" transition:slide={moving} animate:flip={moving}>{@render paymentRow(payment)}</div>
        {/each}
        {#if plan.others.length}
          {@const shown = showOthers || !plan.mine.length}
          {#if plan.mine.length}{@render othersToggle(plan.others.length, shown)}{/if}
          {#if shown}
            {#each plan.others as payment (arrowKey(payment.from, payment.to))}
              <div class="item" data-row="arrow:{arrowKey(payment.from, payment.to)}" transition:slide={moving} animate:flip={moving}>{@render paymentRow(payment)}</div>
            {/each}
          {/if}
        {/if}
        {#if !plan.mine.length && !plan.others.length}
          <p class="empty dim">{focus && party.debts.length ? `${name(focus, true)} ${focus === party.me ? 'have' : 'has'} nothing to settle.` : 'Nobody owes anybody anything.'}</p>
        {/if}
        {#if party.plan.payments.some((p) => p.amountPaid)}
          <div class="choices"><button class="chip" onclick={shareSummary}><Icon name="share" /> Share summary</button></div>
        {/if}
        {#if party.settlements.length}
          <button class="more past" onclick={() => { select('history'); query = ''; filter = { ...everything, kind: 'payment' }; }}>See past payments</button>
        {/if}
      {/if}
      </div>{/key}
    </div>

    <div class="toasts"><Toast message={toast} onact={act} /></div>
    {#if !wide.current}{@render bar()}{/if}
  </main>

  {#if sheet?.kind === 'expense'}
    <ExpenseSheet {party} start={sheet.draft} opened={sheet.opened} resumed={sheet.resumed ?? false} tint={css(me)} instant={switching}
      onswitch={sheet.opened || party.members.length < 2 ? undefined : (draft) => swap('payment', { expense: draft ?? undefined })}
      onclose={() => (sheet = null)} onsaved={saved} />
  {:else if sheet?.kind === 'payment'}
    <PaymentSheet {party} start={sheet.draft} opened={sheet.opened} resumed={sheet.resumed ?? false} tint={css(me)} instant={switching}
      onswitch={sheet.opened ? undefined : (draft) => swap('expense', { payment: draft ?? undefined })}
      onclose={() => (sheet = null)} onsaved={savedPayment} />
  {/if}
  {#if managing}
    <ManageSheet {party} tint={css(me)} exporting={managing.exporting} onclose={() => (managing = null)} onleave={onhome}
      onactivity={() => (log = {})} onswitch={() => { managing = null; focus = open = openDebt = null; switchingPerson = true; }} />
  {/if}
  {#if filtering}<FilterSheet {party} {filter} count={items.length} tint={css(me)} onfilter={(next) => (filter = next)} onclose={() => (filtering = false)} />{/if}
  {#if log}<ActivitySheet {party} record={log.record} tint={css(me)} onclose={() => (log = null)} />{/if}
{/if}

<style>
  .party-page {
    --from-y: 12px;
    position: relative; max-width: 480px; height: 100%; margin: auto; display: flex; flex-direction: column;
    padding: calc(12px + env(safe-area-inset-top)) 20px 0;
  }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .party { min-height: 44px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .party::before { content: '‹'; margin-right: 8px; color: var(--dim); }
  .offline { margin: 4px 0; padding: 10px 14px; border-radius: var(--box); background: var(--fill); font-size: 15px; }
  .offline .chip { background: var(--bg); }
  header .chip { flex: none; }
  .whose { display: flex; align-items: center; gap: 8px; min-height: 26px; }
  .clear { position: relative; width: 24px; height: 24px; display: grid; place-items: center; border-radius: 50%; background: var(--fill); color: var(--ink); }
  /* Easier to hit than it looks. */
  .clear::after { content: ''; position: absolute; inset: -10px; }
  .clear .cross { margin: 0; }
  .cross { position: relative; display: inline-block; width: 12px; height: 12px; margin-left: 10px; vertical-align: -1px; }
  .cross::before, .cross::after { content: ''; position: absolute; inset: 5px -1px; border-radius: 2px; background: currentColor; rotate: 45deg; }
  .cross::after { rotate: -45deg; }
  .filter { width: 100%; margin-top: 8px; }
  /* Most parties open at once, so a message would only flash. */
  .wait { animation: arrive var(--normal) 0.4s backwards; }
  /* Leaves room for the button beside it, however long the amount is. */
  .big { font-size: min(46px, 12vw, (min(100vw, 480px) - 104px) / var(--length) / 0.53); font-weight: 700; letter-spacing: -0.03em; }
  /* As wide as the screen, with its contents in line with the page. */
  .bar {
    flex: none; display: flex; gap: 12px; margin: 0 calc(50% - 50vw); padding: 0 calc(50vw - 50%) env(safe-area-inset-bottom);
    background: var(--fill);
  }
  .tabs { position: relative; flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-left: -12px; }
  .tabs button { height: 54px; color: var(--dim); font-size: clamp(13px, 4vw, 15px); font-weight: 600; transition: color var(--quick); }
  .tabs [aria-pressed='true'] { color: var(--ink); }
  .marker { position: absolute; inset: 0 auto auto 0; width: 33.333%; height: 3px; transition: transform calc(var(--normal) * 1.8) var(--spring); }
  .marker::before { content: ''; position: absolute; inset: 0 14px; border-radius: 0 0 3px 3px; background: var(--ink); }
  .list {
    flex: 1; overflow: hidden auto; overscroll-behavior: contain; overflow-anchor: none; scrollbar-width: none;
    margin: 0 -8px; padding: 0 8px 84px;
  }
  .row { width: 100%; min-height: 52px; display: flex; align-items: center; gap: 12px; text-align: left; }
  .row > span:nth-child(2) { flex: 1; overflow-wrap: anywhere; line-height: 1.3; }
  em { font-style: normal; font-weight: 600; font-variant-numeric: tabular-nums; }
  .split { display: flex; align-items: center; gap: 12px; }
  .split .row { flex: 1; }
  /* On small phones the amount goes under the name, which needs the space. */
  @media (max-width: 400px) {
    .split button.row { display: grid; grid-template-columns: auto 1fr auto; row-gap: 0; padding: 4px 0; }
    .split button.row em { grid-area: 2 / 2; }
    .split button.row > :global(:first-child), .split button.row .chevron { grid-row: 1 / 3; }
  }
  .paid { flex: none; padding: 0 14px; }
  .payment { color: var(--dim); }
  small { display: block; color: var(--dim); font-size: 14px; line-height: 1.3; }
  /* Lines between people, except beside an opened one, which has a background. */
  .person:not(.shown) + .person:not(.shown)::before { content: ''; position: absolute; inset: 0 8px auto; border-top: 1px solid var(--line); }
  .person { position: relative; margin: 0 -8px; padding: 0 8px; border-radius: 20px; transition: background-color var(--quick); }
  .person.shown { overflow: clip; background: var(--fill); }
  .person .row { padding: 6px 0; }
  /* Keeps whose debts these are in view while scrolling through them. */
  .person.shown > .row { position: sticky; top: 0; z-index: 1; }
  /* Covers what scrolls behind the name, right into the rounded corners. */
  .person.shown > .row::before {
    content: ''; position: absolute; z-index: -1; inset: 0 -8px;
    background: radial-gradient(circle at 20px 20px, var(--fill) 19.5px, var(--bg) 20px) 0 0 / 20px 20px no-repeat,
      radial-gradient(circle at 0 20px, var(--fill) 19.5px, var(--bg) 20px) 100% 0 / 20px 20px no-repeat,
      linear-gradient(var(--fill), var(--fill)) 0 20px no-repeat,
      linear-gradient(var(--fill), var(--fill)) 50% 0 / calc(100% - 40px) 20px no-repeat;
  }
  .debts { padding: 0 0 8px 14px; }
  .debt { border-top: 1px solid var(--line); font-size: 15px; }
  .sources { padding: 0 24px 10px 38px; color: var(--dim); font-size: 15px; line-height: 1.4; }
  .sources p { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 4px; }
  .sources p span:last-child { flex: none; }
  .info { padding: 0 0 12px 38px; color: var(--dim); font-size: 15px; line-height: 1.4; }
  .info p { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 4px; }
  .info p span:last-child:not(:first-child) { flex: none; }
  .info p:not(:has(span)) { display: block; }
  .list h3 { margin: 12px 0 0; color: var(--dim); font-size: 14px; font-weight: 500; }
  .changes { width: calc(100% + 38px); min-height: 44px; color: var(--dim); font-size: 14px; text-align: center; text-decoration: underline; text-underline-offset: 3px; }
  .fresh { margin-right: 8px; padding: 1px 8px; border-radius: var(--pill); background: var(--ink); color: var(--bg); font-size: 12px; font-weight: 600; }
  .totals { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 8px 0 12px; }
  .totals div { padding: 10px 16px; border-radius: var(--box); background: var(--fill); }
  dt { color: var(--dim); font-size: 14px; }
  dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .pay { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 10px 0 6px -38px; padding: 8px 8px 8px 16px; border-radius: var(--box); background: var(--fill); color: var(--ink); }
  .pay span { overflow-wrap: anywhere; user-select: text; }
  .pay .chip { flex: none; background: var(--bg); }
  .find { display: flex; gap: 8px; margin-top: 8px; }
  .find input { flex: 1; min-height: 44px; padding: 0 16px; border: 0; border-radius: var(--pill); background: var(--fill); }
  .find .chip { flex: none; }
  /* As many as fit on each line, which they fill. */
  .filters { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 8px; }
  .filters .chip { flex: 1 0 auto; max-width: 100%; }
  .shares { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--ink); }
  .notes { white-space: pre-wrap; overflow-wrap: anywhere; }
  .choices { margin-top: 10px; color: var(--ink); }
  /* Back out to the edge of the page, past the indent. */
  .info :is(.choices, .changes) { margin-left: -38px; }
  .item + .item:not(.first) { border-top: 1px solid var(--line); }
  .more { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 48px; padding-left: 38px; color: var(--dim); text-align: left; font-weight: 500; }
  .more.past { justify-content: center; padding-left: 0; }
  .empty { padding: 34px 10px; text-align: center; }
  .start { display: grid; gap: 14px; justify-items: center; }
  .notice { padding: 10px 0; font-size: 15px; }
  .toasts { position: absolute; inset: auto 20px calc(82px + env(safe-area-inset-bottom)); pointer-events: none; }
  .add { position: relative; flex: none; width: 66px; height: 66px; margin: -18px 0 6px; border-radius: 50%; transition: scale var(--normal) var(--spring); }
  .add:active { scale: 0.9; }
  .add::before, .add::after { content: ''; position: absolute; left: 21px; right: 21px; top: 31.5px; height: 3px; border-radius: 2px; background: currentColor; }
  .add::after { rotate: 90deg; }
  .add :global(svg) { display: none; }
  .find { position: relative; }
  .find input { padding-left: 42px; }
  .lens { position: absolute; left: 14px; top: 9px; color: var(--dim); pointer-events: none; }
  @media (hover: hover) {
    .item .row { position: relative; z-index: 0; }
    .item .row::after { content: ''; position: absolute; z-index: -1; inset: 0 -8px; border-radius: var(--box); transition: background-color var(--quick); }
    .item .row:hover::after { background: var(--fill); }
    .tabs button:hover { color: var(--ink); }
  }
  /* The balance and graph stay on the left, with everything else beside them. */
  @media (min-width: 900px) {
    .party-page {
      display: grid; grid-template: auto auto auto minmax(0, 1fr) / minmax(0, 1fr) minmax(0, 1fr); column-gap: 64px;
      max-width: 1120px; padding: 24px 32px 0;
    }
    header, .notices { grid-column: 1 / -1; }
    .left { grid-area: 3 / 1 / 5 / 2; padding-top: 12px; }
    .big { font-size: min(60px, 400px / var(--length) / 0.53); line-height: 1.2; }
    .bar { grid-area: 3 / 2; align-items: center; gap: 20px; margin: 12px 0 8px; padding: 0; background: none; }
    .tabs { margin: 0; border-bottom: 1px solid var(--line); }
    .tabs button { font-size: 16px; }
    .marker { inset: auto auto -1px 0; }
    .marker::before { border-radius: 3px 3px 0 0; }
    .list { grid-area: 4 / 2; scrollbar-width: thin; }
    .add { width: auto; height: 48px; margin: 0; padding: 0 20px 0 16px; border-radius: var(--pill); font-weight: 700; white-space: nowrap; }
    .add::before, .add::after { content: none; }
    .add :global(svg) { display: inline; }
    .add:active { scale: 0.96; }
    .toasts { inset: auto 32px 28px calc(50% + 32px); }
  }
</style>
