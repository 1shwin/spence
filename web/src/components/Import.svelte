<script lang="ts">
  import { failureText } from '../lib/party/api';
  import { readFile, type PartyFile } from '../lib/party/file';
  import { Party } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { onopen }: { onopen: (party: { id: string; secret: string }) => void } = $props();

  let file = $state.raw<PartyFile | null>(null);
  let problem = $state('');
  let busy = $state(false);

  async function choose(event: Event & { currentTarget: HTMLInputElement }) {
    const chosen = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!chosen) return;
    problem = '';
    try {
      file = readFile(await chosen.text());
    } catch {
      file = null;
      problem = 'This is not a Spence file, or it is damaged.';
    }
  }

  async function create(member: string) {
    if (!file || busy) return;
    busy = true;
    problem = '';
    try {
      onopen(await Party.restore(file, member));
    } catch (error) {
      problem = failureText(error);
    } finally {
      busy = false;
    }
  }
</script>

<section>
  {#if file}
    {@const count = file.entries.length}
    <p><b>{file.party.name}</b>, with {count} {count === 1 ? 'entry' : 'entries'}. This makes a new party with its own link. Who are you?</p>
    <div class="people">
      {#each file.members.filter((member) => !member.removed) as member (member.id)}
        <button disabled={busy} onclick={() => create(member.id)}>
          <Marble name={member.name} colour={member.colour} size={56} /><span>{member.name}</span>
        </button>
      {/each}
    </div>
    <button class="link" onclick={() => (file = null)}>Cancel</button>
  {:else}
    <label class="chip">Import an exported party<input type="file" accept=".json,application/json" onchange={choose} /></label>
  {/if}
  {#if problem}<p class="bad" role="alert">{problem}</p>{/if}
</section>

<style>
  section { display: grid; gap: 14px; }
  .people { width: 100%; display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 16px 8px; }
  .people button { display: grid; justify-items: center; gap: 6px; font-weight: 500; overflow-wrap: anywhere; }
  label { position: relative; display: flex; align-items: center; justify-content: center; overflow: hidden; cursor: pointer; }
  label:focus-within { outline: 3px solid #4b63ff; outline-offset: 2px; }
  input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
</style>
