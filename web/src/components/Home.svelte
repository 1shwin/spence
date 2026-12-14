<script lang="ts">
  import { ApiError } from '../lib/party/api';
  import { currencies, currencyName, likelyCurrency } from '../lib/party/currencies';
  import { knownParties } from '../lib/party/device';
  import { Party } from '../lib/party/party.svelte';
  import { InsecureError } from '../lib/party/vault';

  let { onopen }: { onopen: (party: { id: string; secret: string }) => void } = $props();

  const known = knownParties();
  let creating = $state(!known.length);
  let name = $state('');
  let myName = $state('');
  let code = $state(likelyCurrency(navigator.language));
  let busy = $state(false);
  let problem = $state('');

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    problem = '';
    try {
      const currency = currencies.find((option) => option.code === code)!;
      const info = { name: name.trim(), currency, rates: {}, rounding: 'off' as const };
      onopen(await Party.create(info, myName.trim()));
    } catch (error) {
      const failure = error instanceof ApiError ? error.failure : 'other';
      problem =
        error instanceof InsecureError ? 'Spence encrypts everything, which browsers only allow over HTTPS. Open this page with https:// instead.'
        : failure === 'offline' ? 'You seem to be offline. Try again when you are connected.'
        : failure === 'rate_limited' ? 'Too many new parties from this network. Try again in an hour.'
        : 'Something went wrong. Please try again.';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Spence</title></svelte:head>

<main class="page">
  <h1>Spence</h1>
  {#if creating}
    <p class="dim">Split expenses with a group. No account needed, just a link.</p>
    <form onsubmit={create}>
      <label class="field">What is it for?
        <input bind:value={name} required maxlength="40" placeholder="Goa weekend" autocomplete="off" />
      </label>
      <label class="field">Your name
        <input bind:value={myName} required maxlength="30" autocomplete="given-name" />
      </label>
      <label class="field">Currency
        <select bind:value={code}>
          {#each currencies as option (option.code)}
            <option value={option.code}>{option.code}, {currencyName(option.code)}</option>
          {/each}
        </select>
      </label>
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      <button class="primary" disabled={busy || !name.trim() || !myName.trim()}>Create party</button>
      {#if known.length}<button type="button" class="link" onclick={() => (creating = false)}>Cancel</button>{/if}
    </form>
  {:else}
    <nav>
      {#each known as party (party.id)}
        <button onclick={() => onopen(party)}>{party.name}</button>
      {/each}
    </nav>
    <button class="primary" onclick={() => (creating = true)}>New party</button>
  {/if}
</main>

<style>
  form, nav { display: grid; gap: 18px; }
  nav { gap: 8px; }
  nav button {
    min-height: 60px; padding: 12px 18px; border-radius: 18px; background: var(--fill);
    font-size: 18px; font-weight: 600; text-align: left; overflow-wrap: anywhere;
  }
</style>
