<script lang="ts">
  import { failureText, type RemoteDevice } from '../lib/party/api';
  import { dayName } from '../lib/party/describe';
  import type { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { party, onmessage }: { party: Party; onmessage: (text: string) => void } = $props();

  let devices = $state.raw<RemoteDevice[] | null>(null);
  let problem = $state('');
  /** The device about to be signed out. */
  let chosen = $state('');
  let busy = $state(false);
  const others = $derived((devices ?? []).filter((device) => device.id !== party.device?.id));

  async function load() {
    try {
      devices = await party.devices();
      problem = '';
    } catch (error) {
      problem = failureText(error, 'Nothing was loaded.');
    }
  }
  // Load again after a link reset, which signs the others out.
  $effect(() => {
    if (party.device?.id && !party.offline) load();
  });

  async function signOut(device: string) {
    if (busy) return;
    busy = true;
    try {
      await party.signOut(device);
      onmessage('Signed out.');
    } catch (error) {
      onmessage(failureText(error));
    } finally {
      busy = false;
      chosen = '';
      load();
    }
  }
</script>

<section>
  <h2>Devices</h2>
  {#if problem}<p class="dim">{problem}</p>
  {:else if devices}
    <ul>
      {#each [...devices.filter((device) => !others.includes(device)), ...others] as device (device.id)}
        {@const { name, colour } = party.member(device.memberId)}
        {@const current = device.id === party.device?.id}
        <li>
          <Marble {name} {colour} />
          <span>{device.memberId === party.me ? 'You' : name}<small>{current ? 'this device' : `last seen ${dayName(device.lastSeen).replace('Today', 'today')}`}</small></span>
          {#if !current}
            {#if chosen === device.id}
              <button class="chip bad" disabled={busy} onclick={() => signOut(device.id)}>Yes, sign out</button>
            {:else}
              <button class="chip" aria-label="Sign out a device of {name}" onclick={() => (chosen = device.id)}>Sign out</button>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
    {#if others.length}<p class="dim">A device can come back with the link. To keep someone out, reset the link instead.</p>{/if}
  {:else}<p class="dim">{party.offline ? 'Shown when you are online.' : 'Loading…'}</p>{/if}
</section>

<style>
  section { display: grid; gap: 14px; margin-top: 12px; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li { min-height: 52px; display: flex; align-items: center; gap: 12px; font-weight: 500; overflow-wrap: anywhere; }
  span { flex: 1; display: grid; line-height: 1.3; }
  small { color: var(--dim); font-size: 14px; font-weight: 400; }
  p { font-size: 15px; }
</style>
