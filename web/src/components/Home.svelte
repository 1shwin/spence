<script lang="ts">
  import { ApiError } from '../lib/party/api';
  import { currencies, currencyName, likelyCurrency } from '../lib/party/currencies';
  import { expiryOf, knownParties, readLink } from '../lib/party/device';
  import { Party } from '../lib/party/party.svelte';
  import { dayName } from '../lib/party/describe';
  import { formatMoney } from '../lib/form/amount';
  import Import from './Import.svelte';
  import Privacy from './Privacy.svelte';
  import { InsecureError } from '../lib/party/vault';

  let { onopen }: { onopen: (party: { id: string; secret: string }) => void } = $props();

  const known = knownParties();
  let creating = $state(!known.length);
  let name = $state('');
  let myName = $state('');
  let code = $state(likelyCurrency(navigator.language));
  let busy = $state(false);
  let problem = $state('');

  let link = $state('');
  let linkProblem = $state('');
  function openLink(event: SubmitEvent) {
    event.preventDefault();
    const found = readLink(link);
    if (!found) linkProblem = 'This is not a complete party link.';
    else if (found.host && found.host !== location.host) linkProblem = `This link belongs to ${found.host}. Open it there.`;
    else onopen(found);
  }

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

<main class="page arrive">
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
      <p class="dim note">You will get a link to share. It is the only key to the party, so if everyone loses it, nobody can get the party back, not even whoever runs this server.</p>
      {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
      <button class="primary" disabled={busy || !name.trim() || !myName.trim()}>Create party</button>
      {#if known.length}<button type="button" class="link" onclick={() => (creating = false)}>Cancel</button>{/if}
    </form>
  {:else}
    <nav>
      {#each known as party (party.id)}
        {@const expiry = expiryOf(party)}
        <button onclick={() => onopen(party)}>
          {party.name}
          {#if party.balance && party.opened}
            {@const { amount, currency } = party.balance}
            <small>{amount ? `You ${amount > 0 ? 'are owed' : 'owe'} ${formatMoney(Math.abs(amount), currency)}` : 'You are settled'}, as of {dayName(party.opened).replace('Today', 'today')}</small>
          {/if}
          {#if expiry}<small>{expiry.passed ? 'May have been deleted, as it was not used for a long time.' : `May be deleted on ${dayName(expiry.date)}. Open it to keep it.`}</small>{/if}
        </button>
      {/each}
    </nav>
    <button class="primary" onclick={() => (creating = true)}>New party</button>
  {/if}
  <form class="open" onsubmit={openLink}>
    <label class="field">Have a link already?
      <input bind:value={link} placeholder="Paste it here" autocomplete="off" autocapitalize="off" spellcheck="false" oninput={() => (linkProblem = '')} />
    </label>
    {#if linkProblem}<p class="bad" role="alert">{linkProblem}</p>{/if}
    {#if link.trim()}<button class="primary">Open party</button>{/if}
  </form>
  <Import {onopen} />
  <Privacy />
</main>

<style>
  main { --from-y: 12px; }
  form, nav { display: grid; gap: 18px; }
  nav { gap: 8px; }
  small { display: block; color: var(--dim); font-size: 14px; font-weight: 400; }
  .note { font-size: 15px; }
  .open { margin-top: 20px; gap: 12px; }
  nav button {
    min-height: 60px; padding: 12px 18px; border-radius: var(--box); background: var(--fill);
    font-size: 18px; font-weight: 600; text-align: left; overflow-wrap: anywhere;
  }
</style>
