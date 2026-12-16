<script lang="ts">
  import { scale } from 'svelte/transition';
  import { speed } from '../lib/motion';
  import { ApiError } from '../lib/party/api';
  import { currencies, currencyName, likelyCurrency } from '../lib/party/currencies';
  import { expiryOf, knownParties, loadWaiting, readLink, type KnownParty } from '../lib/party/device';
  import { Party } from '../lib/party/party.svelte';
  import { dayInText, dayName } from '../lib/party/describe';
  import { formatMoney } from '../lib/form/amount';
  import Demo from './Demo.svelte';
  import Icon from './Icon.svelte';
  import Import from './Import.svelte';
  import Install from './Install.svelte';
  import Logo from './Logo.svelte';
  import Marble from './Marble.svelte';
  import Privacy from './Privacy.svelte';
  import Scene from './Scene.svelte';
  import { InsecureError } from '../lib/party/vault';

  let { onopen: show }: { onopen: (party: { id: string; secret: string }) => void } = $props();

  const known = knownParties();

  /** The forms have their own entry in the history, so that the back button closes them. */
  type View = 'home' | 'new' | 'join';
  const current = (): View => history.state?.view ?? 'home';
  let view = $state(current());
  function go(next: View) {
    history.pushState({ view: next }, '');
    view = next;
  }
  function onopen(party: { id: string; secret: string }) {
    // Going back from the party should not return to a form that is done with.
    history.replaceState(null, '');
    show(party);
  }

  function balanceText({ balance, opened }: KnownParty): string {
    if (!balance || !opened) return '';
    const { amount, currency } = balance;
    const text = amount ? `You ${amount > 0 ? 'are owed' : 'owe'} ${formatMoney(Math.abs(amount), currency)}` : 'You are settled';
    const day = dayInText(opened);
    return day === 'today' ? text : `${text}, as of ${day}`;
  }
  let name = $state('');
  let myName = $state('');
  let code = $state(likelyCurrency(navigator.language));
  let busy = $state(false);
  let problem = $state('');

  let link = $state('');
  let linkProblem = $state('');
  async function paste() {
    try {
      link = await navigator.clipboard.readText();
      linkProblem = '';
    } catch {
      linkProblem = 'This browser does not allow that. Press and hold the box to paste.';
    }
  }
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

<svelte:window onpopstate={() => (view = current())} />

