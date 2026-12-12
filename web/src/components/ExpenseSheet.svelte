<script lang="ts">
  import { formatMoney, parseAmount, tidyTyping } from '../lib/form/amount';
  import {
    editDraft, evaluate, setPayer, setSubtotal, toggleMember, type Draft, type SavedExpense,
  } from '../lib/form/draft';
  import { ApiError, failureText } from '../lib/party/api';
  import type { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';
  import Sheet from './Sheet.svelte';

  let { party, start, opened, tint, onclose, onsaved }: {
    party: Party;
    start: Draft;
    /** The saved expense being edited, or undefined for a new one. */
    opened: SavedExpense | undefined;
    tint: string;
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
  // svelte-ignore state_referenced_locally
  let more = $state(Boolean(start.notes));

  const currency = $derived(draft.currency);
  const result = $derived(evaluate(draft, party.info.currency));
  const changed = $derived(JSON.stringify(result.expense) !== JSON.stringify(before ?? null));
  const everyone = $derived(draft.members.length === party.members.length);
  const symbol = $derived(formatMoney(0, currency).replace('0', ''));
  const badAmount = $derived(result.issues.find((issue) => issue.code === 'bad-amount'));
  const repeated = $derived(
    !before && result.expense && result.expense.title !== '' &&
      party.expenses.some((other) =>
        other.date === draft.date && other.title.toLowerCase() === result.expense!.title.toLowerCase() &&
        evaluate(editDraft(other), party.info.currency).bill?.total === result.bill?.total),
  );
  const each = $derived.by(() => {
    const shares = [...result.shares.values()];
    if (!shares.length) return '';
    const low = Math.min(...shares);
    return (low === Math.max(...shares) ? '' : 'about ') + formatMoney(low, currency) + ' each';
  });
  /** How the edit changes your share, so that a slip is easy to notice. */
  const effect = $derived.by(() => {
    if (!before || !result.expense || !changed) return '';
    const share = (expense: SavedExpense) =>
      evaluate(editDraft(expense), party.info.currency).shares.get(party.me) ?? 0;
    const [old, now] = [share(before), share(result.expense)];
    return old === now ? '' : `Your share goes from ${formatMoney(old, currency)} to ${formatMoney(now, currency)}.`;
  });

  function typeTotal(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget;
    const { inputType, data } = event as unknown as InputEvent;
    // Leave pasted text alone: its separators decide what it means.
    if (inputType === 'insertText' || inputType?.startsWith('deleteContent')) {
      const tidy = tidyTyping(input.value, data, input.selectionStart ?? input.value.length, currency);
      input.value = tidy.text;
      input.setSelectionRange(tidy.caret, tidy.caret);
    }
    draft = setSubtotal(draft, input.value);
  }

  async function save(event?: SubmitEvent) {
    event?.preventDefault();
    const expense = result.expense;
    if (!expense || busy || (before && !changed)) return;
    busy = true;
    problem = '';
    try {
      await party.saveExpense(expense, before);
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

  const nameOf = (id: string) => (id === party.me ? 'You' : party.member(id).name);

  function describe(expense: SavedExpense): Record<string, string> {
    const view = evaluate(editDraft(expense), party.info.currency);
    return {
      Title: expense.title || 'None',
      Amount: formatMoney(view.bill?.total ?? 0, expense.currency),
      'Paid by': expense.payers.map((payer) => nameOf(payer.member)).join(', '),
      'Split between': [...view.shares.keys()].map(nameOf).sort().join(', '),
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
    const touched = before ? changed : draft !== start && (draft.subtotal || draft.title);
    if (touched && !discarding) discarding = true;
    else onclose();
  }
</script>

<Sheet title={before ? 'Edit expense' : 'New expense'} {tint} onclose={close}>
  {#if theirs}
    <p>Someone changed this expense while you were editing it. Nothing has been saved yet.</p>
    {#each differences as [label, mine, other] (label)}
      <div class="difference"><b>{label}</b><span>Yours: {mine}</span><span>Theirs: {other}</span></div>
    {/each}
    <button class="save" onclick={() => { before = theirs!; theirs = null; save(); }}>Save my version</button>
    <button class="link" onclick={onclose}>Keep theirs</button>
  {:else}
    <form onsubmit={save}>
      <label class="amount">
        <span>{symbol}</span>
        <input
          inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount" maxlength="18"
          value={draft.subtotal} oninput={typeTotal} data-focus={before ? undefined : ''}
          style:width="{Math.max(1, draft.subtotal.length) + 0.5}ch"
        />
      </label>
      {#if badAmount?.code === 'bad-amount'}
        <p class="centre" role="alert">
          {badAmount.reason === 'decimals'
            ? `${currency.code} amounts have ${currency.decimals || 'no'} decimals.`
            : badAmount.reason === 'unclear' ? 'This amount could be read two ways. Type it without separators.'
            : 'This is not an amount.'}
        </p>
      {/if}
      <input class="title" placeholder="What was it for?" aria-label="What was it for?" maxlength="60" autocomplete="off"
        value={draft.title} oninput={(event) => (draft = { ...draft, title: event.currentTarget.value })} />

      <div class="heading" id="paid-by">Paid by</div>
      <div class="people" role="group" aria-labelledby="paid-by">
        {#each party.members as member (member.id)}
          <button type="button" aria-pressed={draft.payers.some((payer) => payer.member === member.id)}
            onclick={() => (draft = setPayer(draft, member.id))}>
            <span><Marble {...member} size={46} /></span>{nameOf(member.id)}
          </button>
        {/each}
      </div>

      <div class="heading">
        <span id="split">Split between {everyone ? 'everyone' : draft.members.length || 'nobody'}{each && `, ${each}`}</span>
        <button type="button" onclick={() =>
          (draft = { ...draft, members: everyone ? [] : party.members.map((member) => member.id) })}>
          {everyone ? 'Clear' : 'Everyone'}
        </button>
      </div>
      <div class="people" role="group" aria-labelledby="split">
        {#each party.members as member (member.id)}
          <button type="button" aria-pressed={draft.members.includes(member.id)}
            onclick={() => (draft = toggleMember(draft, member.id))}>
            <span><Marble {...member} size={46} /></span>{nameOf(member.id)}
          </button>
        {/each}
      </div>

      <div class="extra">
        <input type="date" required aria-label="Date" value={draft.date}
          onchange={(event) => event.currentTarget.value && (draft = { ...draft, date: event.currentTarget.value })} />
        {#if !more}<button type="button" onclick={() => (more = true)}>Add a note</button>{/if}
      </div>
      {#if more}
        <textarea rows="2" maxlength="500" placeholder="Notes" aria-label="Notes" value={draft.notes}
          oninput={(event) => (draft = { ...draft, notes: event.currentTarget.value })}></textarea>
      {/if}

      <div class="end">
        {#if repeated}<p class="centre">There is already an expense like this one today.</p>{/if}
        {#if effect}<p class="centre">{effect}</p>{/if}
        {#if problem}<p class="centre" role="alert">{problem}</p>{/if}
        {#if discarding}
          <p class="centre" role="alert">Discard what you entered?</p>
          <button type="button" class="save" onclick={() => (discarding = false)}>Keep editing</button>
          <button type="button" class="link" onclick={onclose}>Discard</button>
        {:else}
          <button class="save" disabled={!result.expense || busy || (before && !changed)}>
            {before ? 'Save changes' : 'Add expense'}
          </button>
        {/if}
      </div>
    </form>
  {/if}
</Sheet>

<style>
  form { flex: 1; display: flex; flex-direction: column; gap: 12px; }
  input, textarea { border: 0; background: none; border-radius: 0; }
  input::placeholder, textarea::placeholder { color: inherit; opacity: 0.6; }
  .amount { display: flex; justify-content: center; align-items: center; font-size: clamp(34px, 13vw, 58px); font-weight: 700; letter-spacing: -0.03em; }
  .amount input { max-width: 85%; padding: 0; height: 1.3em; font-variant-numeric: tabular-nums; outline: 0; caret-color: currentColor; }
  .title { height: 46px; border-bottom: 1.5px solid; font-size: 18px; text-align: center; }
  .centre { text-align: center; }
  .heading { display: flex; justify-content: space-between; gap: 12px; align-items: center; min-height: 32px; font-weight: 600; }
  .heading button, .extra button { min-height: 44px; font-weight: 600; }
  .people { display: flex; gap: 6px; flex: none; margin: -8px -20px 0; padding: 4px 20px; overflow-x: auto; scrollbar-width: none; }
  .people button { flex: 0 0 62px; display: grid; justify-items: center; align-content: start; gap: 4px; font-size: 14px; line-height: 1.2; overflow-wrap: anywhere; }
  .people button > span { transition: scale 0.4s var(--spring), opacity 0.2s; }
  .people [aria-pressed='false'] > span { scale: 0.5; opacity: 0.5; }
  .extra { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .extra input { min-height: 44px; padding: 0; color-scheme: light-dark(dark, light); }
  textarea { width: 100%; padding: 8px 0; border-bottom: 1.5px solid; resize: none; flex: none; }
  .end { margin-top: auto; display: grid; gap: 8px; }
  .save { min-height: 54px; border-radius: 27px; background: var(--bg); color: var(--ink); font-weight: 700; transition: scale 0.3s var(--spring); }
  .save:active:not(:disabled) { scale: 0.96; }
  .difference { display: grid; overflow-wrap: anywhere; }
  .difference b { font-weight: 700; }
</style>
