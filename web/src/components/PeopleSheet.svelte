<script lang="ts">
  import { encode } from 'uqr';
  import { failureText } from '../lib/party/api';
  import { partyPath } from '../lib/party/device';
  import type { Member, Party } from '../lib/party/party.svelte';
  import { share } from '../lib/party/share';
  import Marble from './Marble.svelte';
  import Sheet from './Sheet.svelte';

  let { party, onclose, onsettings }: { party: Party; onclose: () => void; onsettings: () => void } = $props();

  const link = $derived(location.origin + partyPath(party));
  const qr = $derived(encode(link, { border: 2 }));
  const squares = $derived(
    qr.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join(''),
  );
  let name = $state('');
  let message = $state('');
  /** The person whose name is being changed. */
  let renaming = $state('');
  let newName = $state('');
  let busy = $state(false);
  const unsaved = $derived(Boolean(
    name.trim() || (renaming && newName.trim() && newName.trim() !== party.member(renaming).name),
  ));
  const taken = $derived(party.members.some((m) => m.name.toLowerCase() === name.trim().toLowerCase()));

  async function invite() {
    const result = await share({ title: party.info.name, url: link });
    message = result === 'copied' ? 'Link copied.' : result === 'failed' ? 'Copy the link below instead.' : '';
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

  async function rename(event: SubmitEvent, member: Member) {
    event.preventDefault();
    const text = newName.trim();
    if (!text || text === member.name) {
      renaming = '';
      return;
    }
    message = '';
    try {
      await party.renameMember(member, text);
      renaming = '';
    } catch (error) {
      message = failureText(error);
    }
  }
</script>

<Sheet title="Manage party" from="top" tint="var(--fill)" {unsaved} {onclose}>
  <h2>People</h2>
  <ul>
    {#each party.members as member (member.id)}
      <li>
        <Marble name={member.name} colour={member.colour} size={36} />
        {#if renaming === member.id}
          <form onsubmit={(event) => rename(event, member)}>
            <input bind:value={newName} maxlength="30" aria-label="New name for {member.name}" autocomplete="off" {@attach (input) => input.focus()} />
            <button>Save</button>
          </form>
        {:else}
          <span>{member.name}{member.id === party.me ? ' (you)' : ''}</span>
          <button class="chip" aria-label="Rename {member.name}" onclick={() => { renaming = member.id; newName = member.name; }}>Rename</button>
        {/if}
      </li>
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
    <button class="save" onclick={invite}>Share link</button>
    <input class="url" readonly value={link} aria-label="Party link" onfocus={(e) => e.currentTarget.select()} />
  </section>
  <section>
    <h2>Settings</h2>
    <p>Name, rounding, currencies, how long it is kept, and deleted entries.</p>
    <button class="chip settings" onclick={onsettings}>Party settings</button>
  </section>
</Sheet>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li span { flex: 1; }
  li form { flex: 1; }
  li { min-height: 48px; display: flex; align-items: center; gap: 12px; font-weight: 500; overflow-wrap: anywhere; }
  form { display: flex; gap: 12px; border-bottom: 1.5px solid; }
  input { flex: 1; min-height: 48px; border: 0; background: none; }
  input::placeholder { color: inherit; opacity: 0.7; }
  form button { padding: 0 8px; font-weight: 700; }
  section { display: grid; gap: 14px; margin-top: 12px; }
  svg { width: min(220px, 70%); margin: auto; border-radius: 16px; background: #fff; }
  path { fill: #17151a; }
  .url { width: 100%; }
  .settings { justify-self: start; }
</style>
