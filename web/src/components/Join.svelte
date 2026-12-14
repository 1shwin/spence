<script lang="ts">
  import { steady } from '../lib/form/steady';
  import { failureText } from '../lib/party/api';
  import type { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { party, oncancel, ondone }: {
    party: Party;
    /** Given when someone who already joined is changing who they are. */
    oncancel?: (() => void) | undefined;
    ondone: () => void;
  } = $props();

  let name = $state('');
  let busy = $state(false);
  let problem = $state('');
  const taken = $derived.by(steady(() => busy, () =>
    party.members.some((member) => member.name.toLowerCase() === name.trim().toLowerCase()),
  ));

  async function join(member: { id: string } | { name: string }) {
    if (busy) return;
    busy = true;
    problem = '';
    try {
      await party.join(member);
      ondone();
    } catch (error) {
      problem = failureText(error);
    } finally {
      busy = false;
    }
  }
</script>

<main class="page arrive">
  <div>
    <p class="dim">{party.info.name}</p>
    <h1>Who are you?</h1>
  </div>
  <div class="people">
    {#each party.members as member (member.id)}
      <button disabled={busy} onclick={() => join({ id: member.id })}>
        <Marble name={member.name} colour={member.colour} size={56} /><span>{member.name}</span>
      </button>
    {/each}
  </div>
  <form onsubmit={(event) => { event.preventDefault(); join({ name: name.trim() }); }}>
    <label class="field">Not here yet?
      <input bind:value={name} maxlength="30" placeholder="Your name" autocomplete="given-name" />
    </label>
    {#if taken}<p class="dim">That name is already here. If it is you, tap it above.</p>{/if}
    {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
    <button class="primary" disabled={busy || !name.trim() || taken}>Join</button>
    {#if oncancel}<button type="button" class="link" onclick={oncancel}>Cancel</button>{/if}
  </form>
</main>

<style>
  main { --from-y: 12px; }
  .people { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 16px 8px; }
  .people button { display: grid; justify-items: center; gap: 6px; font-weight: 500; overflow-wrap: anywhere; }
  form { display: grid; gap: 14px; }
</style>