{#key view}
<main class="page arrive" class:form={view !== 'home'} class:landing={view === 'home' && !known.length}>
  {#if view === 'home'}
    <div class="title">
      <h1><Logo />Spence</h1>
      {#if !known.length}<p class="dim">Split expenses with a group. No account needed, just a link.</p>{/if}
    </div>
    <div class="start">
      <button class="primary" onclick={() => go('new')}>New party</button>
      <button class="primary second" onclick={() => go('join')}>Join a party</button>
    </div>
    {#if !known.length}
      <div class="demo"><Demo /></div>
      <ul class="points">
        <li><Icon name="link" size={22} /><span><b>No account</b><small>Send a link, and everyone is in.</small></span></li>
        <li><Icon name="lock" size={22} /><span><b>Private</b><small>Names and amounts are encrypted on your device.</small></span></li>
        <li><Icon name="offline" size={22} /><span><b>Works offline</b><small>Add things without signal. They are sent later.</small></span></li>
      </ul>
    {/if}
    {#if known.length}
      <section>
        <h2>Your parties</h2>
        <nav>
          {#each known as party (party.id)}
            {@const expiry = expiryOf(party)}
            {@const waiting = loadWaiting(party.id).length}
            <button onclick={() => onopen(party)}>
              {#if party.me}<Marble {...party.me} size={36} />{:else}<i class="nobody"></i>{/if}
              <span>
                {party.name}
                {#if balanceText(party)}<small class:due={party.balance?.amount}>{balanceText(party)}</small>{/if}
                {#if waiting}<small>{waiting} not sent yet. Open it while online to send {waiting === 1 ? 'it' : 'them'}.</small>{/if}
                {#if expiry}<small>{expiry.chosen ? `${expiry.passed ? 'Was to be' : 'Will be'} deleted for everyone on ${dayName(expiry.date)}.` : expiry.passed ? 'May have been deleted, as it was not used for a long time.' : `May be deleted on ${dayName(expiry.date)}. Open it to keep it.`}</small>{/if}
              </span>
              <i class="onward"></i>
            </button>
          {/each}
        </nav>
      </section>
    {/if}
    <div class="more"><Install /><Privacy /></div>
  {:else}
    <button class="back" onclick={() => history.back()}>Back</button>
    {#if view === 'new'}
      <h1>New party</h1>
      <form onsubmit={create}>
        <label class="field">What is it for?
          <input bind:value={name} required maxlength="40" placeholder="Goa weekend" autocomplete="off" />
        </label>
        <label class="field">Your name
          <span class="me">
            <input bind:value={myName} required maxlength="30" autocomplete="given-name" />
            {#if myName.trim()}<span class="marble" transition:scale={{ start: 0.3, duration: speed('normal') }}><Marble name={myName.trim()} colour={0} size={34} /></span>{/if}
          </span>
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
      </form>
      <section class="other">
        <p class="dim">Or bring back a party that was exported to a file.</p>
        <Import {onopen} />
      </section>
    {:else}
      <Scene kind="join" />
      <h1>Join a party</h1>
      <p>Open the link someone sent you, or scan the code on their phone with your camera. If that opened in another app, paste the link here.</p>
      <form onsubmit={openLink}>
        <label class="field">Party link
          <input bind:value={link} autocomplete="off" autocapitalize="off" spellcheck="false" oninput={() => (linkProblem = '')} />
        </label>
        {#if linkProblem}<p class="bad" role="alert">{linkProblem}</p>{/if}
        {#if link.trim()}<button class="primary">Open party</button>
        {:else}<button type="button" class="primary" onclick={paste}>Paste the link</button>{/if}
      </form>
      <p class="dim">Anyone in the party can send you the link from Manage.</p>
    {/if}
  {/if}
</main>
{/key}

<style>
  main { --from-y: 12px; gap: 28px; }
  .form { gap: 20px; }
  form, nav { display: grid; gap: 18px; }
  nav { gap: 8px; }
  .title { display: grid; gap: 8px; }
  .title h1 { display: flex; align-items: center; gap: 10px; }
  /* Both are ways to begin, so they look alike, apart from which comes first. */
  .start { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .start .primary { padding: 0 8px; }
  .second { background: var(--fill); color: var(--ink); }
  small { display: block; color: var(--dim); font-size: 14px; font-weight: 400; }
  .note { font-size: 15px; }
  section { display: grid; gap: 14px; padding-top: 24px; border-top: 1px solid var(--line); }
  section h2 { font-size: 18px; }
  .other { margin-top: 12px; }
  nav button {
    min-height: 64px; padding: 12px 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px;
    border-radius: var(--box); background: var(--fill); font-size: 18px; font-weight: 600; text-align: left; overflow-wrap: anywhere;
  }
  nav button > span { flex: 1; }
  .due { color: var(--ink); font-weight: 600; }
  .nobody { flex: none; width: 36px; height: 36px; border: 2px dashed var(--line); border-radius: 50%; }
  .onward { flex: none; width: 8px; height: 8px; border: solid var(--dim); border-width: 0 2px 2px 0; rotate: -45deg; }
  .back { align-self: start; min-height: 44px; margin: -10px 0 -10px; font-weight: 600; }
  .back::before { content: '‹'; margin-right: 8px; color: var(--dim); }
  .more { margin-top: auto; }
  .points { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; }
  .points li { display: flex; gap: 14px; }
  .points b { display: block; font-weight: 600; line-height: 1.4; }
  .me { position: relative; }
  .marble { position: absolute; right: 8px; top: 8px; }
  .me input { padding-right: 50px; }
  @media (hover: hover) {
    nav button { transition: background-color var(--quick); }
    nav button:hover { background: color-mix(in srgb, var(--fill), var(--ink) 8%); }
    .second:hover { background: color-mix(in srgb, var(--fill), var(--ink) 8%); }
  }
  /* What it is on the left, and the graph to try on the right. */
  @media (min-width: 900px) {
    .landing { max-width: 1120px; display: grid; grid-template: auto auto 1fr auto / minmax(0, 1fr) minmax(0, 1.1fr); gap: 28px 80px; padding-inline: 32px; }
    .landing h1 { font-size: 56px; }
    .landing h1 :global(svg) { width: 52px; height: 52px; }
    .landing .title p { font-size: 20px; }
    .landing .demo { grid-area: 1 / 2 / 4 / 3; }
    .landing .points { margin-top: 12px; align-self: start; }
    .landing .more { grid-column: 1 / -1; align-self: end; }
  }
</style>
