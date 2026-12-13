<script lang="ts">
  import { amountProblem, formatMoney, symbolOf, type AmountError } from '../lib/form/amount';
  import type { Currency } from '../lib/money';
  import { currencies, currencyName } from '../lib/party/currencies';
  import type { PartyInfo } from '../lib/party/codec';
  import AmountInput from './AmountInput.svelte';

  /** The large amount at the top of an expense or payment, with its currency and rate. */
  let { info, currency, rate, value, total, converted, amountError, rateError, autofocus, onvalue, oncurrency, onrate }: {
    info: PartyInfo;
    currency: Currency;
    rate: string;
    value: string;
    /** Shown in place of the field when the amount is calculated. */
    total?: string | undefined;
    /** The amount in the party's currency, once known. */
    converted: number | null;
    amountError: AmountError | null;
    rateError: AmountError | null;
    autofocus: boolean;
    onvalue: (text: string) => void;
    oncurrency: (currency: Currency, rate: string | undefined) => void;
    onrate: (rate: string) => void;
  } = $props();

  const foreign = $derived(currency.code !== info.currency.code);
  const partyRate = $derived(info.rates[currency.code]);

  function choose(code: string) {
    const choice = currencies.find((option) => option.code === code);
    if (choice) oncurrency(choice, info.rates[code]);
  }
</script>

<div class="amount">
  <label class="symbol">
    {symbolOf(currency)}<select aria-label="Currency" value={currency.code} onchange={(event) => choose(event.currentTarget.value)}>
      {#each currencies as option (option.code)}<option value={option.code}>{option.code}, {currencyName(option.code)}</option>{/each}
    </select>
  </label>
  {#if total !== undefined}
    <output aria-label="Total">{total}</output>
  {:else}
    <AmountInput {currency} {value} symbol={false} placeholder="0" aria-label="Amount" data-focus={autofocus ? '' : undefined} {onvalue} />
  {/if}
</div>
{#if amountError}<p class="centre" role="alert">{amountProblem(amountError, currency)}</p>{/if}

{#if foreign}
  <label class="rate">
    <span>1 {currency.code} in {info.currency.code}</span>
    <input inputmode="decimal" autocomplete="off" maxlength="18" placeholder="Rate" aria-label="Exchange rate" value={rate}
      oninput={(event) => onrate(event.currentTarget.value.trim().replace(',', '.'))} />
  </label>
  {#if rateError}<p class="centre" role="alert">This is not a rate.</p>{/if}
  {#if partyRate && partyRate !== rate}
    <button type="button" class="chip" onclick={() => onrate(partyRate)}>Party rate is now {partyRate}. Use it</button>
  {:else if converted !== null}<p class="centre">{formatMoney(converted, info.currency)}</p>{/if}
{/if}

<style>
  .amount { display: flex; justify-content: center; align-items: center; font-size: clamp(34px, 13vw, 58px); font-weight: 700; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
  .amount :global(.money) { outline: 0; }
  .amount :global(input) { height: 1.3em; caret-color: currentColor; }
  output { height: 1.3em; line-height: 1.3; opacity: 0.75; }
  .symbol { position: relative; flex: none; padding: 0 2px; text-decoration: underline dotted 2px; text-underline-offset: 0.18em; cursor: pointer; white-space: pre; }
  select { position: absolute; inset: 0; width: 100%; opacity: 0; font-size: 16px; cursor: pointer; }
  option { background: var(--ink); color: var(--bg); }
  .symbol:focus-within { outline: 3px solid #4b63ff; border-radius: 8px; }
  .rate { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; }
  .rate input { width: 112px; min-height: 44px; border-bottom: 1.5px solid; text-align: right; font-variant-numeric: tabular-nums; }
  .chip { align-self: center; }
</style>
