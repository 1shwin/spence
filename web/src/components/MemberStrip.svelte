<script lang="ts">
  import type { Member } from '../lib/party/party.svelte';
  import Marble from './Marble.svelte';

  let { members, me, selected, label, size = 46, multiple = false, lead, ontoggle }: {
    members: Member[];
    me: string;
    selected: string[];
    label: string;
    size?: number;
    /** Shows ticks, as any number of people can be chosen. */
    multiple?: boolean;
    /** A button before the people, such as one that selects everyone. */
    lead?: { name: string; label: string; symbol: string; pressed: boolean; ontoggle: () => void } | undefined;
    ontoggle: (id: string) => void;
  } = $props();

  /** Fades the edges where there are more people to scroll to. */
  function edges(strip: HTMLElement) {
    const update = () => {
      const left = strip.scrollLeft;
      const right = strip.scrollWidth - strip.clientWidth - left;
      strip.style.setProperty('--left', `${Math.min(36, left)}px`);
      strip.style.setProperty('--right', `${Math.min(36, right)}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    strip.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      strip.removeEventListener('scroll', update);
    };
  }
</script>

<div class="strip" role="group" aria-label={label} {@attach edges}>
  {#if lead}
    <button type="button" class="lead" aria-label={lead.name} aria-pressed={lead.pressed} onclick={lead.ontoggle}>
      <i style:width="{size}px" style:height="{size}px" style:font-size="{size * 0.34}px">{lead.symbol}</i>{lead.label}
    </button>
  {/if}
  {#each members as member (member.id)}
    {@const chosen = selected.includes(member.id)}
    <button type="button" aria-pressed={chosen} onclick={() => ontoggle(member.id)}>
      <span><Marble name={member.name} colour={member.colour} {size} />{#if multiple && chosen}<b aria-hidden="true"></b>{/if}</span>
      {member.id === me ? 'You' : member.name}
    </button>
  {/each}
</div>

<style>
  .strip { display: flex; gap: 6px; flex: none; margin: 0 -20px; padding: 4px 20px; overflow-x: auto; scrollbar-width: none;
    mask-image: linear-gradient(to right, transparent, #000 var(--left, 0px), #000 calc(100% - var(--right, 0px)), transparent);
  }
  button { flex: 0 0 62px; display: grid; justify-items: center; align-content: start; gap: 4px; font-size: 14px; line-height: 1.2; overflow-wrap: anywhere; }
  span { position: relative; transition: scale var(--normal) var(--spring), opacity var(--quick); }
  [aria-pressed='false'] > span { scale: 0.7; opacity: 0.6; }
  b { position: absolute; right: -4px; bottom: -2px; width: 18px; height: 18px; border: 2px solid var(--bg); border-radius: 50%; background: var(--ink); }
  b::after { content: ''; position: absolute; left: 4.5px; top: 2px; width: 3px; height: 6px; border: solid var(--bg); border-width: 0 2px 2px 0; rotate: 45deg; }
  .lead { margin-right: 4px; padding-right: 10px; border-right: 1px solid var(--line); flex-basis: 76px; overflow-wrap: normal; }
  i { display: grid; place-items: center; border: 1.5px dashed var(--dim); border-radius: 50%; font-style: normal; font-weight: 700; transition: background-color var(--quick), color var(--quick); }
  .lead[aria-pressed='true'] i { border: 0; background: var(--ink); color: var(--bg); }
</style>
