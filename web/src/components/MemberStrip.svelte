<script lang="ts">
  import type { Member } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { members, me, selected, label, size = 46, ontoggle }: {
    members: Member[];
    me: string;
    selected: string[];
    label: string;
    size?: number;
    ontoggle: (id: string) => void;
  } = $props();
</script>

<div class="strip" role="group" aria-label={label}>
  {#each members as member (member.id)}
    <button type="button" aria-pressed={selected.includes(member.id)} onclick={() => ontoggle(member.id)}>
      <span><Marble name={member.name} colour={member.colour} {size} /></span>{member.id === me ? 'You' : member.name}
    </button>
  {/each}
</div>

<style>
  .strip { display: flex; gap: 6px; flex: none; margin: 0 -20px; padding: 4px 20px; overflow-x: auto; scrollbar-width: none; }
  button { flex: 0 0 62px; display: grid; justify-items: center; align-content: start; gap: 4px; font-size: 14px; line-height: 1.2; overflow-wrap: anywhere; }
  span { transition: scale 0.4s var(--spring), opacity 0.2s; }
  [aria-pressed='false'] > span { scale: 0.5; opacity: 0.5; }
</style>
