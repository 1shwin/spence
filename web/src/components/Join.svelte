<script lang="ts">
  import { failureText } from '../lib/party/api';
  import type { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { party }: { party: Party } = $props();

  let name = $state('');
  let busy = $state(false);
  let problem = $state('');
  const taken = $derived(
    party.members.some((member) => member.name.toLowerCase() === name.trim().toLowerCase()),
  );

  async function join(member: { id: string } | { name: string }) {
    if (busy) return;
    busy = true;
    problem = '';
    try {
      await party.join(member);
    } catch (error) {
      problem = failureText(error);
    } finally {
      busy = false;
    }
  }
</script>

<main class="page">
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
  </form>
</main>

<style>
  .people { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 16px 8px; }
  .people button { display: grid; justify-items: center; gap: 6px; font-weight: 500; overflow-wrap: anywhere; }
  form { display: grid; gap: 14px; }
</style>
