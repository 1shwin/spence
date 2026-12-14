<script lang="ts">
  import { encode } from 'uqr';
  import { failureText } from '../lib/party/api';
  import { partyPath } from '../lib/party/device';
  import { fileName, saveFile } from '../lib/party/file';
  import { today, type Member, type Party } from '../lib/party/party.svelte';
  import { share } from '../lib/party/share';
  import Devices from './Devices.svelte';
  import Marble from './Marble.svelte';
  import PartySettings from './PartySettings.svelte';
  import Privacy from './Privacy.svelte';
  import Sheet from './Sheet.svelte';

  let { party, tint, onclose, onleave, onactivity }: {
    party: Party; tint: string; onclose: () => void; onleave: () => void; onactivity: () => void;
  } = $props();

  const link = $derived(location.origin + partyPath(party));
  const qr = $derived(encode(link, { border: 2 }));
  const squares = $derived(
    qr.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join(''),
  );
  let name = $state('');
  let message = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  function say(text: string) {
    clearTimeout(timer);
    message = text;
    timer = setTimeout(() => (message = ''), 5000);
  }
  let settingsUnsaved = $state(false);
  /** The person being renamed or removed. */
  let editing = $state('');
  let newName = $state('');
  let busy = $state(false);
  const unsaved = $derived(Boolean(
    settingsUnsaved || name.trim() || (editing && newName.trim() && newName.trim() !== party.member(editing).name),
  ));
  const taken = $derived(party.members.some((m) => m.name.toLowerCase() === name.trim().toLowerCase()));

  async function invite() {
    const result = await share({ title: party.info.name, url: link });
    say(result === 'copied' ? 'Link copied.' : result === 'failed' ? 'Copy the link below instead.' : '');
  }

  let resetting = $state(false);
  const reset = () => attempt(async () => {
    await party.resetLink();
    resetting = false;
  }, 'Link reset. Share the new one.');

  let exporting = $state(false);
  async function exportFile() {
    if (await saveFile(fileName(party.info.name, today()), party.toFile())) exporting = false;
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !name.trim() || taken) return;
    busy = true;
    try {
      await party.addMember(name.trim());
      name = '';
    } catch (error) {
      say(failureText(error));
    } finally {
      busy = false;
    }
  }

  async function attempt(action: () => Promise<unknown>, done: string) {
    if (busy) return;
    busy = true;
    try {
      const result = await action();
      if (result !== false) {
        editing = '';
        say(done);
      }
    } catch (error) {
      say(failureText(error));
    } finally {
      busy = false;
    }
  }

  function rename(event: SubmitEvent, member: Member) {
    event.preventDefault();
    const text = newName.trim();
    if (!text || text === member.name) editing = '';
    else attempt(() => party.saveMember(member, { name: text }), 'Saved.');
  }

  const remove = ({ id, name }: Member) => attempt(async () => {
    const removed = await party.removeMember(id);
    if (!removed) say(`${name} has debts to settle first.`);
    return removed;
  }, `${name} removed.`);
</script>

