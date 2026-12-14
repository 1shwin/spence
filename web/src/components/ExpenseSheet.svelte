<script lang="ts">
  import { slide } from 'svelte/transition';
  import { amountProblem, amountText, formatMoney, symbolOf } from '../lib/form/amount';
  import {
    blankItem, editDraft, evaluate, fillSubtotal, matchTotalToAmounts, removeItem, restForItem, itemsTotal, scaleAmountsToTotal, setAdjustment, setAmount,
    setCurrency, setItem, setMethod, setPaid, setPayer, setShares, setSubtotal, toggleItemMember, toggleMember,
    togglePayer, type Draft, type Issue, type Method, type SavedExpense,
  } from '../lib/form/draft';
  import { calculateDebts, convert, type Bill } from '../lib/money';
  import { speed } from '../lib/motion';
  import { steady } from '../lib/form/steady';
  import { ApiError, failureText } from '../lib/party/api';
  import { differencesBetween, expenseFields, joinNames, sharesOf, shortDay } from '../lib/party/describe';
  import { saveUnfinished } from '../lib/party/device';
  import type { Party } from '../lib/party/party.svelte';
  import KindSwitch from './KindSwitch.svelte';
  import AmountInput from './AmountInput.svelte';
  import Conflict from './Conflict.svelte';
  import DateField from './DateField.svelte';
  import Marble from './Marble.svelte';
  import NoteField from './NoteField.svelte';
  import PeoplePicker from './PeoplePicker.svelte';
  import Segments from './Segments.svelte';
  import Sheet from './Sheet.svelte';
  import SumField from './SumField.svelte';

  let { party, start, opened, resumed = false, tint, instant = false, onswitch, onclose, onsaved }: {
    party: Party;
    start: Draft;
    /** The saved expense being edited, or undefined for a new one. */
    opened: SavedExpense | undefined;
    /** True if the draft was recovered, so closing must ask even if untouched. */
    resumed?: boolean;
    tint: string;
    instant?: boolean;
    /** Goes to recording a payment instead. Gets the draft if anything was typed. */
    onswitch?: ((draft: Draft | null) => void) | undefined;
    onclose: () => void;
    onsaved: (expense: SavedExpense, previous: SavedExpense | undefined) => void;
  } = $props();

  // The form must not change if the party refreshes while it is open.
  // svelte-ignore state_referenced_locally
  const [initial, recovered] = [JSON.stringify(start), resumed];
  // svelte-ignore state_referenced_locally
  const swapped = instant;
  // svelte-ignore state_referenced_locally
  let draft = $state.raw(start);
  // svelte-ignore state_referenced_locally
  let before = $state.raw(opened);
  let theirs = $state.raw<SavedExpense | null>(null);
  let problem = $state('');
  let busy = $state(false);
  let scaling = $state(false);
  // svelte-ignore state_referenced_locally
  let several = $state(start.payers.length > 1);
  // svelte-ignore state_referenced_locally
  let adjusting = $state(Boolean(start.discount || start.tax));

  const methods: [Method, string][] = [
    ['equal', 'Equally'], ['itemised', 'Items'], ['shares', 'Shares'], ['amounts', 'Amounts'],
  ];
  const info = $derived(party.info);
  const currency = $derived(draft.currency);
  /** Without a connection, what is on the server cannot be changed. */
  const blocked = $derived(before !== undefined && !party.canChange(before.id));
  const foreign = $derived(currency.code !== info.currency.code);
  /** The same, with the amount worked out if nobody typed it. */
  const filled = $derived(fillSubtotal(draft));
  const result = $derived(evaluate(draft, info.currency, info.rounding));
  const changed = $derived(JSON.stringify(result.expense) !== JSON.stringify(before ?? null));
  const unsaved = $derived(recovered || JSON.stringify(draft) !== initial);
  const saving = () => busy;
  const ids = $derived.by(steady(saving, () => party.members.map((member) => member.id)));
  /** Includes anyone removed from the party who is in this expense. */
  const people = $derived.by(() => {
    const used = initial + JSON.stringify(draft);
    return party.people.filter((person) => ids.includes(person.id) || used.includes(`"${person.id}"`));
  });
  const money = (amount: number) => formatMoney(amount, currency);
  const symbol = $derived(symbolOf(currency));
  const nameOf = (id: string) => (id === party.me ? 'You' : party.member(id).name);
  /** Selects everyone, or nobody if everyone is selected already. */
  const hasAll = (selected: string[]) => ids.every((id) => selected.includes(id));
  const isEveryone = (selected: string[]) => selected.length === ids.length && hasAll(selected);
  const toggleAll = (selected: string[]) => (hasAll(selected) ? [] : [...new Set([...selected, ...ids])]);
  /** A fixed discount or tax as a percentage of what it applies to, such as "about 8.33%". */
  function percentOf(bill: Bill, kind: 'discount' | 'tax'): string {
    const base = kind === 'tax' ? bill.subtotal - bill.discount : bill.subtotal;
    if (!base) return '';
    const exact = (bill[kind] / base) * 100;
    const shown = Math.round(exact * 100) / 100;
    return `${Math.abs(exact - shown) < 1e-9 ? '' : 'about '}${shown}%`;
  }
  const moving = $derived({ duration: speed('normal') });

  const unassigned = $derived(result.issues.find((issue) => issue.code === 'unassigned'));
  /** Everyone typed an amount, so only a person can decide which number is wrong. */
  const allTyped = $derived(draft.members.every((id) => draft.amounts[id]?.trim()));
  const scaled = $derived(scaling && unassigned ? scaleAmountsToTotal(draft) : null);
  const rest = $derived(draft.method === 'itemised' ? restForItem(filled) : null);
  const sum = $derived(matchTotalToAmounts(draft).subtotal);

  const each = $derived.by(() => {
    const shares = [...result.shares.values()];
    if (!shares.length || draft.method !== 'equal') return '';
    const low = Math.min(...shares);
    return `, ${low === Math.max(...shares) ? '' : 'about '}${money(low)} each`;
  });
  const converted = $derived(
    foreign && result.expense && result.bill ? convert(result.bill.total, currency, info.currency, draft.rate) : null,
  );
  const repeated = $derived.by(steady(saving, () =>
    !before && result.expense && result.expense.title !== '' &&
      party.expenses.some((other) =>
        other.date === draft.date && other.currency.code === currency.code &&
        other.title.toLowerCase() === result.expense!.title.toLowerCase() &&
        evaluate(editDraft(other), info.currency).bill?.total === result.bill?.total),
  ));

  /** How an edit changes people's shares, so that a slip is easy to notice. */
  const effects = $derived.by(() => {
    if (!before || !result.expense || !changed) return [];
    const [old, now] = [before, result.expense].map((e) => ({ e, shares: sharesOf(e, info.currency, info.rounding) }));
    return [...new Set([party.me, ...old!.shares.keys(), ...now!.shares.keys()])].flatMap((id) => {
      const text = [old!, now!].map(({ e, shares }) => formatMoney(shares.get(id) ?? 0, e.currency));
      return text[0] === text[1] ? [] : [{ id, from: text[0]!, to: text[1]! }];
    });
  });
  /** Debts that turn around because they were already paid. */
  const reversed = $derived.by(steady(saving, () => {
    const expense = result.expense;
    if (!before || !expense || !changed) return [];
    const paid = new Set(party.settlements.flatMap((s) => s.clears.map((debt) => [debt.from, debt.to].sort().join())));
    if (!paid.size) return [];
    const old = new Set(party.debts.map((debt) => `${debt.from},${debt.to}`));
    const others = party.expenses.map((other) => (other.id === expense.id ? expense : other));
    return calculateDebts(others, party.settlements, info.currency, info.rounding)
      .filter((debt) => !old.has(`${debt.from},${debt.to}`) && paid.has([debt.from, debt.to].sort().join()))
      .map((debt) => `${debt.from === party.me ? 'you' : nameOf(debt.from)} will owe ${debt.to === party.me ? 'you' : nameOf(debt.to)} ${formatMoney(debt.amount, info.currency)}`);
  }));

  /** What to do before this can be saved, shown on the button itself. */
  const missing = $derived.by(() => {
    if (result.expense) return '';
    const find = <C extends Issue['code']>(code: C) => result.issues.find((issue): issue is Issue & { code: C } => issue.code === code);
    const [left, owing] = [find('unassigned'), find('unpaid')];
    if (find('bad-amount')) return 'Check the amounts';
    if (find('no-amount')) return 'Enter an amount';
    // Comes first, as it is the more useful of the two.
    if (left && draft.method === 'itemised') return left.amount > 0 ? `${money(left.amount)} left to itemise` : `Items are ${money(-left.amount)} over`;
    if (find('item-no-amount') || find('item-nobody')) return 'Finish the items';
    if (find('no-rate')) return 'Enter an exchange rate';
    if (find('nobody')) return 'Choose who shares it';
    if (left) return left.amount > 0 ? `${money(left.amount)} left to assign` : `${money(-left.amount)} too much`;
    if (owing) return owing.amount > 0 ? `${money(owing.amount)} still to be paid` : `${money(-owing.amount)} paid too much`;
    return 'Check the amounts';
  });

  // Keep what was typed in case the app closes before it is saved.
  $effect(() => {
    if (unsaved) saveUnfinished(party.id, { kind: 'expense', draft, opened: before ?? null });
  });

  const errorIn = (field: string) =>
    result.issues.find((i): i is Issue & { code: 'bad-amount' } => i.code === 'bad-amount' && i.field === field)?.reason ?? null;
  function badField(field: string): string {
    const error = errorIn(field);
    return error ? amountProblem(error, currency) : '';
  }

  function unfinished(index: number): boolean {
    if (badField(`item:${index}`)) return true;
    const codes = result.issues.flatMap((i) => ('item' in i && i.item === index ? [i.code] : []));
    // The fields show well enough what is missing, and so does the save button.
    return codes.includes('item-no-amount') || codes.includes('item-nobody');
  }

  function chooseMethod(method: Method) {
    draft = setMethod(draft, method);
    if (method === 'itemised' && !draft.items.length) addItem();
  }

  /** Bills this long show finished items as one line, except the one being worked on. */
  const LONG_BILL = 4;
  let currentItem = $state(-1);
  /** The item whose people are being chosen. */
  let picking = $state(-1);
  const folded = (index: number) =>
    draft.items.length >= LONG_BILL && index !== currentItem && !unfinished(index);

  function addItem() {
    draft = { ...draft, items: [...draft.items, blankItem()] };
    currentItem = picking = draft.items.length - 1;
  }

  /** Moving on to another item closes the people of the last one. */
  function workOn(index: number) {
    if (currentItem === index) return;
    currentItem = index;
    picking = draft.items[index]!.sharedBy.length ? -1 : index;
  }

  function shareItem(index: number, chosen: string[]) {
    const { sharedBy } = draft.items[index]!;
    draft = setItem(draft, index, {
      sharedBy: chosen.map((member) => sharedBy.find((share) => share.member === member) ?? { member, shares: 1 }),
    });
  }

  function dropItem(index: number) {
    draft = removeItem(draft, index);
    picking = -1;
    currentItem = currentItem === index ? -1 : currentItem > index ? currentItem - 1 : currentItem;
  }

  /** Come back if they were removed by mistake. */
  let removed: Pick<Draft, 'discount' | 'tax'> | undefined;
  function addAdjustments() {
    adjusting = true;
    draft = { ...draft, ...removed };
  }
  function removeAdjustments() {
    removed = { discount: draft.discount, tax: draft.tax };
    adjusting = false;
    draft = { ...draft, discount: null, tax: null };
  }

  function choosePayer(id: string) {
    draft = several ? togglePayer(draft, id) : setPayer(draft, id);
  }

  function onePayer() {
    several = false;
    draft = setPayer(draft, draft.payers[0]!.member);
  }

  async function save(event?: SubmitEvent) {
    event?.preventDefault();
    const expense = result.expense;
    if (!expense || busy || (before && !changed)) return;
    busy = true;
    problem = '';
    try {
      await party.saveExpense(expense, before);
      saveUnfinished(party.id, 'expense');
      if (foreign) party.rememberRate(currency.code, draft.rate);
      onsaved(expense, before);
    } catch (error) {
      if (error instanceof ApiError && error.failure === 'conflict') {
        theirs = party.expenses.find((other) => other.id === expense.id) ?? null;
        problem = theirs ? '' : 'Someone deleted this expense while you were editing it.';
      } else {
        problem = failureText(error);
      }
    } finally {
      busy = false;
    }
  }

  const describe = (expense: SavedExpense) => expenseFields(expense, info, nameOf);
  function discard() {
    if (unsaved) saveUnfinished(party.id, 'expense');
    onclose();
  }
