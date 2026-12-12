<script lang="ts">
  import { amountText, formatMoney, parseAmount } from '../lib/form/amount';
  import { clearsForPayment } from '../lib/money';
  import { failureText } from '../lib/party/api';
  import type { SavedSettlement } from '../lib/party/codec';
  import { today, type Party } from '../lib/party/party.svelte';
  import AmountInput from './AmountInput.svelte';
  import KindSwitch from './KindSwitch.svelte';
  import MemberStrip from './MemberStrip.svelte';
  import Sheet from './Sheet.svelte';

  let { party, opened, tint, instant = false, onswitch, onclose, onsaved }: {
    party: Party;
    /** The payment being corrected, or undefined for a new one. */
    opened: SavedSettlement | undefined;
    tint: string;
    instant?: boolean;
    /** Goes to adding an expense instead. */
    onswitch?: (() => void) | undefined;
    onclose: () => void;
    onsaved: (payment: SavedSettlement, previous: SavedSettlement | undefined) => void;
  } = $props();

  const currency = $derived(party.info.currency);
  // The form must not change if the party refreshes while it is open.
  // svelte-ignore state_referenced_locally
  const start = opened?.payment;
  // svelte-ignore state_referenced_locally
  let from = $state(start ? start.from : party.me);
  let to = $state(start?.to ?? '');
  // svelte-ignore state_referenced_locally
  const startText = start ? amountText(start.amountPaid, party.info.currency) : '';
  let text = $state(startText);
  // svelte-ignore state_referenced_locally
  const startDate = opened?.date ?? today();
  let date = $state(startDate);
  let problem = $state('');
  let busy = $state(false);

  const name = (id: string, begin = false) => (id === party.me ? (begin ? 'You' : 'you') : party.member(id).name);
  const amount = $derived(parseAmount(text, currency));
  const ready = $derived('value' in amount && amount.value > 0 && from !== '' && to !== '' && from !== to);
  const changed = $derived(!opened || from !== start?.from || to !== start.to || text !== startText || date !== startDate);

  /** What the payment is likely to be. Offered as a button, never filled in. */
  const likely = $derived.by(() => {
    if (opened || !from || !to || from === to) return null;
    const planned = party.planned(from, to);
    if (planned) return { amount: planned.amountPaid, why: 'to settle up' };
    const debt = party.debts.find((other) => other.from === from && other.to === to);
    return debt ? { amount: debt.amount, why: `${name(from)} ${from === party.me ? 'owe' : 'owes'} ${name(to)}` } : null;
  });

  function choose(role: 'from' | 'to', id: string) {
    // Choosing the same person on both sides means the other side was wrong.
    if (role === 'from') {
      if (to === id) to = from === id ? '' : from;
      from = id;
    } else {
      if (from === id) from = to === id ? '' : to;
      to = id;
    }
  }

  /** Anything paid beyond what was owed is owed back, which is worth pointing out. */
  const extra = $derived.by(() => {
    if (!ready || !('value' in amount) || !changed) return 0;
    if (!opened && party.planned(from, to)?.amountPaid === amount.value) return 0;
    const debts = party.debtsWithout(opened?.id);
    const direct = debts.find((debt) => debt.from === from && debt.to === to)?.amount ?? 0;
    const cleared = clearsForPayment(debts, from, to, amount.value).find((debt) => debt.from === from && debt.to === to);
    return Math.max(0, (cleared?.amount ?? 0) - direct);
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!ready || !changed || busy || !('value' in amount)) return;
    busy = true;
    problem = '';
    try {
      onsaved(await party.savePayment({ from, to, amount: amount.value, date }, opened), opened);
    } catch (error) {
      problem = failureText(error);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet kinds()}<KindSwitch kind="payment" onswitch={() => onswitch?.()} />{/snippet}

<Sheet title={opened ? 'Edit payment' : 'New payment'} heading={onswitch && kinds} {instant} {tint} {onclose}>
  <form onsubmit={save}>
    <label class="amount">
      <span>{formatMoney(0, currency).replace('0', '')}</span>
      <AmountInput {currency} value={text} placeholder="0" aria-label="Amount" data-focus={opened ? undefined : ''}
        onvalue={(value) => (text = value)} style="width: {Math.max(1, text.length) + 0.5}ch" />
    </label>
    {#if 'error' in amount && text}
      <p role="alert">{amount.error === 'unclear' ? 'This amount could be read two ways. Type it without separators.'
        : amount.error === 'decimals' ? `${currency.code} amounts have ${currency.decimals || 'no'} decimals.` : 'This is not an amount.'}</p>
    {/if}
    <h3>Who paid?</h3>
    <MemberStrip members={party.members} me={party.me} label="Who paid?" selected={[from]} ontoggle={(id) => choose('from', id)} />
    <h3>Who received it?</h3>
    <MemberStrip members={party.members} me={party.me} label="Who received it?" selected={[to]} ontoggle={(id) => choose('to', id)} />
    {#if likely && !text}
      <button type="button" class="likely" onclick={() => (text = amountText(likely.amount, currency))}>
        Use {formatMoney(likely.amount, currency)}, {likely.why}
      </button>
    {/if}
    <input type="date" required aria-label="Date" bind:value={date} />
    <div class="end">
      {#if extra}<p>That is more than was owed, so {name(to)} will owe {name(from)} {formatMoney(extra, currency)}.</p>{/if}
      {#if problem}<p role="alert">{problem}</p>{/if}
      <button class="save" disabled={!ready || !changed || !date || busy}>{opened ? 'Save changes' : 'Add payment'}</button>
    </div>
  </form>
</Sheet>

<style>
  form { flex: 1; display: flex; flex-direction: column; gap: 14px; }
  form :global(input) { border: 0; background: none; }
  form :global(input::placeholder) { color: inherit; opacity: 0.6; }
  .amount { display: flex; justify-content: center; align-items: center; font-size: clamp(34px, 13vw, 58px); font-weight: 700; letter-spacing: -0.03em; }
  .amount :global(input) { max-width: 85%; padding: 0; height: 1.3em; outline: 0; font-variant-numeric: tabular-nums; }
  h3 { margin: 4px 0 -6px; font-size: 16px; font-weight: 600; }
  input[type='date'] { min-height: 44px; padding: 0; align-self: start; color-scheme: light-dark(dark, light); }
  p { text-align: center; }
  .likely { align-self: center; min-height: 44px; padding: 0 18px; border: 1.5px solid; border-radius: 22px; font-size: 15px; font-weight: 600; }
  .end { margin-top: auto; display: grid; gap: 8px; }
  .save { min-height: 54px; border-radius: 27px; background: var(--bg); color: var(--ink); font-weight: 700; }
</style>
