<script lang="ts">
  import { encode } from 'uqr';
  import { failureText } from '../lib/party/api';
  import { partyPath } from '../lib/party/device';
  import type { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';
  import Sheet from './Sheet.svelte';

  let { party, onclose, onleave }: { party: Party; onclose: () => void; onleave: () => void } = $props();

  const link = $derived(location.origin + partyPath(party));
  const qr = $derived(encode(link, { border: 2 }));
  const squares = $derived(
    qr.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join(''),
  );
  let name = $state('');
  let message = $state('');
  let leaving = $state(false);
  let busy = $state(false);
  const taken = $derived(party.members.some((m) => m.name.toLowerCase() === name.trim().toLowerCase()));

  async function share() {
    message = '';
    try {
      if (navigator.share) await navigator.share({ title: party.info.name, url: link });
      else {
        await navigator.clipboard.writeText(link);
        message = 'Link copied.';
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) message = 'Copy the link below instead.';
    }
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !name.trim() || taken) return;
    busy = true;
    message = '';
    try {
      await party.addMember(name.trim());
      name = '';
    } catch (error) {
      message = failureText(error);
    } finally {
      busy = false;
    }
  }

  async function leave() {
    try {
      await party.leaveDevice();
      onleave();
    } catch (error) {
      message = failureText(error);
    }
  }
</script>

<Sheet title="People" from="top" tint="var(--fill)" {onclose}>
  <ul>
    {#each party.members as member (member.id)}
      <li><Marble {...member} size={36} />{member.name}{member.id === party.me ? ' (you)' : ''}</li>
    {/each}
  </ul>
  <form onsubmit={add}>
    <input bind:value={name} maxlength="30" placeholder="Add someone by name" aria-label="Add someone by name" autocomplete="off" />
    <button disabled={busy || !name.trim() || taken}>Add</button>
  </form>
  {#if taken}<p>That name is already here.</p>{/if}
  <p role="status">{message}</p>
  <section>
    <h2>Invite</h2>
    <p>Anyone with this link can see and change everything in the party.</p>
    <svg viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label="QR code for the party link"><path d={squares} /></svg>
    <button class="share" onclick={share}>Share link</button>
    <input class="url" readonly value={link} aria-label="Party link" onfocus={(e) => e.currentTarget.select()} />
  </section>
  <section>
    {#if leaving}
      <p>This signs you out here and removes the link from this device. Keep a copy if you want to come back.</p>
      <button class="link" onclick={leave}>Yes, forget it</button>
    {:else}
      <button class="link" onclick={() => (leaving = true)}>Forget this party on this device</button>
    {/if}
  </section>
</Sheet>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  li { display: flex; align-items: center; gap: 12px; font-weight: 500; overflow-wrap: anywhere; }
  form { display: flex; gap: 12px; border-bottom: 1.5px solid; }
  input { flex: 1; min-height: 48px; border: 0; background: none; }
  input::placeholder { color: inherit; opacity: 0.7; }
  form button { padding: 0 8px; font-weight: 700; }
  section { display: grid; gap: 14px; }
  svg { width: min(220px, 70%); margin: auto; border-radius: 16px; background: #fff; }
  path { fill: #17151a; }
  .share { min-height: 54px; border-radius: 27px; background: var(--bg); color: var(--ink); font-weight: 700; }
  .url { width: 100%; font-size: 14px; }
  .link { text-align: left; }
</style>
