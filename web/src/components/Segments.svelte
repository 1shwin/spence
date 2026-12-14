<script lang="ts" generics="Key extends string">
  /** Chooses one of a few options. The marker slides to the chosen one. */
  let { options, value, label, onchoose }: {
    options: readonly (readonly [Key, string])[];
    value: Key;
    label: string;
    onchoose: (key: Key) => void;
  } = $props();

  const index = $derived(options.findIndex(([key]) => key === value));
</script>

<div role="group" aria-label={label} style:--count={options.length}>
  <i style:transform="translateX({index * 100}%)"></i>
  {#each options as [key, text] (key)}
    <button type="button" aria-pressed={value === key} onclick={() => value !== key && onchoose(key)}>{text}</button>
  {/each}
</div>

<style>
  div {
    position: relative; display: grid; grid-template-columns: repeat(var(--count), minmax(0, 1fr));
    padding: 3px; border-radius: var(--pill); background: var(--fill);
  }
  i {
    position: absolute; inset: 3px auto 3px 3px; width: calc((100% - 6px) / var(--count)); border-radius: var(--pill);
    background: var(--ink); transition: transform var(--normal) var(--out);
  }
  button { position: relative; min-height: 44px; padding: 0 12px; color: var(--dim); font-size: 15px; font-weight: 600; transition: color var(--quick); }
  [aria-pressed='true'] { color: var(--bg); }
</style>
