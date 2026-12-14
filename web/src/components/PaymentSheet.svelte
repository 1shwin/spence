<script lang="ts">
  import { amountText, formatMoney } from '../lib/form/amount';
  import { setCurrency } from '../lib/form/draft';
  import { steady } from '../lib/form/steady';
  import { editPayment, evaluatePayment, setPerson, type PaymentDraft } from '../lib/form/payment';
  import { clearsForPayment } from '../lib/money';
  import { ApiError, failureText } from '../lib/party/api';
  import type { SavedSettlement } from '../lib/party/codec';
  import { differencesBetween, paymentFields, shortDay } from '../lib/party/describe';
  import { saveUnfinished } from '../lib/party/device';
  import type { Party } from '../lib/party/party.svelte';
  import Conflict from './Conflict.svelte';
  import DateField from './DateField.svelte';
  import KindSwitch from './KindSwitch.svelte';
  import NoteField from './NoteField.svelte';
  import PeoplePicker from './PeoplePicker.svelte';
  import Sheet from './Sheet.svelte';
  import SumField from './SumField.svelte';

  let { party, start, opened, resumed = false, tint, instant = false, onswitch, onclose, onsaved }: {
    party: Party;
    start: PaymentDraft;
    /** The saved payment being edited, or undefined for a new one. */
    opened: SavedSettlement | undefined;
    /** True if the draft was recovered, so closing must ask even if untouched. */
    resumed?: boolean;
    tint: string;
    instant?: boolean;
    /** Goes to adding an expense instead. Gets the draft if anything was typed. */
    onswitch?: ((draft: PaymentDraft | null) => void) | undefined;
    onclose: () => void;
    onsaved: (payment: SavedSettlement, previous: SavedSettlement | undefined) => void;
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
  let theirs = $state.raw<SavedSettlement | null>(null);
  let problem = $state('');
  let busy = $state(false);

  const info = $derived(party.info);
  const saving = () => busy;
  /** Includes anyone removed from the party who is in this payment. */
  const people = $derived.by(steady(saving, () => {
    const used = initial + JSON.stringify(draft);
    return party.people.filter((person) => party.members.includes(person) || used.includes(`"${person.id}"`));
  }));
  /** Without a connection, what is on the server cannot be changed. */
  const blocked = $derived(before !== undefined && !party.canChange(before.id));
  const foreign = $derived(draft.currency.code !== info.currency.code);
  const result = $derived(evaluatePayment(draft, info.currency));
  const changed = $derived(!before || JSON.stringify(draft) !== JSON.stringify(editPayment(before, info.currency)));
  const unsaved = $derived(recovered || JSON.stringify(draft) !== initial);
  const name = (id: string, begin = false) => (id === party.me ? (begin ? 'You' : 'you') : party.member(id).name);

  /** What the payment is likely to be. Offered as buttons, never filled in. */
  const likely = $derived.by(steady(saving, () => {
    const { from, to } = draft;
    if (before || !from || !to) return [];
    const planned = party.planned(from, to)?.amountPaid;
    const debt = party.debts.find((other) => other.from === from && other.to === to)?.amount;
    return [
      ...(planned ? [{ amount: planned, title: 'To settle up', why: 'The payment suggested in Settle up' }] : []),
      ...(debt && debt !== planned ? [{
        amount: debt, title: `What ${name(from)} ${from === party.me ? 'owe' : 'owes'} ${name(to)}`,
        why: planned ? 'Clears only this debt' : 'Clears only this debt. Settle up does not need it',
      }] : []),
    ];
  }));

  /** Anything paid beyond what was owed is owed back, which is worth pointing out. */
  const extra = $derived.by(steady(saving, () => {
    const payment = result.payment;
    if (!payment || !changed) return 0;
    const { from, to, amount } = payment;
    if (!before && !foreign && party.planned(from, to)?.amountPaid === amount) return 0;
    const debts = party.debtsWithout(before?.id);
    const direct = debts.find((debt) => debt.from === from && debt.to === to)?.amount ?? 0;
    const cleared = clearsForPayment(debts, from, to, amount).find((debt) => debt.from === from && debt.to === to);
    return Math.max(0, (cleared?.amount ?? 0) - direct);
  }));
  const repeated = $derived.by(steady(saving, () =>
    !before && result.payment !== null && party.settlements.some(({ date, payment }) =>
      date === draft.date && payment?.from === draft.from && payment.to === draft.to && payment.amountPaid === result.amount),
  ));

  /** What to do before this can be saved, shown on the button itself. */
  const missing = $derived(
    result.payment ? ''
      : result.amountError || result.rateError ? 'Check the amount'
      : !draft.amount.trim() || result.amount === 0 ? 'Enter an amount'
      : foreign && !draft.rate ? 'Enter an exchange rate'
      : !draft.from ? 'Choose who paid'
      : !draft.to ? 'Choose who was paid' : 'Check the amount',
  );

  // Keep what was typed in case the app closes before it is saved.
  $effect(() => {
    if (unsaved) saveUnfinished(party.id, { kind: 'payment', draft, opened: before ?? null });
  });

  async function save(event?: SubmitEvent) {
    event?.preventDefault();
    const payment = result.payment;
    if (!payment || !changed || busy) return;
    busy = true;
    problem = '';
    try {
      const saved = await party.savePayment(payment, before);
      saveUnfinished(party.id, 'payment');
      if (foreign) party.rememberRate(draft.currency.code, draft.rate);
      onsaved(saved, before);
    } catch (error) {
      if (error instanceof ApiError && error.failure === 'conflict') {
        theirs = party.settlements.find((other) => other.id === payment.id) ?? null;
        problem = theirs ? '' : 'Someone deleted this payment while you were editing it.';
      } else {
        problem = failureText(error);
      }
    } finally {
      busy = false;
    }
  }

  const describe = (payment: PaymentDraft) => paymentFields(payment, (id) => name(id, true));

  function discard() {
    if (unsaved) saveUnfinished(party.id, 'payment');
    onclose();
  }
</script>

{#snippet kinds()}<KindSwitch kind="payment" arriving={swapped} onswitch={() => onswitch?.(unsaved ? draft : null)} />{/snippet}

<Sheet title={before ? 'Edit payment' : 'New payment'} heading={onswitch && kinds} {unsaved} {instant} {tint} onclose={discard}>
  {#if theirs}
    <Conflict what="payment" differences={differencesBetween(describe(draft), describe(editPayment(theirs, info.currency)))}
      onmine={() => { before = theirs!; theirs = null; save(); }} ontheirs={discard} />
  {:else}
    <form class="entry" class:arriving={swapped} onsubmit={save} novalidate>
      <SumField {info} currency={draft.currency} rate={draft.rate} value={draft.amount} converted={result.amount}
        amountError={result.amountError} rateError={result.rateError} autofocus={!before}
        onvalue={(amount) => (draft = { ...draft, amount })}
        oncurrency={(currency, rate) => (draft = setCurrency(draft, currency, rate))}
        onrate={(rate) => (draft = { ...draft, rate })} />

      <div class="heading">
        <span>Date</span>
        <DateField required label="Date" value={draft.date} text={shortDay(draft.date)} onpick={(date) => (draft = { ...draft, date })} />
      </div>

      <div class="heading"><span>Paid by</span></div>
      <PeoplePicker folding members={people} me={party.me} label="Paid by" selected={[draft.from]} ontoggle={(id) => (draft = setPerson(draft, 'from', id))} />
      <div class="heading"><span>Paid to</span></div>
      <PeoplePicker folding members={people} me={party.me} label="Paid to" selected={[draft.to]} ontoggle={(id) => (draft = setPerson(draft, 'to', id))} />
      {#if likely.length && (foreign || !draft.amount)}
        <div class="likely">
          {#each likely as { amount, title, why } (title)}
            <!-- In another currency these only say what is owed. -->
            <button type="button" disabled={foreign} onclick={() => (draft = { ...draft, amount: amountText(amount, info.currency) })}>
              <span>{title}<small>{why}</small></span><b>{formatMoney(amount, info.currency)}</b>
            </button>
          {/each}
        </div>
      {/if}

      <NoteField notes={draft.notes} onnotes={(notes) => (draft = { ...draft, notes })} />

      <div class="end">
        {#if repeated}<p class="centre">There is already a payment like this one on this day.</p>{/if}
        {#if extra}<p class="centre">That is more than was owed, so {name(draft.to)} will owe {name(draft.from)} {formatMoney(extra, info.currency)}.</p>{/if}
        {#if blocked}<p class="centre">No connection. What you typed is kept, so you can save it later.</p>
        {:else if party.offline}<p class="centre">No connection. This is kept on your device and sent later.</p>{/if}
        {#if problem}<p class="centre" role="alert">{problem}</p>{/if}
      </div>
      <div class="dock" aria-live="polite">
        <button class="save" disabled={blocked || !result.payment || !changed || busy}>{missing || (before ? 'Save changes' : 'Add payment')}</button>
      </div>
    </form>
  {/if}
</Sheet>

<style>
  .likely { display: grid; gap: 8px; }
  .likely button {
    min-height: 60px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 18px;
    border-radius: var(--box); background: var(--fill); text-align: left; font-weight: 600; line-height: 1.3;
  }
  .likely button:disabled { opacity: 1; }
  .likely b { flex: none; font-variant-numeric: tabular-nums; }
  small { display: block; color: var(--dim); font-size: 14px; font-weight: 400; }
</style>
