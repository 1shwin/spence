<script lang="ts">
  /** Text whose digits roll like a counter when it changes. */
  let { text }: { text: string } = $props();
  // Counting from the end keeps the units in place when digits are added.
  const characters = $derived([...text].map((char, i, all) => ({ char, key: `${all.length - i}${/\d/.test(char)}` })));
</script>

<span class="roll" role="img" aria-label={text}>
  {#each characters as { char, key } (key)}
    {#if /\d/.test(char)}
      <span class="digit"><span style:transform="translateY({-1.1 * Number(char)}em)">
        {#each '0123456789' as digit (digit)}<b>{digit}</b>{/each}
      </span></span>
    {:else}<span>{char}</span>{/if}
  {/each}
</span>

<style>
  .roll { display: flex; height: 1.1em; line-height: 1.1; font-variant-numeric: tabular-nums; }
  .digit { height: 1.1em; overflow: hidden; }
  .digit > span { display: block; transition: transform calc(var(--normal) * 2) var(--out); }
  b { display: block; height: 1.1em; font-weight: inherit; }
</style>
