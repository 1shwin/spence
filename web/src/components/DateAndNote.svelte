<script lang="ts">
  import type { Snippet } from 'svelte';

  let { date, notes, ondate, onnotes, children }: {
    date: string;
    notes: string;
    ondate: (date: string) => void;
    onnotes: (notes: string) => void;
    /** More buttons for the row. */
    children?: Snippet;
  } = $props();

  // svelte-ignore state_referenced_locally
  let shown = $state(Boolean(notes));
</script>

<div class="extra">
  <input class="chip" type="date" required aria-label="Date" value={date}
    onchange={(event) => event.currentTarget.value && ondate(event.currentTarget.value)} />
  {@render children?.()}
  {#if !shown}<button type="button" class="chip" onclick={() => (shown = true)}>+ Note</button>{/if}
</div>
{#if shown}
  <textarea rows="2" maxlength="500" placeholder="Note" aria-label="Note" value={notes} oninput={(event) => onnotes(event.currentTarget.value)}></textarea>
{/if}

<style>
  .extra { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  input { color-scheme: light-dark(dark, light); }
  textarea { width: 100%; padding: 8px 0; border-bottom: 1.5px solid; resize: none; flex: none; }
</style>
