<script lang="ts">
  import { slide } from 'svelte/transition';
  import { speed } from '../lib/motion';
  import { joinNames } from '../lib/party/describe';
  import type { Member } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { members, me, selected, label, multiple = false, folding = false, empty = 'Choose who', open = $bindable(!folding || !selected.some(Boolean)), onall, ontoggle }: {
    members: Member[];
    me: string;
    selected: string[];
    label: string;
    /** Shows ticks, as any number of people can be chosen. */
    multiple?: boolean;
    /** Shows only who is chosen, until it is opened. */
    folding?: boolean;
    /** Shown while nobody is chosen. */
    empty?: string;
    open?: boolean;
    /** Given when a button that selects everyone, or nobody, belongs with the people. */
    onall?: (() => void) | undefined;
    ontoggle: (id: string) => void;
  } = $props();

  const chosen = $derived(members.filter((member) => selected.includes(member.id)));
  const everyone = $derived(chosen.length === members.length);
  const names = $derived(
    !chosen.length ? empty : everyone && multiple && members.length > 2 ? 'Everyone'
      : joinNames(chosen.map((member) => (member.id === me ? 'You' : member.name))),
  );
  const moving = $derived({ duration: speed('normal') });
</script>

{#if folding}
  <button type="button" class="summary" aria-expanded={open} aria-label="{label}: {names}" onclick={() => (open = !open)}>
    {#if chosen.length}
      <span class="pile">{#each chosen.slice(0, 5) as member (member.id)}<span><Marble name={member.name} colour={member.colour} /></span>{/each}</span>
    {/if}
    <span class="names" class:dim={!chosen.length}>{names}</span>
    <i class="chevron"></i>
  </button>
{/if}
{#if open}
  <div class="people" role="group" aria-label={label} transition:slide={moving}>
    {#each members as member (member.id)}
      {@const on = selected.includes(member.id)}
      <button type="button" class="person" aria-pressed={on} onclick={() => { ontoggle(member.id); if (folding && !multiple) open = false; }}>
        <span class="face"><Marble name={member.name} colour={member.colour} size={folding ? 38 : 46} />{#if multiple && on}<b aria-hidden="true"></b>{/if}</span>
        {member.id === me ? 'You' : member.name}
      </button>
    {/each}
    {#if onall}<button type="button" class="chip all" onclick={onall}>{everyone ? 'Clear all' : 'Select all'}</button>{/if}
  </div>
{/if}

<style>
  .people { flex: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(62px, 1fr)); gap: 8px 4px; padding: 4px 0; }
  .person { display: grid; justify-items: center; align-content: start; gap: 4px; padding: 0 2px; font-size: 14px; line-height: 1.2; overflow-wrap: anywhere; }
  .face { position: relative; transition: scale var(--normal) var(--spring), opacity var(--quick); }
  [aria-pressed='false'] > .face { scale: 0.7; opacity: 0.6; }
  b { position: absolute; right: -4px; bottom: -2px; width: 18px; height: 18px; border: 2px solid var(--bg); border-radius: 50%; background: var(--ink); }
  b::after { content: ''; position: absolute; left: 4.5px; top: 2px; width: 3px; height: 6px; border: solid var(--bg); border-width: 0 2px 2px 0; rotate: 45deg; }
  .all { grid-column: 1 / -1; margin-top: 4px; }
  .summary { flex: none; width: 100%; min-height: 48px; display: flex; align-items: center; gap: 10px; text-align: left; line-height: 1.3; }
  .names { flex: 1; overflow-wrap: anywhere; }
  .pile { display: flex; flex: none; }
  .pile > span { border-radius: 50%; box-shadow: 0 0 0 2px var(--bg); }
  .pile > span + span { margin-left: -9px; }
</style>