<Sheet title="Manage party" from="top" {tint} {unsaved} {onclose}>
  {#if party.offline}<p>No connection, so nothing can be changed.</p>{/if}
  <fieldset disabled={party.offline}>
  <h2>People</h2>
  <ul>
    {#each party.members as member (member.id)}
      <li>
        <Marble name={member.name} colour={member.colour} size={36} />
        {#if editing === member.id}
          <form onsubmit={(event) => rename(event, member)}>
            <input bind:value={newName} maxlength="30" aria-label="New name for {member.name}" autocomplete="off" {@attach (input) => input.focus()} />
            <button class="chip">Save</button>
            {#if member.id !== party.me}<button type="button" class="chip bad" disabled={busy} onclick={() => remove(member)}>Remove</button>{/if}
          </form>
        {:else}
          <span>{member.name}{member.id === party.me ? ' (you)' : ''}</span>
          <button class="chip" aria-label="Edit {member.name}" onclick={() => { editing = member.id; newName = member.name; }}>Edit</button>
        {/if}
      </li>
    {/each}
  </ul>
  <form onsubmit={add}>
    <input bind:value={name} maxlength="30" placeholder="Add someone by name" aria-label="Add someone by name" autocomplete="off" />
    <button class="chip" disabled={busy || !name.trim() || taken}>Add</button>
  </form>
  {#if taken}<p>That name is already here.</p>{/if}
  {#if party.removed.length}
    <section>
      <h3>Removed</h3>
      <ul>
        {#each party.removed as member (member.id)}
          <li>
            <Marble name={member.name} colour={member.colour} /><span class="dim">{member.name}</span>
            <button class="chip" disabled={busy} aria-label="Add back {member.name}" onclick={() => attempt(() => party.saveMember(member, { removed: false }), `${member.name} is back.`)}>Add back</button>
          </li>
        {/each}
      </ul>
      <p class="dim">They still appear in past expenses.</p>
    </section>
  {/if}
  </fieldset>
  <section>
    <h2>Invite</h2>
    <p>Anyone with this link can see and change everything in the party. It is also the only key, so keep a copy: if everyone loses it, the party cannot be recovered.</p>
    <svg viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label="QR code for the party link"><path d={squares} /></svg>
    <button class="save" onclick={invite}>Share link</button>
    <input class="url" readonly value={link} aria-label="Party link" onfocus={(e) => e.currentTarget.select()} />
    {#if resetting}
      <p>The old link stops working and every other device is signed out. Everyone will need the new link from you.</p>
      <div class="choices">
        <button class="chip bad" disabled={busy} onclick={reset}>{busy ? 'Resetting…' : 'Reset link'}</button>
        <button class="chip" disabled={busy} onclick={() => (resetting = false)}>Cancel</button>
      </div>
    {:else}
      <button class="chip" disabled={party.offline} onclick={() => (resetting = true)}>Reset link</button>
    {/if}
  </section>
  <section>
    <h2>Activity</h2>
    <button class="chip" onclick={onactivity}>See who changed what</button>
  </section>
  <fieldset disabled={party.offline}>
    <Devices {party} onmessage={say} />
    <PartySettings {party} bind:unsaved={settingsUnsaved} onmessage={say} {onleave} />
  </fieldset>
  <section>
    <h2>Export</h2>
    {#if exporting}
      <p>The file is <b>not encrypted</b>. Anyone who gets it can read everything in this party. Deleted entries and the activity log are left out.</p>
      <div class="choices">
        <button class="chip" onclick={exportFile}>Save file</button>
        <button class="chip" onclick={() => (exporting = false)}>Cancel</button>
      </div>
    {:else}
      <button class="chip" onclick={() => (exporting = true)}>Export this party</button>
      <p class="dim">A copy you can read, or import as a new party.</p>
    {/if}
  </section>
  <Privacy />
  <p class="status" role="status">{message}</p>
</Sheet>

<style>
  fieldset { display: contents; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li span { flex: 1; }
  li form { flex: 1; }
  li { min-height: 48px; display: flex; align-items: center; gap: 12px; font-weight: 500; overflow-wrap: anywhere; }
  form { display: flex; gap: 8px; border-bottom: 1.5px solid; }
  input { flex: 1; min-height: 48px; border: 0; background: none; }
  form .chip { margin-bottom: 4px; }
  h3 { margin: 0; font-size: 16px; }
  .status:not(:empty) {
    position: sticky; bottom: 20px; z-index: 1; align-self: center; padding: 12px 20px; border-radius: 24px;
    background: var(--ink); color: var(--bg); font-size: 15px; font-weight: 500;
  }
  section { display: grid; gap: 14px; margin-top: 12px; }
  svg { width: min(220px, 70%); margin: auto; border-radius: 16px; background: #fff; }
  path { fill: #17151a; }
  .choices { display: flex; gap: 8px; }
  section > .chip { justify-self: start; }
  .url { width: 100%; }
</style>
