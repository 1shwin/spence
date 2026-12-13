<script lang="ts">
  import { formatMoney, validRate } from '../lib/form/amount';
  import { paidText } from '../lib/party/describe';
  import { calculateBill, type RoundingMode } from '../lib/money';
  import { failureText } from '../lib/party/api';
  import type { Entry } from '../lib/party/codec';
  import { currencies, currencyName } from '../lib/party/currencies';
  import type { Party } from '../lib/party/party.svelte';
  import Sheet from './Sheet.svelte';

  let { party, onclose, onleave }: { party: Party; onclose: () => void; onleave: () => void } = $props();

  const roundings: [RoundingMode, string, string][] = [
    ['off', 'Exact', 'Everything is settled to the last decimal.'],
    ['suggested-payments', 'Round payments', 'Only suggested payments become whole amounts. The small difference counts as settled.'],
    ['per-expense', 'Round each share', 'Everyone’s share of an expense becomes a whole amount. The small difference counts as settled.'],
  ];
  const periods = [[30, '30 days'], [90, '3 months'], [180, '6 months'], [365, '1 year'], [730, '2 years']] as const;

  // svelte-ignore state_referenced_locally
  let name = $state(party.info.name);
  let message = $state('');
  let leaving = $state(false);
  /** Rates being typed, by currency. */
  let rates = $state<Record<string, string>>({});
  let adding = $state('');

  const codes = $derived([...new Set([...Object.keys(party.info.rates), ...(adding ? [adding] : [])])]);
  const unsaved = $derived(
    name !== party.info.name || Object.entries(rates).some(([code, rate]) => rate && rate !== party.info.rates[code]),
  );

  async function attempt(action: () => Promise<unknown>, done = 'Saved.') {
    message = '';
    try {
      await action();
      message = done;
    } catch (error) {
      message = failureText(error);
    }
  }

  async function saveRate(code: string) {
    await attempt(() => party.setRate(code, rates[code]!), 'Saved. Expenses already added keep their own rate.');
    if (party.info.rates[code] === rates[code]) {
      delete rates[code];
      if (adding === code) adding = '';
    }
  }

  const person = (id: string) => (id === party.me ? 'you' : party.member(id).name);
  function describe(entry: Entry): { id: string; text: string } {
    if (entry.type === 'expense') {
      const { expense } = entry;
      return { id: expense.id, text: `${expense.title || 'Expense'}, ${formatMoney(calculateBill(expense).total, expense.currency)}` };
    }
    const { id, payment } = entry.settlement;
    return {
      id,
      text: payment
        ? `Payment from ${person(payment.from)} to ${person(payment.to)}, ${paidText(entry.settlement, party.info.currency)}`
        : 'Debts cancelled out',
    };
  }
</script>

