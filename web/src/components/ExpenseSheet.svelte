<script lang="ts">
  import { slide } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import { formatMoney } from '../lib/form/amount';
  import {
    blankItem, editDraft, evaluate, matchTotalToAmounts, removeItem, scaleAmountsToTotal, setAdjustment, setAmount,
    setCurrency, setItem, setMethod, setPaid, setPayer, setShares, setSubtotal, toggleItemMember, toggleMember,
    togglePayer, type Draft, type Issue, type Method, type SavedExpense,
  } from '../lib/form/draft';
  import { calculateDebts, convert } from '../lib/money';
  import { ApiError, failureText } from '../lib/party/api';
  import { currencies, currencyName } from '../lib/party/currencies';
  import { joinNames, percentOrAmount, sharesOf } from '../lib/party/describe';
  import { saveUnfinished } from '../lib/party/device';
  import type { Party } from '../lib/party/party.svelte';
  import KindSwitch from './KindSwitch.svelte';
  import AmountInput from './AmountInput.svelte';
  import Marble from './Marble.svelte';
  import MemberStrip from './MemberStrip.svelte';
  import Sheet from './Sheet.svelte';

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
  let draft = $state.raw(start);
  // svelte-ignore state_referenced_locally
  let before = $state.raw(opened);
  let theirs = $state.raw<SavedExpense | null>(null);
  let problem = $state('');
  let busy = $state(false);
  let discarding = $state(false);
  let scaling = $state(false);
  // svelte-ignore state_referenced_locally
  let several = $state(start.payers.length > 1);
  // svelte-ignore state_referenced_locally
  let notes = $state(Boolean(start.notes));
  // svelte-ignore state_referenced_locally
  let adjusting = $state(Boolean(start.discount || start.tax));

  const methods: [Method, string][] = [
    ['equal', 'Equally'], ['shares', 'Shares'], ['amounts', 'Amounts'], ['itemised', 'Items'],
  ];
  const info = $derived(party.info);
  const currency = $derived(draft.currency);
  const foreign = $derived(currency.code !== info.currency.code);
  const result = $derived(evaluate(draft, info.currency, info.rounding));
  const changed = $derived(JSON.stringify(result.expense) !== JSON.stringify(before ?? null));
  const touched = $derived(draft !== start || resumed);
  const everyone = $derived(draft.members.length === party.members.length);
  const ids = $derived(party.members.map((member) => member.id));
  const money = (amount: number) => formatMoney(amount, currency);
  const symbol = $derived(money(0).replace('0', ''));
  const nameOf = (id: string) => (id === party.me ? 'You' : party.member(id).name);
  const moving = $derived({ duration: prefersReducedMotion.current ? 0 : 220 });

  const unassigned = $derived(result.issues.find((issue) => issue.code === 'unassigned'));
  const unpaid = $derived(result.issues.find((issue) => issue.code === 'unpaid'));
  /** Everyone typed an amount, so only a person can decide which number is wrong. */
  const allTyped = $derived(draft.members.every((id) => draft.amounts[id]?.trim()));
  const scaled = $derived(scaling && unassigned ? scaleAmountsToTotal(draft) : null);
  const sum = $derived(matchTotalToAmounts(draft).subtotal);

  const each = $derived.by(() => {
    const shares = [...result.shares.values()];
    if (!shares.length || draft.method !== 'equal') return '';
    const low = Math.min(...shares);
    return `, ${low === Math.max(...shares) ? '' : 'about '}${money(low)} each`;
  });
  const inPartyCurrency = $derived(
    foreign && result.expense && result.bill
      ? formatMoney(convert(result.bill.total, currency, info.currency, draft.rate), info.currency) : '',
  );
  const repeated = $derived(
    !before && result.expense && result.expense.title !== '' &&
      party.expenses.some((other) =>
        other.date === draft.date && other.currency.code === currency.code &&
        other.title.toLowerCase() === result.expense!.title.toLowerCase() &&
        evaluate(editDraft(other), info.currency).bill?.total === result.bill?.total),
  );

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
  const reversed = $derived.by(() => {
    const expense = result.expense;
    if (!before || !expense || !changed) return [];
    const paid = new Set(party.settlements.flatMap((s) => s.clears.map((debt) => [debt.from, debt.to].sort().join())));
    if (!paid.size) return [];
    const old = new Set(party.debts.map((debt) => `${debt.from},${debt.to}`));
    const others = party.expenses.map((other) => (other.id === expense.id ? expense : other));
    return calculateDebts(others, party.settlements, info.currency, info.rounding)
      .filter((debt) => !old.has(`${debt.from},${debt.to}`) && paid.has([debt.from, debt.to].sort().join()))
      .map((debt) => `${debt.from === party.me ? 'you' : nameOf(debt.from)} will owe ${debt.to === party.me ? 'you' : nameOf(debt.to)} ${formatMoney(debt.amount, info.currency)}`);
  });

  // Keep what was typed in case the app closes before it is saved.
  $effect(() => {
    if (touched) saveUnfinished(party.id, { draft, opened: before ?? null });
  });

  function badField(field: string): string {
    const issue = result.issues.find((i): i is Issue & { code: 'bad-amount' } => i.code === 'bad-amount' && i.field === field);
    if (!issue) return '';
    if (issue.reason === 'decimals') return `${currency.code} amounts have ${currency.decimals || 'no'} decimals.`;
    if (issue.reason === 'unclear') return 'This amount could be read two ways. Type it without separators.';
    return field === 'rate' ? 'This is not a rate.' : 'This is not an amount.';
  }

  function itemProblem(index: number): string {
    const bad = badField(`item:${index}`);
    if (bad) return bad;
    const codes = result.issues.flatMap((i) => ('item' in i && i.item === index ? [i.code] : []));
    if (codes.includes('item-no-amount')) return 'How much was it?';
    return codes.includes('item-nobody') ? 'Who shared it?' : '';
  }

  function chooseMethod(method: Method) {
    draft = setMethod(draft, method);
    if (method === 'itemised' && !draft.items.length) addItem();
  }

  const addItem = () => (draft = { ...draft, items: [...draft.items, blankItem()] });

  function chooseCurrency(code: string) {
    const choice = currencies.find((option) => option.code === code);
    if (choice) draft = setCurrency(draft, choice, info.rates[code]);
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
      saveUnfinished(party.id, null);
      // The first rate used for a currency becomes the party's. If that fails, the
      // expense still has its own copy.
      if (foreign && !info.rates[currency.code]) party.setRate(currency.code, draft.rate).catch(() => {});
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

  function describe(expense: SavedExpense): Record<string, string> {
    const total = evaluate(editDraft(expense), info.currency).bill?.total ?? 0;
    const amount = (value: number) => formatMoney(value, expense.currency);
    const { split } = expense;
    return {
      Title: expense.title || 'None',
      Total: amount(total),
      'Exchange rate': expense.rate ?? 'None',
      Items: split.method === 'itemised' ? split.items.map((item) => `${item.name || 'Item'} ${amount(item.amount)}`).join(', ') : 'None',
      Discount: percentOrAmount(expense.discount, expense.currency),
      Tax: percentOrAmount(expense.tax, expense.currency),
      'Paid by': expense.payers.map((payer) => `${nameOf(payer.member)} ${amount(payer.amount)}`).join(', '),
      Shares: [...sharesOf(expense, info.currency, info.rounding)].map(([id, share]) => `${nameOf(id)} ${amount(share)}`).sort().join(', '),
      Date: expense.date,
      Notes: expense.notes || 'None',
    };
  }
  const differences = $derived.by(() => {
    if (!theirs || !result.expense) return [];
    const [mine, other] = [describe(result.expense), describe(theirs)];
    return Object.keys(mine).filter((key) => mine[key] !== other[key]).map((key) => [key, mine[key], other[key]]);
  });

  function close() {
    if ((before ? changed || !result.expense : touched && (draft.subtotal || draft.title || draft.items.length)) && !discarding) {
      discarding = true;
    } else discard();
  }

  function discard() {
    if (touched) saveUnfinished(party.id, null);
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
    {#if value?.type === 'percent' && value.text && result.bill}<span class="quiet-text">{money(result.bill[kind])}</span>{/if}
    <AmountInput {currency} value={value?.text ?? ''} placeholder="0" aria-label={label}
      onvalue={(text) => (draft = setAdjustment(draft, kind, { text }))} />
    <select aria-label="{label} type" value={value?.type ?? 'percent'}
      onchange={(event) => (draft = setAdjustment(draft, kind, { type: event.currentTarget.value as 'percent' | 'amount' }))}>
      <option value="percent">%</option><option value="amount">{symbol.trim()}</option>
    </select>
  </div>
  {@render error(badField(kind))}
{/snippet}

{#snippet kinds()}<KindSwitch kind="expense" onswitch={() => onswitch?.(touched ? draft : null)} />{/snippet}

<Sheet title={before ? 'Edit expense' : 'New expense'} heading={onswitch && kinds} {instant} {tint} onclose={close}>
  {#if theirs}
    <p>Someone changed this expense while you were editing it. Nothing has been saved yet.</p>
    {#each differences as [label, mine, other] (label)}
      <div class="difference"><b>{label}</b><span>Yours: {mine}</span><span>Theirs: {other}</span></div>
    {/each}
    <button class="save" onclick={() => { before = theirs!; theirs = null; save(); }}>Save my version</button>
    <button class="link" onclick={discard}>Keep theirs</button>
  {:else}
    <form onsubmit={save} novalidate>
      <div class="amount" class:calculated={draft.method === 'itemised'}>
        <label class="symbol">
          {symbol}<select aria-label="Currency" value={currency.code} onchange={(event) => chooseCurrency(event.currentTarget.value)}>
            {#each currencies as option (option.code)}<option value={option.code}>{option.code}, {currencyName(option.code)}</option>{/each}
          </select>
        </label>
        {#if draft.method === 'itemised'}
          <output aria-label="Total">{money(result.bill?.total ?? 0).replace(symbol, '')}</output>
        {:else}
          <AmountInput {currency} value={draft.subtotal} placeholder="0" aria-label="Amount" data-focus={before ? undefined : ''}
            onvalue={(text) => (draft = setSubtotal(draft, text))}
            style="width: {Math.max(1, draft.subtotal.length) + 0.5}ch" />
        {/if}
      </div>
      {#if result.bill && draft.method !== 'itemised' && (result.bill.tax || result.bill.discount)}
        <p class="centre">{money(result.bill.total)} after {joinNames([
          ...(result.bill.discount ? ['discount'] : []), ...(result.bill.tax ? ['tax'] : []),
        ])}</p>
      {/if}
      {@render error(badField('total'))}

      {#if foreign}
        <div class="line" transition:slide={moving}>
          <span class="who">1 {currency.code} in {info.currency.code}</span>
          <input inputmode="decimal" autocomplete="off" maxlength="18" placeholder="Rate" aria-label="Exchange rate" value={draft.rate}
            oninput={(event) => (draft = { ...draft, rate: event.currentTarget.value.trim().replace(',', '.') })} />
        </div>
        {@render error(badField('rate'))}
        {#if info.rates[currency.code] && info.rates[currency.code] !== draft.rate}
          <button type="button" class="link" onclick={() => (draft = { ...draft, rate: info.rates[currency.code]! })}>
            Party rate is now {info.rates[currency.code]}. Use it
          </button>
        {:else if inPartyCurrency}<p class="centre">{inPartyCurrency}</p>{/if}
      {/if}

      <input class="title" placeholder="What was it for?" aria-label="What was it for?" maxlength="60" autocomplete="off"
        value={draft.title} oninput={(event) => (draft = { ...draft, title: event.currentTarget.value })} />

      <div class="heading">
        <span>Paid by</span>
        {#if party.members.length > 1}
          <button type="button" onclick={() => (several ? onePayer() : (several = true))}>{several ? 'One person' : 'Several people'}</button>
        {/if}
      </div>
      <MemberStrip members={party.members} me={party.me} label="Paid by" selected={draft.payers.map((payer) => payer.member)} ontoggle={choosePayer} />
      {#if draft.payers.length > 1}
        <div transition:slide={moving}>
          {#each draft.payers as payer (payer.member)}
            <div class="line">
              <Marble name={party.member(payer.member).name} colour={party.member(payer.member).colour} /><span class="who">{nameOf(payer.member)}</span>
              <AmountInput {currency} value={payer.amount} aria-label="Paid by {nameOf(payer.member)}"
                placeholder={money(result.paid.get(payer.member) ?? 0)} onvalue={(text) => (draft = setPaid(draft, payer.member, text))} />
            </div>
            {@render error(badField(`paid:${payer.member}`))}
          {/each}
          {#if unpaid?.code === 'unpaid'}
            <p class="centre" role="alert">{unpaid.amount > 0 ? `${money(unpaid.amount)} still to be paid by someone` : `${money(-unpaid.amount)} more than the total`}</p>
          {/if}
        </div>
      {/if}

      <div class="heading">
        <span>Split{draft.method === 'itemised' ? '' : ` between ${everyone ? 'everyone' : draft.members.length || 'nobody'}${each}`}</span>
        {#if draft.method !== 'itemised'}
          <button type="button" onclick={() => (draft = { ...draft, members: everyone ? [] : ids })}>{everyone ? 'Clear' : 'Everyone'}</button>
        {/if}
      </div>
      <div class="methods" role="group" aria-label="How to split">
        {#each methods as [method, label] (method)}
          <button type="button" aria-pressed={draft.method === method} onclick={() => chooseMethod(method)}>{label}</button>
        {/each}
      </div>

      {#if draft.method !== 'itemised'}
        <MemberStrip members={party.members} me={party.me} label="Split between" selected={draft.members} ontoggle={(id) => (draft = toggleMember(draft, id))} />
      {/if}
      {#if draft.method === 'shares' || draft.method === 'amounts'}
        <div>
          {#each party.members.filter((member) => draft.members.includes(member.id)) as member (member.id)}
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
                  placeholder={entry ? money(entry.amount) : 'The rest'} onvalue={(text) => (draft = setAmount(draft, member.id, text))} />
              {/if}
            </div>
            {#if draft.method === 'amounts'}{@render error(badField(`amount:${member.id}`))}{/if}
          {/each}
        </div>
        {#if unassigned?.code === 'unassigned'}
          <div class="mismatch" role="alert">
            <p class="centre">{unassigned.amount > 0 ? `${money(unassigned.amount)} left to assign` : `${money(-unassigned.amount)} too much`}</p>
            {#if scaled}
              <p class="centre">{draft.members.map((id) => `${nameOf(id)} ${symbol}${scaled.amounts[id]}`).join(', ')}</p>
              <button type="button" class="outline" onclick={() => { draft = scaled; scaling = false; }}>Use these amounts</button>
              <button type="button" class="link" onclick={() => (scaling = false)}>Cancel</button>
            {:else if allTyped}
              <button type="button" class="outline" onclick={() => (draft = matchTotalToAmounts(draft))}>Make the amount {symbol}{sum}</button>
              {#if unassigned.amount > 0 || draft.subtotal !== '0'}
                <button type="button" class="outline" onclick={() => (scaling = true)}>Adjust everyone in proportion</button>
              {/if}
            {/if}
          </div>
        {/if}
      {:else if draft.method === 'itemised'}
        {#each draft.items as item, i (i)}
          <div class="item" transition:slide={moving}>
            <div class="line">
              <input class="name" placeholder="Item" aria-label="Item {i + 1} name" maxlength="60" autocomplete="off" value={item.name}
                oninput={(event) => (draft = setItem(draft, i, { name: event.currentTarget.value }))} />
              <AmountInput {currency} value={item.amount} placeholder="0" aria-label="Item {i + 1} amount" onvalue={(amount) => (draft = setItem(draft, i, { amount }))} />
              <button type="button" class="remove" aria-label="Remove item {i + 1}" onclick={() => (draft = removeItem(draft, i))}>×</button>
            </div>
            <div class="heading small">
              <span class="quiet-text">{itemProblem(i)}</span>
              <button type="button" onclick={() => (draft = setItem(draft, i, {
                sharedBy: item.sharedBy.length === ids.length ? [] : ids.map((member) => item.sharedBy.find((s) => s.member === member) ?? { member, shares: 1 }),
              }))}>{item.sharedBy.length === ids.length ? 'Clear' : 'Everyone'}</button>
            </div>
            <MemberStrip members={party.members} me={party.me} size={34} label="Item {i + 1} shared by"
              selected={item.sharedBy.map((share) => share.member)} ontoggle={(id) => (draft = toggleItemMember(draft, i, id))} />
          </div>
        {/each}
        <button type="button" class="outline" onclick={addItem}>Add item</button>
        {#if result.shares.size}
          <div transition:slide={moving}>
            {#each party.members.filter((member) => result.shares.has(member.id)) as member (member.id)}
              <div class="line"><Marble name={member.name} colour={member.colour} /><span class="who">{nameOf(member.id)}</span><b>{money(result.shares.get(member.id)!)}</b></div>
            {/each}
          </div>
        {/if}
      {/if}

      {#if adjusting}
        <div transition:slide={moving}>
          {@render adjustment('discount', 'Discount')}
          {@render adjustment('tax', 'Tax or service')}
          {#if draft.discount?.text && draft.tax?.text}<p class="quiet-text">The discount comes off before tax.</p>{/if}
        </div>
      {/if}
      {#each result.issues.filter((issue) => issue.code === 'invalid') as issue (issue)}{@render error(issue.code === 'invalid' ? issue.message : '')}{/each}

      <div class="extra">
        <input type="date" required aria-label="Date" value={draft.date}
          onchange={(event) => event.currentTarget.value && (draft = { ...draft, date: event.currentTarget.value })} />
        {#if !adjusting}<button type="button" onclick={() => (adjusting = true)}>Tax or discount</button>{/if}
        {#if !notes}<button type="button" onclick={() => (notes = true)}>Note</button>{/if}
      </div>
      {#if notes}
        <textarea rows="2" maxlength="500" placeholder="Notes" aria-label="Notes" value={draft.notes}
          oninput={(event) => (draft = { ...draft, notes: event.currentTarget.value })}></textarea>
      {/if}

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
        {#if problem}<p class="centre" role="alert">{problem}</p>{/if}
        {#if discarding}
          <p class="centre" role="alert">Discard what you entered?</p>
          <button type="button" class="save" onclick={() => (discarding = false)}>Keep editing</button>
          <button type="button" class="link" onclick={discard}>Discard</button>
        {:else}
          <button class="save" disabled={!result.expense || busy || (before && !changed)}>{before ? 'Save changes' : 'Add expense'}</button>
        {/if}
      </div>
    </form>
  {/if}
</Sheet>

<style>
  form { flex: 1; display: flex; flex-direction: column; gap: 12px; }
  form :global(input), textarea, select { border: 0; background: none; border-radius: 0; }
  form :global(input::placeholder), textarea::placeholder { color: inherit; opacity: 0.6; }
  option { background: var(--ink); color: var(--bg); }
  .amount { display: flex; justify-content: center; align-items: center; font-size: clamp(34px, 13vw, 58px); font-weight: 700; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
  .amount :global(input) { max-width: 80%; padding: 0; height: 1.3em; outline: 0; caret-color: currentColor; }
  .amount output { height: 1.3em; line-height: 1.3; opacity: 0.75; }
  .symbol { position: relative; padding: 0 2px; text-decoration: underline dotted 2px; text-underline-offset: 0.18em; cursor: pointer; white-space: pre; }
  .symbol select { position: absolute; inset: 0; width: 100%; opacity: 0; font-size: 16px; cursor: pointer; }
  .symbol:focus-within { outline: 3px solid #4b63ff; border-radius: 8px; }
  .title { height: 46px; border-bottom: 1.5px solid; font-size: 18px; text-align: center; }
  .centre { text-align: center; }
  .quiet-text { opacity: 0.75; font-size: 15px; }
  .heading { display: flex; justify-content: space-between; gap: 12px; align-items: center; min-height: 44px; margin-bottom: -8px; font-weight: 600; }
  .heading button, .extra button { flex: none; min-height: 44px; font-weight: 600; }
  .small { font-size: 15px; }
  .methods { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1.5px solid; border-radius: 22px; overflow: hidden; }
  .methods button { min-height: 42px; font-size: 15px; font-weight: 600; transition: background-color 0.2s, color 0.2s; }
  .methods [aria-pressed='true'] { background: var(--bg); color: var(--ink); }
  .line { display: flex; align-items: center; gap: 12px; min-height: 52px; }
  .who { flex: 1; overflow-wrap: anywhere; }
  .line :global(input:not(.name)) { width: 112px; flex: none; min-height: 44px; border-bottom: 1.5px solid; text-align: right; font-variant-numeric: tabular-nums; }
  .line .name { flex: 1; min-height: 44px; border-bottom: 1.5px solid; }
  .line select { min-height: 44px; font-weight: 600; }
  .line b { font-weight: 600; font-variant-numeric: tabular-nums; }
  .stepper { display: flex; align-items: center; }
  .stepper button, .remove { width: 44px; height: 44px; flex: none; font-size: 22px; font-weight: 600; }
  .stepper output { min-width: 22px; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; }
  .remove { margin-right: -12px; }
  .item { display: grid; gap: 8px; }
  .mismatch { display: grid; gap: 8px; }
  .outline { min-height: 46px; padding: 0 16px; border: 1.5px solid; border-radius: 23px; font-weight: 600; }
  .extra { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0 12px; }
  .extra input { min-height: 44px; padding: 0; color-scheme: light-dark(dark, light); }
  textarea { width: 100%; padding: 8px 0; border-bottom: 1.5px solid; resize: none; flex: none; }
  .end { margin-top: auto; padding-top: 8px; display: grid; gap: 8px; }
  details { text-align: center; }
  summary { min-height: 32px; cursor: pointer; opacity: 0.75; }
  .save { min-height: 54px; border-radius: 27px; background: var(--bg); color: var(--ink); font-weight: 700; transition: scale 0.3s var(--spring); }
  .save:active:not(:disabled) { scale: 0.96; }
  .difference { display: grid; overflow-wrap: anywhere; }
  .difference b { font-weight: 700; }
</style>