</script>

{#snippet error(text: string)}
  {#if text}<p class="centre" role="alert" transition:slide={moving}>{text}</p>{/if}
{/snippet}

{#snippet adjustment(kind: 'discount' | 'tax', label: string)}
  {@const value = draft[kind]}
  <div class="line">
    <span class="who">{label}</span>
    {#if value?.type === 'percent' && value.text && result.bill}<span class="quiet-text">{money(result.bill[kind])}</span>
    {:else if value?.type === 'amount' && value.text && result.bill}<span class="quiet-text">{percentOf(result.bill, kind)}</span>{/if}
    <AmountInput {currency} symbol={value?.type === 'amount'} value={value?.text ?? ''} placeholder="0" aria-label={label}
      onvalue={(text) => (draft = setAdjustment(draft, kind, { text }))} />
    <select aria-label="{label} type" value={value?.type ?? 'percent'}
      onchange={(event) => (draft = setAdjustment(draft, kind, { type: event.currentTarget.value as 'percent' | 'amount' }))}>
      <option value="percent">%</option><option value="amount">{symbol.trim()}</option>
    </select>
  </div>
  {@render error(badField(kind))}
{/snippet}

{#snippet adjustButton()}<button type="button" class="chip" onclick={addAdjustments}>+ Tax or discount</button>{/snippet}

{#snippet kinds()}<KindSwitch kind="expense" arriving={swapped} onswitch={() => onswitch?.(unsaved ? draft : null)} />{/snippet}

<Sheet title={before ? 'Edit expense' : 'New expense'} heading={onswitch && kinds} {unsaved} {instant} {tint} onclose={discard}>
  {#if theirs}
    <Conflict what="expense" differences={result.expense ? differencesBetween(describe(result.expense), describe(theirs)) : []}
      onmine={() => { before = theirs!; theirs = null; save(); }} ontheirs={discard} />
  {:else}
    <form class="entry" class:arriving={swapped} onsubmit={save} novalidate>
      <SumField {info} {currency} rate={draft.rate} value={draft.subtotalFrom ? '' : draft.subtotal} {converted} autofocus={!before}
        placeholder={filled.subtotal || (draft.method === 'itemised' ? amountText(itemsTotal(draft), currency) : '0')}
        amountError={errorIn('total')} rateError={errorIn('rate')}
        onvalue={(text) => (draft = setSubtotal(draft, text))}
        oncurrency={(choice, rate) => (draft = setCurrency(draft, choice, rate))}
        onrate={(rate) => (draft = { ...draft, rate })} />
      {#if result.bill && (result.bill.tax || result.bill.discount)}
        <p class="centre">{money(result.bill.total)} after {joinNames([
          ...(result.bill.discount ? ['discount'] : []), ...(result.bill.tax ? ['tax'] : []),
        ])}</p>
      {/if}

      <input class="title" placeholder="What was it for?" aria-label="What was it for?" maxlength="60" autocomplete="off"
        value={draft.title} oninput={(event) => (draft = { ...draft, title: event.currentTarget.value })} />

      <div class="heading">
        <span>Date</span>
        <DateField required label="Date" value={draft.date} text={shortDay(draft.date)} onpick={(date) => (draft = { ...draft, date })} />
      </div>

      <div class="heading">
        <span>Paid by</span>
        {#if people.length > 1}
          <button type="button" class="chip" onclick={() => (several ? onePayer() : (several = true))}>{several ? 'One person' : 'Several people'}</button>
        {/if}
      </div>
      <PeoplePicker members={people} me={party.me} label="Paid by" selected={draft.payers.map((payer) => payer.member)} ontoggle={choosePayer} multiple={several} />
      {#if draft.payers.length > 1}
        <div transition:slide={moving}>
          {#each draft.payers as payer (payer.member)}
            <div class="line">
              <Marble name={party.member(payer.member).name} colour={party.member(payer.member).colour} /><span class="who">{nameOf(payer.member)}</span>
              <AmountInput {currency} value={payer.amount} aria-label="Paid by {nameOf(payer.member)}"
                placeholder={amountText(result.paid.get(payer.member) ?? 0, currency)} onvalue={(text) => (draft = setPaid(draft, payer.member, text))} />
            </div>
            {@render error(badField(`paid:${payer.member}`))}
          {/each}
        </div>
      {/if}

      <div class="heading">
        <span>Split{draft.method === 'itemised' ? '' : ` between ${isEveryone(draft.members) ? 'everyone' : draft.members.length || 'nobody'}${each}`}</span>
        {#if draft.method !== 'itemised' && people.length > 1}
          <button type="button" class="chip" onclick={() => (draft = { ...draft, members: toggleAll(draft.members) })}>{hasAll(draft.members) ? 'Clear all' : 'Select all'}</button>
        {/if}
      </div>
      <Segments options={methods} value={draft.method} label="How to split" onchoose={chooseMethod} />

      {#if draft.method !== 'itemised'}
        <PeoplePicker members={people} me={party.me} label="Split between" selected={draft.members} multiple ontoggle={(id) => (draft = toggleMember(draft, id))} />
      {/if}
      {#if draft.method === 'shares' || draft.method === 'amounts'}
        <div>
          {#each people.filter((member) => draft.members.includes(member.id)) as member (member.id)}
            {@const count = draft.shares[member.id] ?? 1}
            {@const share = result.shares.get(member.id)}
            <div class="line" transition:slide={moving}>
              <Marble name={member.name} colour={member.colour} /><span class="who">{nameOf(member.id)}</span>
              {#if draft.method === 'shares'}
                <span class="quiet-text">{share === undefined ? '' : money(share)}</span>
                <span class="stepper">
                  <button type="button" aria-label="Fewer shares for {nameOf(member.id)}" disabled={count <= 1} onclick={() => (draft = setShares(draft, member.id, count - 1))}>−</button>
                  <output aria-label="Shares for {nameOf(member.id)}">{count}</output>
                  <button type="button" aria-label="More shares for {nameOf(member.id)}" disabled={count >= 99} onclick={() => (draft = setShares(draft, member.id, count + 1))}>+</button>
                </span>
              {:else}
                {@const entry = result.split?.method === 'amounts' ? result.split.amounts.find((e) => e.member === member.id) : undefined}
                <AmountInput {currency} value={draft.amounts[member.id] ?? ''} aria-label="Amount for {nameOf(member.id)}"
                  placeholder={entry ? amountText(entry.amount, currency) : 'The rest'} onvalue={(text) => (draft = setAmount(draft, member.id, text))} />
              {/if}
            </div>
            {#if draft.method === 'amounts'}{@render error(badField(`amount:${member.id}`))}{/if}
          {/each}
        </div>
        {#if unassigned?.code === 'unassigned' && allTyped}
          <div class="mismatch">
            {#if scaled}
              <p class="centre">{draft.members.map((id) => `${nameOf(id)} ${symbol}${scaled.amounts[id]}`).join(', ')}</p>
              <button type="button" class="chip" onclick={() => { draft = scaled; scaling = false; }}>Use these amounts</button>
              <button type="button" class="link" onclick={() => (scaling = false)}>Cancel</button>
            {:else}
              <button type="button" class="chip" onclick={() => (draft = matchTotalToAmounts(draft))}>Make the amount {symbol}{sum}</button>
              {#if unassigned.amount > 0 || draft.subtotal !== '0'}
                <button type="button" class="chip" onclick={() => (scaling = true)}>Adjust everyone in proportion</button>
              {/if}
            {/if}
          </div>
        {/if}
      {:else if draft.method === 'itemised'}
        {#each draft.items as item, i (i)}
          <div transition:slide={moving}>
          {#if folded(i)}
            {@const sharers = item.sharedBy.map((share) => share.member)}
            <button type="button" class="line done" aria-expanded="false" transition:slide={moving} onclick={() => workOn(i)}>
              <span class="who">{item.name || 'Item'}<small>{isEveryone(sharers) ? 'Everyone' : joinNames(sharers.map(nameOf))}</small></span>
              <b>{symbol}{item.amount || amountText(rest?.item === i ? rest.amount : 0, currency)}</b>
              <i class="chevron"></i>
            </button>
          {:else}
          <div class="item" transition:slide={moving} onfocusin={() => workOn(i)}>
            <div class="line">
              <input class="name" placeholder="Item" aria-label="Item {i + 1} name" maxlength="60" autocomplete="off" value={item.name}
                oninput={(event) => (draft = setItem(draft, i, { name: event.currentTarget.value }))} />
              <AmountInput {currency} value={item.amount} aria-label="Item {i + 1} amount"
                placeholder={rest?.item === i ? amountText(rest.amount, currency) : '0'} onvalue={(amount) => (draft = setItem(draft, i, { amount }))} />
              <button type="button" class="remove" aria-label="Remove item {i + 1}" onclick={() => (dropItem(i))}>×</button>
            </div>
            {@render error(badField(`item:${i}`))}
            <PeoplePicker members={people} me={party.me} label="Item {i + 1} shared by" multiple folding empty="Who shared it?" bind:open={() => picking === i, (open) => { currentItem = i; picking = open ? i : -1; }}
              onall={() => shareItem(i, toggleAll(item.sharedBy.map((share) => share.member)))}
              selected={item.sharedBy.map((share) => share.member)} ontoggle={(id) => { currentItem = i; draft = toggleItemMember(draft, i, id); }} />
          </div>
          {/if}
          </div>
        {/each}
        <button type="button" class="chip" onclick={addItem}>Add item</button>
        {#if unassigned && draft.subtotal && itemsTotal(draft)}
          <button type="button" class="chip" onclick={() => (draft = setSubtotal(draft, ''))}>Make the amount {money(itemsTotal(draft))}</button>
        {/if}
        {#if result.shares.size}
          <div transition:slide={moving}>
            {#each people.filter((member) => result.shares.has(member.id)) as member (member.id)}
              <div class="line"><Marble name={member.name} colour={member.colour} /><span class="who">{nameOf(member.id)}</span><b>{money(result.shares.get(member.id)!)}</b></div>
            {/each}
          </div>
        {/if}
      {/if}

      {#if adjusting}
        <div transition:slide={moving}>
          <div class="heading"><span>Tax or discount</span><button type="button" class="chip" aria-label="Remove tax and discount" onclick={removeAdjustments}>Remove</button></div>
          {@render adjustment('discount', 'Discount')}
          {@render adjustment('tax', 'Tax or service')}
          {#if draft.discount?.text && draft.tax?.text}<p class="quiet-text">The discount comes off before tax.</p>{/if}
        </div>
      {/if}
      {#each result.issues.filter((issue) => issue.code === 'invalid') as issue (issue)}{@render error(issue.code === 'invalid' ? issue.message : '')}{/each}

      <NoteField notes={draft.notes} onnotes={(notes) => (draft = { ...draft, notes })} more={adjusting ? undefined : adjustButton} />

      <div class="end">
        {#if repeated}<p class="centre">There is already an expense like this one on this day.</p>{/if}
        {#if effects[0]?.id === party.me}<p class="centre">Your share goes from {effects[0].from} to {effects[0].to}.</p>{/if}
        {#if effects.some((effect) => effect.id !== party.me)}
          <details>
            <summary>{effects[0]?.id === party.me ? 'Everyone else' : 'This changes other people’s shares'}</summary>
            {#each effects.filter((effect) => effect.id !== party.me) as effect (effect.id)}<p>{nameOf(effect.id)}: {effect.from} to {effect.to}</p>{/each}
          </details>
        {/if}
        {#if reversed.length}<p class="centre">Some of this was already paid, so {joinNames(reversed)}.</p>{/if}
        {#if blocked}<p class="centre">No connection. What you typed is kept, so you can save it later.</p>
        {:else if party.offline}<p class="centre">No connection. This is kept on your device and sent later.</p>{/if}
        {#if problem}<p class="centre" role="alert">{problem}</p>{/if}
      </div>
      <div class="dock" aria-live="polite">
        <button class="save" disabled={blocked || !result.expense || busy || (before && !changed)}>{missing || (before ? 'Save changes' : 'Add expense')}</button>
      </div>
    </form>
  {/if}
</Sheet>

<style>
  .title { height: 46px; border-bottom: 1.5px solid; font-size: 18px; text-align: center; }
  .quiet-text { color: var(--dim); font-size: 15px; }
  .line { display: flex; align-items: center; gap: 12px; min-height: 52px; }
  .who { flex: 1; overflow-wrap: anywhere; }
  .line :global(.money) { width: 112px; flex: none; border-bottom: 1.5px solid; font-variant-numeric: tabular-nums; }
  .line :global(.money input) { min-height: 44px; padding: 0; text-align: right; }
  .line .name { flex: 1; min-height: 44px; border-bottom: 1.5px solid; }
  .line select { min-height: 44px; font-weight: 600; }
  .line b { font-weight: 600; font-variant-numeric: tabular-nums; }
  .stepper { display: flex; align-items: center; }
  .stepper button, .remove { width: 44px; height: 44px; flex: none; font-size: 22px; font-weight: 600; }
  .stepper output { min-width: 22px; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; }
  .remove { margin-right: -12px; }
  .item { display: grid; gap: 4px; }
  .done { width: 100%; text-align: left; border-bottom: 1px solid var(--line); }
  .done small { display: block; color: var(--dim); font-size: 14px; line-height: 1.3; }
  .mismatch { display: grid; gap: 8px; }
  details { text-align: center; }
  summary { justify-content: center; min-height: 44px; color: var(--dim); }
</style>