<Sheet title="Party settings" from="top" tint="var(--fill)" {unsaved} {onclose}>
  <p class="message" role="status">{message}</p>

  <form onsubmit={(event) => { event.preventDefault(); name = name.trim(); attempt(() => party.saveSettings({ name })); }}>
    <h3><label for="party-name">Name</label></h3>
    <div class="line">
      <input id="party-name" bind:value={name} maxlength="40" autocomplete="off" />
      {#if name.trim() && name.trim() !== party.info.name}<button class="chip">Save</button>{/if}
    </div>
  </form>

  <section>
    <h3>Rounding</h3>
    {#each roundings as [mode, label, detail] (mode)}
      <label class="choice">
        <input type="radio" name="rounding" checked={party.info.rounding === mode}
          onchange={() => attempt(() => party.saveSettings({ rounding: mode }))} />
        <span><b>{label}</b><br />{detail}</span>
      </label>
    {/each}
    <p class="soft">This also applies to expenses already added.</p>
  </section>

  <section>
    <h3>Currencies</h3>
    {#if party.hasEntries}
      <p>Everything is settled in {currencyName(party.info.currency.code)}. This cannot change once there are expenses.</p>
    {:else}
      <div class="line">
        <label for="party-currency">Settle in</label>
        <select id="party-currency" value={party.info.currency.code}
          onchange={(event) => {
            const currency = currencies.find((option) => option.code === event.currentTarget.value);
            // Rates are relative to the old currency, so they no longer apply.
            if (currency) attempt(() => party.saveSettings({ currency, rates: {} }));
          }}>
          {#each currencies as option (option.code)}<option value={option.code}>{option.code}, {currencyName(option.code)}</option>{/each}
        </select>
      </div>
    {/if}
    {#each codes as code (code)}
      {@const text = rates[code] ?? party.info.rates[code] ?? ''}
      <form class="line" onsubmit={(event) => { event.preventDefault(); if (validRate(text)) saveRate(code); }}>
        <label for="rate-{code}">1 {code} in {party.info.currency.code}</label>
        <input id="rate-{code}" class="rate" inputmode="decimal" autocomplete="off" maxlength="18" value={text}
          oninput={(event) => (rates[code] = event.currentTarget.value.trim().replace(',', '.'))} />
        {#if text !== (party.info.rates[code] ?? '')}<button class="chip" disabled={!validRate(text)}>Save</button>{/if}
      </form>
    {/each}
    <select class="add" aria-label="Add a currency" value="" onchange={(event) => { adding = event.currentTarget.value; event.currentTarget.value = ''; }}>
      <option value="">Add a currency</option>
      {#each currencies.filter((option) => option.code !== party.info.currency.code && !codes.includes(option.code)) as option (option.code)}
        <option value={option.code}>{option.code}, {currencyName(option.code)}</option>
      {/each}
    </select>
  </section>

  <section>
    <h3>Keep this party for</h3>
    <div class="line">
      <select aria-label="Keep this party for" value={party.retentionDays}
        onchange={(event) => attempt(() => party.saveSettings({}, Number(event.currentTarget.value)))}>
        {#if !periods.some(([days]) => days === party.retentionDays)}<option value={party.retentionDays}>{party.retentionDays} days</option>{/if}
        {#each periods as [days, label] (days)}<option value={days}>{label}</option>{/each}
      </select>
      <span>after it was last opened</span>
    </div>
    <p class="soft">After that, everything in it is erased for good.</p>
  </section>

  {#if party.deleted.length}
    <section>
      <h3>Recently deleted</h3>
      {#each party.deleted.map(describe) as { id, text } (id)}
        <div class="line"><span>{text}</span><button class="chip" onclick={() => attempt(() => party.setDeleted(id, false), 'Restored.')}>Restore</button></div>
      {/each}
      <p class="soft">These are erased 30 days after they were deleted.</p>
    </section>
  {/if}

  <section>
    <h3>This device</h3>
    {#if leaving}
      <p>This signs you out here and removes the link from this device. Keep a copy if you want to come back.</p>
      <button class="chip" onclick={() => attempt(async () => { await party.leaveDevice(); onleave(); }, '')}>Yes, forget it</button>
    {:else}
      <button class="chip" onclick={() => (leaving = true)}>Forget this party</button>
    {/if}
  </section>
</Sheet>

<style>
  section { display: grid; gap: 8px; }
  h3 { margin: 12px 0 0; font-size: 18px; }
  .message { position: sticky; top: 0; z-index: 1; min-height: 24px; background: var(--ink); }
  .line { display: flex; align-items: center; gap: 12px; min-height: 50px; }
  .line > span, .line > label { flex: 1; overflow-wrap: anywhere; }
  input:not([type='radio']), select { min-height: 44px; border: 0; border-bottom: 1.5px solid; border-radius: 0; background: none; }
  input:not([type='radio']):not(.rate) { flex: 1; }
  .rate { width: 110px; text-align: right; }
  option { background: var(--ink); color: var(--bg); }
  select { max-width: 100%; }
  .add { width: 100%; font-weight: 600; }
  .choice { display: flex; gap: 14px; padding: 8px 0; cursor: pointer; }
  .choice input { flex: none; width: 22px; height: 22px; margin: 2px 0 0; accent-color: var(--bg); }
  .soft { opacity: 0.75; font-size: 15px; }
  section > .chip { justify-self: start; }
</style>
