<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { speed } from '../lib/motion';
  import { places } from '../lib/places';

  /** An amount whose digits roll like a counter when it changes. */
  let { text }: { text: string } = $props();

  /** Opens or closes the space for a character, so that the others slide instead of jumping. */
  function widen(element: Element) {
    const width = parseFloat(getComputedStyle(element).width);
    return {
      duration: speed('normal') * 2, easing: cubicOut,
      css: (t: number) => `width: ${t * width}px; opacity: ${t}`,
    };
  }
</script>

<span class="roll" role="img" aria-label={text}>
  {#each places(text) as { char, key } (key)}
    <span class="place" transition:widen>
      {#if /\d/.test(char)}
        <span class="digits" style:transform="translateY({-1.1 * Number(char)}em)">
          {#each '0123456789' as digit (digit)}<b>{digit}</b>{/each}
        </span>
      {:else}{char}{/if}
    </span>
  {/each}
</span>

<style>
  .roll { display: flex; height: 1.1em; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .place { flex: none; height: 1.1em; overflow: hidden; white-space: pre; }
  .digits { display: block; transition: transform calc(var(--normal) * 2) var(--out); }
  b { display: block; height: 1.1em; font-weight: inherit; }
</style>
