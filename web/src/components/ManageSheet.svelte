<script lang="ts">
  import { encode } from 'uqr';
  import { slide } from 'svelte/transition';
  import { speed } from '../lib/motion';
  import { failureText } from '../lib/party/api';
  import { partyPath } from '../lib/party/device';
  import { steady } from '../lib/form/steady';
  import { dayName } from '../lib/party/describe';
  import { fileName, saveFile } from '../lib/party/file';
  import { today, type Member, type Party } from '../lib/party/party.svelte';
  import { share } from '../lib/party/share';
  import Devices from './Devices.svelte';
  import Fold from './Fold.svelte';
  import Icon from './Icon.svelte';
  import Install from './Install.svelte';
  import Marble from './Marble.svelte';
  import PartySettings from './PartySettings.svelte';
  import Privacy from './Privacy.svelte';
  import Sheet from './Sheet.svelte';
  import Toast, { type Message } from './Toast.svelte';

  let { party, tint, exporting: exportFirst = false, onclose, onleave, onactivity, onswitch }: {
    party: Party;
    tint: string;
    /** Opens at the export. */
    exporting?: boolean | undefined;
    onclose: () => void;
    onleave: () => void;
    onactivity: () => void;
    /** Chooses again who this device belongs to. */
    onswitch: () => void;
  } = $props();

  const link = $derived(location.origin + partyPath(party));
  const qr = $derived(encode(link, { border: 2, ecc: 'Q' }));
  /** The logo covers a few squares in the middle, which the code can do without. */
  const badge = $derived(qr.size * 0.19);
  const squares = $derived(
    qr.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join(''),
  );
  let name = $state('');
  let message = $state.raw<Message | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function say(text: string, undo?: () => unknown) {
    clearTimeout(timer);
    message = text ? { text, ...(undo && { action: 'Undo', run: undo }) } : null;
    timer = setTimeout(() => (message = null), undo ? 6_000 : 5_000);
  }
  const moving = $derived({ duration: speed('normal') });
  let settingsUnsaved = $state(false);
  /** The person being renamed or removed. */
  let editing = $state('');
  let newName = $state('');
  let busy = $state(false);
  // svelte-ignore state_referenced_locally
  let pay = $state(party.member(party.me).pay ?? '');
  const payChanged = $derived(pay.trim() !== (party.member(party.me).pay ?? ''));
  const unsaved = $derived(Boolean(
    settingsUnsaved || payChanged || name.trim() || (editing && newName.trim() && newName.trim() !== party.member(editing).name),
  ));
  const taken = $derived.by(steady(() => busy, () => party.members.some((m) => m.name.toLowerCase() === name.trim().toLowerCase())));

  async function invite() {
    const result = await share({ title: party.info.name, url: link });
    say(result === 'copied' ? 'Link copied' : result === 'failed' ? 'Copy the link below instead.' : '');
  }

  let resetting = $state(false);
  const reset = () => attempt(async () => {
    await party.resetLink();
    resetting = false;
  }, 'Link reset. Share the new one.');

  let leaving = $state(false);
  let deleting = $state(false);
  // svelte-ignore state_referenced_locally
  let exporting = $state(exportFirst);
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

  async function attempt(action: () => Promise<unknown>, done: string, undo?: () => unknown) {
    if (busy) return;
    busy = true;
    try {
      const result = await action();
      if (result !== false) {
        editing = '';
        say(done, undo);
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
    else attempt(() => party.saveMember(member, { name: text }), 'Saved');
  }

  const bringBack = (id: string) =>
    attempt(() => party.saveMember(party.member(id), { removed: false }), `${party.member(id).name} is back`);

  const remove = ({ id, name }: Member) => attempt(async () => {
    const removed = await party.removeMember(id);
    if (!removed) say(`${name} has debts to settle first.`);
    return removed;
  }, `${name} removed`, () => bringBack(id));
</script>

<Sheet title="Manage party" {tint} {unsaved} {onclose}>
  {#if party.offline}<p>No connection, so nothing can be changed.</p>{/if}
  <fieldset disabled={party.offline}>
  <h3>People</h3>
  <ul>
    {#each party.members as member (member.id)}
      <li transition:slide={moving}>
        <Marble name={member.name} colour={member.colour} size={36} />
        {#if editing === member.id}
          <form onsubmit={(event) => rename(event, member)}>
            <input bind:value={newName} maxlength="30" aria-label="New name for {member.name}" autocomplete="off" {@attach (input) => input.focus()} />
            <button class="chip">Save</button>
            {#if member.id !== party.me}<button type="button" class="chip" disabled={busy} onclick={() => remove(member)}>Remove</button>{/if}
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
    <section transition:slide={moving}>
      <h3 class="dim">Removed</h3>
      <ul>
        {#each party.removed as member (member.id)}
          <li>
            <Marble name={member.name} colour={member.colour} /><span class="dim">{member.name}</span>
            <button class="chip" disabled={busy} aria-label="Add back {member.name}" onclick={() => bringBack(member.id)}>Add back</button>
          </li>
        {/each}
      </ul>
      <p class="dim">They still appear in past expenses.</p>
    </section>
  {/if}
  </fieldset>
  <section>
    <h3>Invite</h3>
    <p>Anyone with this link can see and change everything in the party. It is also the only key, so keep a copy: if everyone loses it, the party cannot be recovered.</p>
    <svg viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label="QR code for the party link"><path d={squares} />
      <g transform="translate({qr.size / 2} {qr.size / 2}) scale({badge / 100})">
        <rect x="-50" y="-50" width="100" height="100" rx="24" fill="#fff" />
        <circle cy="-17" r="15" fill="#ffc93c" /><circle cx="-21" cy="18" r="15" fill="#ff6f91" /><circle cx="21" cy="18" r="15" fill="#4b63ff" />
      </g></svg>
    <button class="save" onclick={invite}><Icon name="share" /> Share link</button>
    <input class="url" readonly value={link} aria-label="Party link" onfocus={(e) => e.currentTarget.select()} />
  </section>

  <div>
    <Fold title="How to pay you">
      <p>Shown to whoever pays you, such as a UPI ID or account number. Anyone with the party’s link can see it, and could change it, so every change is listed under Activity.</p>
      <form onsubmit={(event) => { event.preventDefault(); attempt(() => party.saveMember(party.member(party.me), { pay: pay.trim() }), 'Saved'); }}>
        <input bind:value={pay} maxlength="120" aria-label="How to pay you" placeholder="Not given" autocomplete="off" autocapitalize="off" spellcheck="false" disabled={party.offline} />
        {#if payChanged}<button class="chip" disabled={busy || party.offline}>Save</button>{/if}
      </form>
    </Fold>
    <button class="onward" onclick={onactivity}>Activity<i></i></button>
    <fieldset disabled={party.offline}>
      <PartySettings {party} bind:unsaved={settingsUnsaved} onmessage={say} />
    </fieldset>
    <Fold title="Devices">
      <fieldset disabled={party.offline}><Devices {party} onmessage={say} /></fieldset>
      <p>You are {party.member(party.me).name} on this device.</p>
      <div class="choices">
        <button class="chip" disabled={party.offline || unsaved} onclick={onswitch}>Change person</button>
        {#if !leaving}<button class="chip" disabled={party.offline} onclick={() => (leaving = true)}>Forget this party</button>{/if}
      </div>
      {#if leaving}
        <div class="confirm" transition:slide={moving}>
          <p>This signs you out here and removes the link from this device. Keep a copy if you want to come back.</p>
          <div class="choices">
            <button class="chip bad" disabled={busy || party.offline} onclick={() => attempt(async () => { await party.leaveDevice(); onleave(); }, '')}>Yes, forget it</button>
            <button class="chip" onclick={() => (leaving = false)}>Cancel</button>
          </div>
        </div>
      {/if}
    </Fold>
    <Fold title="Reset link">
      <p>Use this if the link reached someone it should not have. The old link stops working and every other device is signed out. Everyone will need the new link from you.</p>
      {#if resetting}
        <div class="choices">
          <button class="chip bad" disabled={busy} onclick={reset}>{busy ? 'Resetting…' : 'Yes, reset it'}</button>
          <button class="chip" disabled={busy} onclick={() => (resetting = false)}>Cancel</button>
        </div>
      {:else}
        <div class="choices"><button class="chip" disabled={party.offline} onclick={() => (resetting = true)}>Reset the link</button></div>
      {/if}
    </Fold>
    <div class="edge" {@attach (element) => { if (exportFirst) element.scrollIntoView({ block: 'center' }); }}>
      <Fold title="Export" open={exportFirst}>
        {#if exporting}
          <p>The file is <b>not encrypted</b>. Anyone who gets it can read everything in this party. Deleted entries and the activity log are left out.</p>
          <div class="choices">
            <button class="chip" onclick={exportFile}>Save file</button>
            <button class="chip" onclick={() => (exporting = false)}>Cancel</button>
          </div>
        {:else}
          <p>A copy you can read, or import as a new party.</p>
          <div class="choices"><button class="chip" onclick={() => (exporting = true)}>Export this party</button></div>
        {/if}
      </Fold>
    </div>
    <Fold title="Delete for everyone">
      {#if party.deleteOn}
        <p>This party will be deleted on {dayName(party.deleteOn)}.</p>
        <div class="choices"><button class="chip" disabled={busy || party.offline} onclick={() => attempt(() => party.setDeletion(false), 'The party is kept')}>Keep it</button></div>
      {:else}
        <p>Erases the party from the server in 7 days, for everyone. Until then, anyone in it is told and can keep it. Copies people exported are not affected.</p>
        {#if deleting}
          <div class="choices">
            <button class="chip bad" disabled={busy || party.offline} onclick={() => attempt(async () => { await party.setDeletion(true); deleting = false; }, 'It will be deleted in 7 days')}>Yes, delete it</button>
            <button class="chip" onclick={() => (deleting = false)}>Cancel</button>
          </div>
        {:else}
          <div class="choices"><button class="chip" disabled={party.offline} onclick={() => (deleting = true)}>Delete this party</button></div>
        {/if}
      {/if}
    </Fold>
    <Install />
    <Privacy />
  </div>
  <div class="toasts"><Toast {message} onact={() => { const run = message?.run; message = null; run?.(); }} /></div>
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
  h3 { margin: 0; font-size: 18px; }
  .onward { width: 100%; min-height: 54px; display: flex; align-items: center; justify-content: space-between; font-weight: 600; }
  /* Points to another panel, where a chevron opens in place. */
  .onward i { width: 8px; height: 8px; margin-right: 6px; border: solid var(--dim); border-width: 0 2px 2px 0; rotate: -45deg; }
  .confirm { display: grid; gap: 14px; }
  .toasts { position: sticky; bottom: 20px; z-index: 1; margin-top: auto; pointer-events: none; }
  section { display: grid; gap: 14px; margin-top: 12px; }
  svg[role='img'] { width: min(220px, 70%); margin: auto; border-radius: var(--box); background: #fff; }
  path { fill: #17151a; }
  .url { width: 100%; }
</style>
